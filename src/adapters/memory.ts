// DB の代わり（メモリ上）。手元での確認（npm run fake）とテスト用。本番は dynamodb.ts。
import type { BotUser, GroupInfo, ScheduleEvent, Workplace } from "../shared/index.js";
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

/** 期限は見ない（手元とテストでは十分なため） */
export function createMemoryTempStore(): TempStore & { keys(): string[] } {
  const map = new Map<string, unknown>();
  return {
    async put(key, value) {
      map.set(key, structuredClone(value));
    },
    async get(key) {
      return map.get(key) ?? null;
    },
    async take(key) {
      const v = map.get(key) ?? null;
      map.delete(key);
      return v;
    },
    async remove(key) {
      map.delete(key);
    },
    keys: () => [...map.keys()],
  };
}
