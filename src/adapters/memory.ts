// DB の代わり（メモリ上）。手元での確認とテスト用。本番は DynamoDB 版を作る（担当A）。
import type { ScheduleEvent } from "../shared/index.js";
import type { EventStore, PendingStore } from "../core/ports.js";

export function createMemoryEventStore(
  initial: ScheduleEvent[] = [],
): EventStore & { all(): ScheduleEvent[] } {
  const map = new Map(initial.map((e) => [e.eventId, e]));
  return {
    async listByUser(userId) {
      return [...map.values()].filter((e) => e.userId === userId);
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

export function createMemoryPendingStore(): PendingStore {
  const map = new Map<string, ScheduleEvent>();
  return {
    async put(id, event) {
      map.set(id, event);
    },
    async take(id) {
      const e = map.get(id) ?? null;
      map.delete(id);
      return e;
    },
  };
}
