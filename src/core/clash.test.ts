import { describe, expect, it } from "vitest";
import { findClashes } from "./clash.js";
import { makeEvent } from "./test-helpers.js";

describe("findClashes（確実なかぶり）", () => {
  const shift = makeEvent({ eventId: "s1", kind: "shift", startTime: "10:00", endTime: "13:00" });

  it("時間帯が重なればかぶり", () => {
    const play = makeEvent({ eventId: "p1", startTime: "12:00", endTime: "15:00" });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("終了と開始が同じならかぶらない", () => {
    const play = makeEvent({ eventId: "p1", startTime: "13:00", endTime: "15:00" });
    expect(findClashes(play, [shift])).toEqual([]);
  });
  it("終わり未定でも、開始が相手の時間内ならかぶり（11時の約束と10〜13時のシフト）", () => {
    const play = makeEvent({ eventId: "p1", startTime: "11:00", endTime: null });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("違う日はかぶらない", () => {
    const play = makeEvent({ eventId: "p1", date: "2026-12-10", startTime: "11:00", endTime: "12:00" });
    expect(findClashes(play, [shift])).toEqual([]);
  });
  it("仮の予定どうしは知らせない", () => {
    const a = makeEvent({ eventId: "a", status: "tentative", startTime: "11:00", endTime: "12:00" });
    const b = makeEvent({ eventId: "b", status: "tentative", startTime: "11:00", endTime: "12:00" });
    expect(findClashes(a, [b])).toEqual([]);
  });
});
