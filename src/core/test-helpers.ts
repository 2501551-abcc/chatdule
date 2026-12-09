// テスト用の予定を短く作るための関数
import type { ScheduleEvent } from "../shared/index.js";

export function makeEvent(overrides: Partial<ScheduleEvent>): ScheduleEvent {
  return {
    eventId: "e1",
    userId: "U-test",
    title: "テストの予定",
    kind: "play",
    status: "confirmed",
    date: "2026-12-09",
    startTime: "11:00",
    endTime: null,
    endDate: null,
    vagueTime: null,
    place: null,
    workplaceId: null,
    source: { type: "direct", groupId: null, messageId: null },
    ...overrides,
  };
}
