// 外の世界との接続（DynamoDB・LINE）を、本物を使わずに確かめるテスト。
import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { makeEvent } from "../core/test-helpers.js";
import {
  createDynamoDedupeStore,
  createDynamoEventStore,
  createDynamoTempStore,
  createDynamoUserStore,
  type DocClient,
} from "./dynamodb.js";
import { verifyIdToken } from "./line-login.js";
import { createLineMessenger, toLineMessage } from "./line-messenger.js";
import { createMemoryTempStore } from "./memory.js";

type Item = Record<string, unknown>;

/**
 * DynamoDB の代わり。Query は pageSize 件ずつ返し、続きがあれば LastEvaluatedKey を付ける（本物は 1MB ごとに区切る）。
 */
function pagingDb(pageSize: number, ...keyNames: string[]): DocClient & { items: Map<string, Item> } {
  const items = new Map<string, Item>();
  const keyOf = (item: Item) => keyNames.map((k) => String(item[k])).join("|");
  const send = async (command: unknown) => {
    if (command instanceof PutCommand) {
      const item = command.input.Item as Item;
      if (command.input.ConditionExpression && items.has(keyOf(item))) {
        throw new ConditionalCheckFailedException({ message: "exists", $metadata: {} });
      }
      items.set(keyOf(item), structuredClone(item));
      return {};
    }
    if (command instanceof GetCommand) return { Item: items.get(keyOf(command.input.Key as Item)) };
    if (command instanceof DeleteCommand) {
      const key = keyOf(command.input.Key as Item);
      const old = items.get(key);
      items.delete(key);
      return { Attributes: command.input.ReturnValues === "ALL_OLD" ? old : undefined };
    }
    if (command instanceof QueryCommand) {
      const v = command.input.ExpressionAttributeValues ?? {};
      const all =
        ":u" in v
          ? [...items.values()].filter((i) => i.userId === v[":u"])
          : [...items.values()].filter((i) => i.pk === v[":p"] && String(i.sk).startsWith(String(v[":s"])));
      const start = command.input.ExclusiveStartKey ? Number(command.input.ExclusiveStartKey.offset) : 0;
      const page = all.slice(start, start + pageSize);
      const next = start + pageSize < all.length ? { offset: start + pageSize } : undefined;
      return { Items: page, LastEvaluatedKey: next };
    }
    throw new Error("テストで想定していない命令です");
  };
  return { send: send as DocClient["send"], items };
}

describe("DynamoDB：読み出しが何回かに分かれるとき（1MB を超えたとき）", () => {
  it("予定（byUser 索引）は続きも全部読む", async () => {
    const store = createDynamoEventStore(pagingDb(2, "eventId"), "Events");
    for (const id of ["a", "b", "c", "d", "e"]) await store.save(makeEvent({ eventId: id, userId: "U1" }));
    expect((await store.listByUser("U1")).map((e) => e.eventId).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  // 直した不具合（#29）： listWorkplaces は LastEvaluatedKey を見ていないので、2ページ目以降のバイト先が消える
  // （listByUser は続きを読んでいるのに、こちらは読んでいない。1MB を超えることはまずないので重さは低）
  it("バイト先は続きも全部読む", async () => {
    const store = createDynamoUserStore(pagingDb(2, "pk", "sk"), "State");
    for (const id of ["w1", "w2", "w3"]) {
      await store.saveWorkplace({
        workplaceId: id,
        userId: "U1",
        name: id,
        nameOnShiftTable: "山田",
        groupId: null,
      });
    }
    expect((await store.listWorkplaces("U1")).map((w) => w.workplaceId).sort()).toEqual(["w1", "w2", "w3"]);
  });

  // 直した不具合（#29）： listUserGroups も同じく続きを読まない
  it("見かけたグループは続きも全部読む", async () => {
    const store = createDynamoUserStore(pagingDb(2, "pk", "sk"), "State");
    for (const g of ["G1", "G2", "G3"]) await store.addUserGroup("U1", g);
    expect((await store.listUserGroups("U1")).sort()).toEqual(["G1", "G2", "G3"]);
  });
});

describe("DynamoDB：一時的な値の期限（TTL の削除は最大 48 時間遅れる）", () => {
  it("期限を過ぎたものは、まだ表に残っていても get・take で取り出せない", async () => {
    let now = 1000;
    const db = pagingDb(100, "pk", "sk");
    const store = createDynamoTempStore(db, "State", () => now);
    await store.put("p1", { a: 1 }, 60);
    now = 1060;
    expect(await store.get("p1")).toEqual({ a: 1 }); // ちょうど期限の秒はまだ使える
    now = 1061;
    expect(db.items.size).toBe(1);
    expect(await store.get("p1")).toBeNull();
    expect(await store.take("p1")).toBeNull();
  });

  it("false・0・空文字の値もそのまま取り出せる", async () => {
    const store = createDynamoTempStore(pagingDb(100, "pk", "sk"), "State", () => 1000);
    await store.put("f", false, 60);
    await store.put("z", 0, 60);
    expect(await store.get("f")).toBe(false);
    expect(await store.get("z")).toBe(0);
  });

  // 直したリスク（#30-4）：メモリの見本も DynamoDB と同じに期限を見る
  it("メモリの見本も、期限を過ぎた値は無いものとする（DynamoDB と同じ）", async () => {
    let now = 1000;
    const mem = createMemoryTempStore(() => now);
    await mem.put("p1", { a: 1 }, 60);
    now = 1060;
    expect(await mem.get("p1")).toEqual({ a: 1 });
    now = 1061;
    expect(await mem.get("p1")).toBeNull();
    expect(await mem.take("p1")).toBeNull();
  });
});

describe("DynamoDB：同じ Webhook の受け取り防止（F-18）", () => {
  it("条件付き書き込み以外のエラーは、そのまま投げる（受付は 500 を返して LINE に送り直してもらう）", async () => {
    const db: DocClient = {
      send: (async () => {
        throw new Error("ProvisionedThroughputExceeded");
      }) as DocClient["send"],
    };
    await expect(createDynamoDedupeStore(db, "Dedupe", 60).markIfNew("w1")).rejects.toThrow();
  });

  it("期限（expiresAt）は秒で入れる（DynamoDB の TTL は秒）", async () => {
    const db = pagingDb(100, "webhookEventId");
    await createDynamoDedupeStore(db, "Dedupe", 86400, () => 1_800_000_000).markIfNew("w1");
    expect(db.items.get("w1")?.expiresAt).toBe(1_800_086_400);
  });
});

describe("DynamoDB：利用者", () => {
  it("ブロックした人も購読URLで見つかる（見せるかどうかは ③ が決める）", async () => {
    const store = createDynamoUserStore(pagingDb(100, "pk", "sk"), "State");
    const u = { userId: "U1", displayName: "", calendarToken: "tok", blocked: true };
    await store.saveUser(u);
    expect(await store.findByCalendarToken("tok")).toEqual(u);
  });

  it("ほかの人の古いトークンで、別の人が見えることはない", async () => {
    const store = createDynamoUserStore(pagingDb(100, "pk", "sk"), "State");
    await store.saveUser({ userId: "U1", displayName: "", calendarToken: "t1", blocked: false });
    await store.saveUser({ userId: "U1", displayName: "", calendarToken: "t2", blocked: false });
    expect(await store.findByCalendarToken("t1")).toBeNull();
  });
});

function fetchSeq(...responses: (() => Response)[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  let i = 0;
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = responses[Math.min(i, responses.length - 1)];
    i++;
    if (!r) throw new Error("no response");
    return r();
  }) as unknown as typeof fetch;
  return { fn, calls };
}

describe("LINE へのメッセージ送信（シナリオ）", () => {
  it("トークンは Authorization ヘッダーだけに入れ、本文には入れない", async () => {
    const { fn, calls } = fetchSeq(() => new Response("{}", { status: 200 }));
    await createLineMessenger("very-secret-token", fn).push("U1", [{ text: "x" }]);
    expect(String(calls[0]?.init?.body)).not.toContain("very-secret-token");
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe(
      "Bearer very-secret-token",
    );
  });

  it("Flex が断られたときのログに、トークンや送ろうとした本文を出さない（6章）", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fn } = fetchSeq(
      () => new Response('{"message":"invalid","details":[{"property":"/contents"}]}', { status: 400 }),
      () => new Response("{}", { status: 200 }),
    );
    await createLineMessenger("very-secret-token", fn).push("U1", [
      { text: "土曜11時 天神で遊ぶ", flex: { type: "bubble" } },
    ]);
    const logged = err.mock.calls.flat().map(String).join(" ");
    err.mockRestore();
    expect(logged).not.toContain("very-secret-token");
    expect(logged).not.toContain("天神で遊ぶ");
  });

  it("応答トークンが使えない（400）とき、Flex でなければすぐエラーにする（呼び出し側がプッシュに切り替える）", async () => {
    const { fn, calls } = fetchSeq(() => new Response('{"message":"Invalid reply token"}', { status: 400 }));
    await expect(createLineMessenger("t", fn).reply("R-old", [{ text: "x" }])).rejects.toThrow(/reply 400/);
    expect(calls).toHaveLength(1);
  });

  it("ボタンは13個まで、カードの通知文は400文字まで", () => {
    const quickReply = Array.from({ length: 20 }, (_, i) => ({ label: `b${i}`, data: `p:${i}` }));
    const m = toLineMessage({ text: "あ".repeat(1000), flex: { type: "bubble" }, quickReply });
    expect((m.quickReply as { items: unknown[] }).items).toHaveLength(13);
    expect(String(m.altText).length).toBeLessThanOrEqual(400);
  });

  it("グループのメンバーでなければ（404）false、LINE の障害（500）ならエラー", async () => {
    const notMember = fetchSeq(() => new Response("{}", { status: 404 }));
    expect(await createLineMessenger("t", notMember.fn).isGroupMember("G1", "U1")).toBe(false);
    const down = fetchSeq(() => new Response("{}", { status: 500 }));
    await expect(createLineMessenger("t", down.fn).isGroupMember("G1", "U1")).rejects.toThrow();
  });

  it("画像の中身は data API から取り、content-type の付属情報を外す", async () => {
    const { fn, calls } = fetchSeq(
      () =>
        new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { "content-type": "image/jpeg; charset=x" },
        }),
    );
    const c = await createLineMessenger("t", fn).getContent("m/1");
    expect(calls[0]?.url).toBe("https://api-data.line.me/v2/bot/message/m%2F1/content");
    expect(c.mediaType).toBe("image/jpeg");
    expect([...c.data]).toEqual([1, 2]);
  });
});

describe("LIFF の ID トークンの確認", () => {
  it("チャネル ID（aud）を付けて LINE に確かめ、sub を返す", async () => {
    const { fn, calls } = fetchSeq(() => Response.json({ sub: "U1", aud: "123" }));
    expect(await verifyIdToken("idtoken", "123", fn)).toBe("U1");
    const body = new URLSearchParams(String(calls[0]?.init?.body));
    expect(body.get("client_id")).toBe("123");
    expect(body.get("id_token")).toBe("idtoken");
  });

  it("期限切れ・別のチャネル（LINE が 400）なら null", async () => {
    const { fn } = fetchSeq(() => Response.json({ error: "invalid_request" }, { status: 400 }));
    expect(await verifyIdToken("expired", "123", fn)).toBeNull();
  });
});
