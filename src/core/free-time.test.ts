import { describe, expect, it } from "vitest";
import { defaultConfig } from "./config.js";
import { findFreeTime } from "./free-time.js";
import { makeEvent } from "./test-helpers.js";

const D = "2026-12-09";

describe("findFreeTime（基本）", () => {
  it("予定がない日は 8:00〜23:00 がまるごと空き", () => {
    const result = findFreeTime({ from: D, to: D, events: [] });
    expect(result).toEqual({
      days: [{ date: D, slots: [{ start: "08:00", end: "23:00" }], openEndFrom: null }],
      tentativeCount: 0,
    });
  });
  it("期間のすべての日を出す（最初と最後の日を含む）", () => {
    const result = findFreeTime({ from: "2026-12-30", to: "2027-01-01", events: [] });
    expect(result.days.map((d) => d.date)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
  });
  it("時刻の分かる予定の時間だけ空きから除き、続いた空きはまとめる", () => {
    const shift = makeEvent({ kind: "shift", startTime: "10:00", endTime: "13:00" });
    const result = findFreeTime({ from: D, to: D, events: [shift] });
    expect(result.days[0]?.slots).toEqual([
      { start: "08:00", end: "10:00" },
      { start: "13:00", end: "23:00" },
    ]);
  });
  it("コマの途中まで予定があるときは、そのコマは空きにしない", () => {
    const play = makeEvent({ startTime: "10:05", endTime: "10:50" });
    const result = findFreeTime({ from: D, to: D, events: [play] });
    expect(result.days[0]?.slots).toEqual([
      { start: "08:00", end: "10:00" },
      { start: "11:00", end: "23:00" },
    ]);
  });
  it("コマの大きさは設定で変えられる（60分）", () => {
    const play = makeEvent({ startTime: "10:05", endTime: "10:50" });
    const result = findFreeTime({ from: D, to: D, events: [play] }, { ...defaultConfig, slotMinutes: 60 });
    expect(result.days[0]?.slots).toEqual([
      { start: "08:00", end: "10:00" },
      { start: "11:00", end: "23:00" },
    ]);
  });
  it('1日の終わりが 24時なら "24:00" と出す', () => {
    const result = findFreeTime({ from: D, to: D, events: [] }, { ...defaultConfig, freeDayEnd: 24 * 60 });
    expect(result.days[0]?.slots).toEqual([{ start: "08:00", end: "24:00" }]);
  });
  it("空きのない日も、slots を空にして出す", () => {
    const shift = makeEvent({ kind: "shift", startTime: "07:00", endTime: "23:30" });
    const result = findFreeTime({ from: D, to: D, events: [shift] });
    expect(result.days).toEqual([{ date: D, slots: [], openEndFrom: null }]);
  });
  it("期間の外の予定は関係ない", () => {
    const other = makeEvent({ date: "2026-12-11", startTime: "10:00", endTime: "13:00" });
    const result = findFreeTime({ from: D, to: D, events: [other] });
    expect(result.days[0]?.slots).toEqual([{ start: "08:00", end: "23:00" }]);
  });
});

describe("findFreeTime（日をまたぐ予定）", () => {
  it("夜勤 22:00〜翌5:00 は次の日の朝もふさぐ", () => {
    const night = makeEvent({ kind: "shift", startTime: "22:00", endTime: "09:00" });
    const result = findFreeTime({ from: D, to: "2026-12-10", events: [night] });
    expect(result.days.map((d) => d.slots)).toEqual([
      [{ start: "08:00", end: "22:00" }],
      [{ start: "09:00", end: "23:00" }],
    ]);
  });
  it("期間の前の日に始まる夜勤も、期間の最初の日をふさぐ", () => {
    const night = makeEvent({ kind: "shift", date: "2026-12-08", startTime: "22:00", endTime: "10:00" });
    const result = findFreeTime({ from: D, to: D, events: [night] });
    expect(result.days[0]?.slots).toEqual([{ start: "10:00", end: "23:00" }]);
  });
});

describe("findFreeTime（終わり未定）", () => {
  it("終わり未定の予定は、開始からその日の終わりまでふさぎ、openEndFrom に開始を入れる", () => {
    const play = makeEvent({ startTime: "15:00", endTime: null });
    const result = findFreeTime({ from: D, to: D, events: [play] });
    expect(result.days[0]).toEqual({
      date: D,
      slots: [{ start: "08:00", end: "15:00" }],
      openEndFrom: "15:00",
    });
  });
  it("終わり未定が2つある日は、早いほうを openEndFrom にする", () => {
    const a = makeEvent({ eventId: "a", startTime: "18:00", endTime: null });
    const b = makeEvent({ eventId: "b", startTime: "12:00", endTime: null });
    const result = findFreeTime({ from: D, to: D, events: [a, b] });
    expect(result.days[0]?.openEndFrom).toBe("12:00");
  });
  it("終わり未定の予定は次の日をふさがない", () => {
    const play = makeEvent({ startTime: "20:00", endTime: null });
    const result = findFreeTime({ from: D, to: "2026-12-10", events: [play] });
    expect(result.days[1]).toEqual({
      date: "2026-12-10",
      slots: [{ start: "08:00", end: "23:00" }],
      openEndFrom: null,
    });
  });
});

describe("findFreeTime（あいまいな時刻・日付だけ・何日もある予定）", () => {
  it("あいまいな時刻の予定は、その範囲（夕方 16:00〜19:00）をふさぐ", () => {
    const vague = makeEvent({ startTime: null, endTime: null, vagueTime: "evening" });
    const result = findFreeTime({ from: D, to: D, events: [vague] });
    expect(result.days[0]?.slots).toEqual([
      { start: "08:00", end: "16:00" },
      { start: "19:00", end: "23:00" },
    ]);
  });
  it("日付だけ・終日の予定は、その日をまるごとふさぐ", () => {
    const allDay = makeEvent({ startTime: null, endTime: null });
    const result = findFreeTime({ from: D, to: D, events: [allDay] });
    expect(result.days[0]?.slots).toEqual([]);
  });
  it("何日もある日付だけの予定（旅行）は、期間のすべての日をふさぐ", () => {
    const trip = makeEvent({ startTime: null, endTime: null, date: D, endDate: "2026-12-10" });
    const result = findFreeTime({ from: D, to: "2026-12-11", events: [trip] });
    expect(result.days.map((d) => d.slots.length)).toEqual([0, 0, 1]);
  });
  it("時刻つきで何日もある予定は、最初の日の開始から最後の日の終了までふさぐ", () => {
    const camp = makeEvent({ date: D, startTime: "15:00", endDate: "2026-12-11", endTime: "12:00" });
    const result = findFreeTime({ from: D, to: "2026-12-11", events: [camp] });
    expect(result.days.map((d) => d.slots)).toEqual([
      [{ start: "08:00", end: "15:00" }],
      [],
      [{ start: "12:00", end: "23:00" }],
    ]);
  });
});

describe("findFreeTime（仮の予定）", () => {
  it("仮の予定は空き時間をふさがず、期間内の件数だけ数える", () => {
    const tentative = makeEvent({ status: "tentative", startTime: "10:00", endTime: "13:00" });
    const outside = makeEvent({ eventId: "x", status: "tentative", date: "2026-12-20" });
    const result = findFreeTime({ from: D, to: D, events: [tentative, outside] });
    expect(result.days[0]?.slots).toEqual([{ start: "08:00", end: "23:00" }]);
    expect(result.tentativeCount).toBe(1);
  });
  it("期間の前に始まって期間にかかる仮の予定も数える", () => {
    const trip = makeEvent({ status: "tentative", date: "2026-12-07", endDate: D, startTime: null });
    expect(findFreeTime({ from: D, to: D, events: [trip] }).tentativeCount).toBe(1);
  });
});

describe("findFreeTime（今の時刻）", () => {
  it("今日は今より前のコマを空きにしない（コマの区切りに切り上げる）", () => {
    const result = findFreeTime({ from: D, to: D, events: [], now: { date: D, time: "10:07" } });
    expect(result.days[0]?.slots).toEqual([{ start: "10:15", end: "23:00" }]);
  });
  it("ちょうどコマの区切りなら、そのコマから空き", () => {
    const result = findFreeTime({ from: D, to: D, events: [], now: { date: D, time: "10:15" } });
    expect(result.days[0]?.slots).toEqual([{ start: "10:15", end: "23:00" }]);
  });
  it("今日より前の日は出さず、明日からは影響しない", () => {
    const result = findFreeTime({
      from: "2026-12-08",
      to: "2026-12-10",
      events: [],
      now: { date: D, time: "22:50" },
    });
    expect(result.days).toEqual([
      { date: D, slots: [], openEndFrom: null },
      { date: "2026-12-10", slots: [{ start: "08:00", end: "23:00" }], openEndFrom: null },
    ]);
  });
});
