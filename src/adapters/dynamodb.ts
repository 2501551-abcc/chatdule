// 本物の DB（DynamoDB）。担当A。表の名前は環境変数で受け取る（infra/template.yaml で作る）。
// 読み出したデータは必ずスキーマで検査してから使う。
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DeleteCommand, DynamoDBDocumentClient, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { nowEpochSeconds, scheduleEvent } from "../shared/index.js";
import type { EventStore, PendingStore } from "../core/ports.js";

export type DocClient = Pick<DynamoDBDocumentClient, "send">;

export function createDocClient(): DocClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
}

/** 予定の表。キーは eventId、利用者ごとに引くための索引 byUser（キーは userId） */
export function createDynamoEventStore(db: DocClient, tableName: string): EventStore {
  return {
    async listByUser(userId) {
      const items: unknown[] = [];
      let startKey: Record<string, unknown> | undefined;
      do {
        const res = await db.send(
          new QueryCommand({
            TableName: tableName,
            IndexName: "byUser",
            KeyConditionExpression: "userId = :u",
            ExpressionAttributeValues: { ":u": userId },
            ExclusiveStartKey: startKey,
          }),
        );
        items.push(...(res.Items ?? []));
        startKey = res.LastEvaluatedKey;
      } while (startKey);
      return items.map((item) => scheduleEvent.parse(item));
    },
    async save(event) {
      await db.send(new PutCommand({ TableName: tableName, Item: scheduleEvent.parse(event) }));
    },
    async remove(eventId) {
      await db.send(new DeleteCommand({ TableName: tableName, Key: { eventId } }));
    },
  };
}

/** 確認待ちの予定の表。キーは pendingId。expiresAt を過ぎたものは DynamoDB が自動で消す（TTL） */
export function createDynamoPendingStore(
  db: DocClient,
  tableName: string,
  ttlSeconds: number,
  now: () => number = () => nowEpochSeconds(),
): PendingStore {
  return {
    async put(pendingId, event) {
      await db.send(
        new PutCommand({
          TableName: tableName,
          Item: { pendingId, event: scheduleEvent.parse(event), expiresAt: now() + ttlSeconds },
        }),
      );
    },
    async take(pendingId) {
      // 読むと同時に消す（同じボタンを2回押されても1回だけ登録する）
      const res = await db.send(
        new DeleteCommand({ TableName: tableName, Key: { pendingId }, ReturnValues: "ALL_OLD" }),
      );
      const item = res.Attributes;
      if (!item) return null;
      // TTL の削除は遅れることがあるので、期限は自分でも確かめる
      if (typeof item.expiresAt === "number" && item.expiresAt < now()) return null;
      return scheduleEvent.parse(item.event);
    },
  };
}

/** 同じ Webhook を2回処理しないための記録（F-18） */
export interface DedupeStore {
  /** はじめて見た ID なら true。もう見た ID なら false */
  markIfNew(id: string): Promise<boolean>;
}

export function createDynamoDedupeStore(
  db: DocClient,
  tableName: string,
  ttlSeconds: number,
  now: () => number = () => nowEpochSeconds(),
): DedupeStore {
  return {
    async markIfNew(id) {
      try {
        await db.send(
          new PutCommand({
            TableName: tableName,
            Item: { webhookEventId: id, expiresAt: now() + ttlSeconds },
            ConditionExpression: "attribute_not_exists(webhookEventId)",
          }),
        );
        return true;
      } catch (e) {
        if (e instanceof ConditionalCheckFailedException) return false;
        throw e;
      }
    },
  };
}
