import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { makeEvent } from "../core/test-helpers.js";
import {
  createDynamoDedupeStore,
  createDynamoEventStore,
  createDynamoPendingStore,
  type DocClient,
} from "./dynamodb.js";

type Item = Record<string, unknown>;

/** DynamoDB の代わり。テストで使う命令（Put・Delete・Query）だけをまねる */
function fakeDb(keyName: string): DocClient & { items: Map<unknown, Item> } {
  const items = new Map<unknown, Item>();
  const send = async (command: unknown) => {
    if (command instanceof PutCommand) {
      const item = command.input.Item as Item;
      const key = item[keyName];
      if (command.input.ConditionExpression && items.has(key)) {
        throw new ConditionalCheckFailedException({ message: "exists", $metadata: {} });
      }
      items.set(key, structuredClone(item));
      return {};
    }
    if (command instanceof DeleteCommand) {
      const key = (command.input.Key as Item)[keyName];
      const old = items.get(key);
      items.delete(key);
      return { Attributes: command.input.ReturnValues === "ALL_OLD" ? old : undefined };
    }
    if (command instanceof QueryCommand) {
      const userId = command.input.ExpressionAttributeValues?.[":u"];
      return { Items: [...items.values()].filter((i) => i.userId === userId) };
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

describe("DynamoDB の確認待ちの表", () => {
  it("一度取り出したら、もう一度は取り出せない（2回押されても1回だけ登録）", async () => {
    const store = createDynamoPendingStore(fakeDb("pendingId"), "Pending", 60, () => 1000);
    await store.put("p1", makeEvent({}));
    expect(await store.take("p1")).toEqual(makeEvent({}));
    expect(await store.take("p1")).toBeNull();
  });

  it("期限を過ぎたものは取り出せない", async () => {
    let now = 1000;
    const store = createDynamoPendingStore(fakeDb("pendingId"), "Pending", 60, () => now);
    await store.put("p1", makeEvent({}));
    now = 1061;
    expect(await store.take("p1")).toBeNull();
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
