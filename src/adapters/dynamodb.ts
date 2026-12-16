// 本物の DB（DynamoDB）。担当A。表の名前は環境変数で受け取る（infra/template.yaml で作る）。
// 読み出したデータは必ずスキーマで検査してから使う。
import { ConditionalCheckFailedException, DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from "@aws-sdk/lib-dynamodb";
import { botUser, groupInfo, nowEpochSeconds, scheduleEvent, workplace } from "../shared/index.js";
import type { EventStore, TempStore, UserStore } from "../core/ports.js";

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
    async get(eventId) {
      const res = await db.send(new GetCommand({ TableName: tableName, Key: { eventId } }));
      return res.Item ? scheduleEvent.parse(res.Item) : null;
    },
    async save(event) {
      await db.send(new PutCommand({ TableName: tableName, Item: scheduleEvent.parse(event) }));
    },
    async remove(eventId) {
      await db.send(new DeleteCommand({ TableName: tableName, Key: { eventId } }));
    },
  };
}

/**
 * 利用者・バイト先・グループと、一時的な値をまとめて入れる表（キーは pk と sk）。
 * - 利用者      pk=user#{userId}   sk=profile
 * - バイト先    pk=user#{userId}   sk=wp#{workplaceId}
 * - 購読URL     pk=cal#{token}     sk=user（userId だけ）
 * - 見かけたグループ pk=user#{userId} sk=grp#{groupId}
 * - グループ    pk=group#{groupId} sk=info
 * - 一時的な値  pk=temp#{key}      sk=-（expiresAt を過ぎたら DynamoDB が自動で消す）
 */
export function createDynamoUserStore(db: DocClient, tableName: string): UserStore {
  const getItem = async (pk: string, sk: string) =>
    (await db.send(new GetCommand({ TableName: tableName, Key: { pk, sk } }))).Item;
  const put = (item: Record<string, unknown>) =>
    db.send(new PutCommand({ TableName: tableName, Item: item }));
  /** pk の中で sk が prefix で始まるものを、続きのページまで全部読む（1MB ごとに区切られるため） */
  const queryAll = async (pk: string, prefix: string): Promise<Record<string, unknown>[]> => {
    const items: Record<string, unknown>[] = [];
    let startKey: Record<string, unknown> | undefined;
    do {
      const res = await db.send(
        new QueryCommand({
          TableName: tableName,
          KeyConditionExpression: "pk = :p AND begins_with(sk, :s)",
          ExpressionAttributeValues: { ":p": pk, ":s": prefix },
          ExclusiveStartKey: startKey,
        }),
      );
      items.push(...(res.Items ?? []));
      startKey = res.LastEvaluatedKey;
    } while (startKey);
    return items;
  };
  return {
    async getUser(userId) {
      const item = await getItem(`user#${userId}`, "profile");
      return item ? botUser.parse(item.data) : null;
    },
    async saveUser(user) {
      const data = botUser.parse(user);
      await put({ pk: `user#${user.userId}`, sk: "profile", data });
      await put({ pk: `cal#${user.calendarToken}`, sk: "user", userId: user.userId });
    },
    async findByCalendarToken(token) {
      const item = await getItem(`cal#${token}`, "user");
      if (!item || typeof item.userId !== "string") return null;
      const user = await this.getUser(item.userId);
      // 再発行した古い URL は使えない
      return user && user.calendarToken === token ? user : null;
    },
    async listWorkplaces(userId) {
      const items = await queryAll(`user#${userId}`, "wp#");
      return items.map((item) => workplace.parse(item.data));
    },
    async saveWorkplace(w) {
      await put({ pk: `user#${w.userId}`, sk: `wp#${w.workplaceId}`, data: workplace.parse(w) });
    },
    async removeWorkplace(userId, workplaceId) {
      await db.send(
        new DeleteCommand({ TableName: tableName, Key: { pk: `user#${userId}`, sk: `wp#${workplaceId}` } }),
      );
    },
    async addUserGroup(userId, groupId) {
      await put({ pk: `user#${userId}`, sk: `grp#${groupId}`, groupId });
    },
    async listUserGroups(userId) {
      const items = await queryAll(`user#${userId}`, "grp#");
      return items.flatMap((item) => (typeof item.groupId === "string" ? [item.groupId] : []));
    },
    async getGroup(groupId) {
      const item = await getItem(`group#${groupId}`, "info");
      return item ? groupInfo.parse(item.data) : null;
    },
    async saveGroup(group) {
      await put({ pk: `group#${group.groupId}`, sk: "info", data: groupInfo.parse(group) });
    },
  };
}

export function createDynamoTempStore(
  db: DocClient,
  tableName: string,
  now: () => number = () => nowEpochSeconds(),
): TempStore {
  const key = (k: string) => ({ pk: `temp#${k}`, sk: "-" });
  // TTL の削除は遅れることがあるので、期限は自分でも確かめる
  const alive = (item: Record<string, unknown> | undefined) =>
    item && typeof item.expiresAt === "number" && item.expiresAt >= now() ? (item.value ?? null) : null;
  return {
    async put(k, value, ttlSeconds) {
      await db.send(
        new PutCommand({ TableName: tableName, Item: { ...key(k), value, expiresAt: now() + ttlSeconds } }),
      );
    },
    async get(k) {
      return alive((await db.send(new GetCommand({ TableName: tableName, Key: key(k) }))).Item);
    },
    async take(k) {
      // 読むと同時に消す（同じボタンを2回押されても1回だけ動く）
      const res = await db.send(
        new DeleteCommand({ TableName: tableName, Key: key(k), ReturnValues: "ALL_OLD" }),
      );
      return alive(res.Attributes);
    },
    async remove(k) {
      await db.send(new DeleteCommand({ TableName: tableName, Key: key(k) }));
    },
  };
}

/** 同じ Webhook を2回処理しないための記録（F-18） */
export interface DedupeStore {
  /** はじめて見た ID なら true。もう見た ID なら false */
  markIfNew(id: string): Promise<boolean>;
  /** 覚えた ID を忘れる（SQS に入れられなかったとき、LINE の送り直しで入れ直せるように） */
  forget(id: string): Promise<void>;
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
    async forget(id) {
      await db.send(new DeleteCommand({ TableName: tableName, Key: { webhookEventId: id } }));
    },
  };
}
