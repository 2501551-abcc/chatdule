// DB の代わり（メモリ上）。手元での確認（npm run fake）とテスト用。本番は dynamodb.ts。
import {
  nowEpochSeconds,
  type BotUser,
  type GroupInfo,
  type ScheduleEvent,
  type Workplace,
} from "../shared/index.js";
import type { EventStore, TempStore, UserStore } from "../core/ports.js";

export function createMemoryEventStore(
  initial: ScheduleEvent[] = [],
): EventStore & { all(): ScheduleEvent[] } {
  const map = new Map(initial.map((e) => [e.eventId, e]));
  return {
    async listByUser(userId) {
      return [...map.values()].filter((e) => e.userId === userId);
    },
    async get(eventId) {
      return map.get(eventId) ?? null;
    },
    async save(event) {
      map.set(event.eventId, event);
    },
    async remove(eventId) {
      map.delete(eventId);
    },
    all: () => [...map.values()],
  };
}

export function createMemoryUserStore(): UserStore {
  const users = new Map<string, BotUser>();
  const workplaces = new Map<string, Workplace>();
  const groups = new Map<string, GroupInfo>();
  const userGroups = new Set<string>();
  return {
    async getUser(userId) {
      return users.get(userId) ?? null;
    },
    async saveUser(user) {
      users.set(user.userId, user);
    },
    async findByCalendarToken(token) {
      return [...users.values()].find((u) => u.calendarToken === token) ?? null;
    },
    async listWorkplaces(userId) {
      return [...workplaces.values()].filter((w) => w.userId === userId);
    },
    async saveWorkplace(w) {
      workplaces.set(`${w.userId}#${w.workplaceId}`, w);
    },
    async removeWorkplace(userId, workplaceId) {
      workplaces.delete(`${userId}#${workplaceId}`);
    },
    async addUserGroup(userId, groupId) {
      userGroups.add(`${userId}#${groupId}`);
    },
    async listUserGroups(userId) {
      return [...userGroups].filter((k) => k.startsWith(`${userId}#`)).map((k) => k.slice(userId.length + 1));
    },
    async getGroup(groupId) {
      return groups.get(groupId) ?? null;
    },
    async saveGroup(group) {
      groups.set(group.groupId, group);
    },
  };
}

/**
 * 期限も DynamoDB（dynamodb.ts の createDynamoTempStore）と同じに見る：expiresAt を過ぎたら無いものとする（#30-4）。
 * clock は今の時刻（1970年からの秒）。テストでは時計を進めて期限切れを確かめる
 */
export function createMemoryTempStore(
  clock: () => number = () => nowEpochSeconds(),
): TempStore & { keys(): string[] } {
  const map = new Map<string, { value: unknown; expiresAt: number }>();
  const read = (key: string): unknown => {
    const item = map.get(key);
    if (!item) return null;
    if (item.expiresAt < clock()) {
      map.delete(key);
      return null;
    }
    return item.value;
  };
  return {
    async put(key, value, ttlSeconds) {
      map.set(key, { value: structuredClone(value), expiresAt: clock() + ttlSeconds });
    },
    async get(key) {
      return read(key);
    },
    async take(key) {
      const v = read(key);
      map.delete(key);
      return v;
    },
    async remove(key) {
      map.delete(key);
    },
    keys: () => [...map.keys()].filter((k) => read(k) !== null),
  };
}
