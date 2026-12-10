import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, GetCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { makeEvent } from "../core/test-helpers.js";
import {
  createDynamoDedupeStore,
  createDynamoEventStore,
  createDynamoTempStore,
  createDynamoUserStore,
  type DocClient,
} from "./dynamodb.js";

type Item = Record<string, unknown>;

/** DynamoDB の代わり。テストで使う命令（Put・Get・Delete・Query）だけをまねる。keyNames は表のキー */
function fakeDb(...keyNames: string[]): DocClient & { items: Map<unknown, Item> } {
  const items = new Map<unknown, Item>();
  const keyOf = (item: Item) => keyNames.map((k) => String(item[k])).join("|");
  const send = async (command: unknown) => {
    if (command instanceof PutCommand) {
      const item = command.input.Item as Item;
      const key = keyOf(item);
      if (command.input.ConditionExpression && items.has(key)) {
        throw new ConditionalCheckFailedException({ message: "exists", $metadata: {} });
      }
      items.set(key, structuredClone(item));
      return {};
    }
    if (command instanceof GetCommand) {
      return { Item: items.get(keyOf(command.input.Key as Item)) };
    }
    if (command instanceof DeleteCommand) {
      const key = keyOf(command.input.Key as Item);
      const old = items.get(key);
      items.delete(key);
      return { Attributes: command.input.ReturnValues === "ALL_OLD" ? old : undefined };
    }
    if (command instanceof QueryCommand) {
      const v = command.input.ExpressionAttributeValues ?? {};
      if (":u" in v) return { Items: [...items.values()].filter((i) => i.userId === v[":u"]) };
      return {
        Items: [...items.values()].filter(
          (i) => i.pk === v[":p"] && String(i.sk).startsWith(String(v[":s"])),
        ),
      };
    }
    throw new Error("テストで想定していない命令です");
  };
  return { send: send as DocClient["send"], items };
}

describe("DynamoDB の予定の表", () => {
  it("保存した予定を利用者ごとに読み出せる", async () => {
    const store = createDynamoEventStore(fakeDb("eventId"), "Events");
    await store.save(makeEvent({ eventId: "a", userId: "U1" }));
    await store.save(makeEvent({ eventId: "b", userId: "U2" }));
    const list = await store.listByUser("U1");
    expect(list.map((e) => e.eventId)).toEqual(["a"]);
  });

  it("消した予定は読み出されない", async () => {
    const store = createDynamoEventStore(fakeDb("eventId"), "Events");
    await store.save(makeEvent({ eventId: "a", userId: "U1" }));
    await store.remove("a");
    expect(await store.listByUser("U1")).toEqual([]);
  });

  it("形がおかしいデータが入っていたらエラーにする", async () => {
    const db = fakeDb("eventId");
    db.items.set("x", { eventId: "x", userId: "U1", date: "12月9日" });
    const store = createDynamoEventStore(db, "Events");
    await expect(store.listByUser("U1")).rejects.toThrow();
  });
});

describe("DynamoDB の一時的な値", () => {
  it("一度取り出したら、もう一度は取り出せない（2回押されても1回だけ登録）", async () => {
    const store = createDynamoTempStore(fakeDb("pk", "sk"), "State", () => 1000);
    await store.put("p1", { a: 1 }, 60);
    expect(await store.get("p1")).toEqual({ a: 1 });
    expect(await store.take("p1")).toEqual({ a: 1 });
    expect(await store.take("p1")).toBeNull();
  });

  it("期限を過ぎたものは取り出せない", async () => {
    let now = 1000;
    const store = createDynamoTempStore(fakeDb("pk", "sk"), "State", () => now);
    await store.put("p1", { a: 1 }, 60);
    now = 1061;
    expect(await store.get("p1")).toBeNull();
  });
});

describe("DynamoDB の利用者・バイト先・グループ", () => {
  const user = { userId: "U1", displayName: "", calendarToken: "tok1", blocked: false };

  it("購読URLの文字列から利用者を探せる。再発行した古い文字列では見つからない", async () => {
    const store = createDynamoUserStore(fakeDb("pk", "sk"), "State");
    await store.saveUser(user);
    expect(await store.findByCalendarToken("tok1")).toEqual(user);
    await store.saveUser({ ...user, calendarToken: "tok2" });
    expect(await store.findByCalendarToken("tok1")).toBeNull();
    expect((await store.findByCalendarToken("tok2"))?.userId).toBe("U1");
  });

  it("バイト先を利用者ごとに読み出せて、消せる", async () => {
    const store = createDynamoUserStore(fakeDb("pk", "sk"), "State");
    await store.saveUser(user);
    const wp = { workplaceId: "w1", userId: "U1", name: "カフェ", nameOnShiftTable: "山田", groupId: null };
    await store.saveWorkplace(wp);
    expect(await store.listWorkplaces("U1")).toEqual([wp]);
    await store.removeWorkplace("U1", "w1");
    expect(await store.listWorkplaces("U1")).toEqual([]);
  });

  it("グループを保存して読み出せる", async () => {
    const store = createDynamoUserStore(fakeDb("pk", "sk"), "State");
    const g = { groupId: "G1", name: "カフェ", userIds: ["U1"], active: true };
    await store.saveGroup(g);
    expect(await store.getGroup("G1")).toEqual(g);
  });
});

describe("同じ Webhook の受け取り防止（F-18）", () => {
  it("はじめての ID は true、2回目は false", async () => {
    const store = createDynamoDedupeStore(fakeDb("webhookEventId"), "Dedupe", 60, () => 1000);
    expect(await store.markIfNew("w1")).toBe(true);
    expect(await store.markIfNew("w1")).toBe(false);
    expect(await store.markIfNew("w2")).toBe(true);
  });
});
