import { describe, expect, it } from "vitest";
import { findClashes } from "./clash.js";
import { defaultConfig } from "./config.js";
import { messages } from "./messages.js";
import { makeEvent } from "./test-helpers.js";

describe("findClashes（確実なかぶり）", () => {
  const shift = makeEvent({ eventId: "s1", kind: "shift", startTime: "10:00", endTime: "13:00" });

  it("時間帯が重なればかぶり", () => {
    const play = makeEvent({ eventId: "p1", startTime: "12:00", endTime: "15:00" });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("1分だけ重なってもかぶり", () => {
    const play = makeEvent({ eventId: "p1", startTime: "12:59", endTime: "15:00" });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("終了と開始が同じならかぶらない", () => {
    const play = makeEvent({ eventId: "p1", startTime: "13:00", endTime: "15:00" });
    expect(findClashes(play, [shift]).filter((c) => c.kind !== "shortGap")).toEqual([]);
  });
  it("終わり未定でも、開始が相手の時間内ならかぶり（11時の約束と10〜13時のシフト）", () => {
    const play = makeEvent({ eventId: "p1", startTime: "11:00", endTime: null });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("開始時刻が同じなら、内容が違っても確実なかぶり", () => {
    const play = makeEvent({ eventId: "p1", title: "カラオケ", startTime: "10:00", endTime: null });
    expect(findClashes(play, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("終わり未定どうしでも、開始時刻が同じならかぶり", () => {
    const a = makeEvent({ eventId: "a", title: "ごはん", startTime: "18:00", endTime: null });
    const b = makeEvent({ eventId: "b", title: "映画", startTime: "18:00", endTime: null });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("違う日はかぶらない", () => {
    const play = makeEvent({ eventId: "p1", date: "2026-12-10", startTime: "11:00", endTime: "12:00" });
    expect(findClashes(play, [shift])).toEqual([]);
  });
  it("同じ eventId の予定（自分自身）とは比べない", () => {
    const self = makeEvent({ eventId: "s1", kind: "shift", startTime: "10:00", endTime: "13:00" });
    expect(findClashes(self, [shift])).toEqual([]);
  });
  it("場所が違っても、移動時間は考えない（重ならなければかぶりではない）", () => {
    const a = makeEvent({ eventId: "a", startTime: "14:00", endTime: "15:00", place: "大阪" });
    const b = makeEvent({ eventId: "b", startTime: "16:00", endTime: "17:00", place: "東京" });
    expect(findClashes(a, [b])).toEqual([]);
  });
});

describe("findClashes（終わり未定）", () => {
  it("前の予定の終わりが分からず、後の予定がその開始から3時間以上あとなら、かぶりにも間が短いにもしない", () => {
    const before = makeEvent({ eventId: "a", startTime: "11:00", endTime: null });
    const after = makeEvent({ eventId: "b", startTime: "14:00", endTime: "15:00" });
    expect(findClashes(after, [before])).toEqual([]);
    expect(findClashes(before, [after])).toEqual([]);
  });
  it("前の予定の終わりが分からず、後の予定がその開始から3時間未満なら、かぶるかも（v1.14）", () => {
    const shift = makeEvent({
      eventId: "s",
      kind: "shift",
      title: "バイト",
      startTime: "21:00",
      endTime: null,
    });
    const meet = makeEvent({ eventId: "m", title: "天神で待ち合わせ", startTime: "22:00", endTime: null });
    expect(findClashes(shift, [meet]).map((c) => c.kind)).toEqual(["maybe"]);
    expect(findClashes(meet, [shift]).map((c) => c.kind)).toEqual(["maybe"]);
    const exact = makeEvent({ eventId: "e", title: "ご飯", startTime: "23:30", endTime: "23:59" });
    expect(findClashes(exact, [shift]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("終わり未定でかぶるかもしれないときは、どちらの終わりが未定かを書く", () => {
    const shift = makeEvent({
      eventId: "s",
      kind: "shift",
      title: "バイト",
      startTime: "21:00",
      endTime: null,
    });
    const meet = makeEvent({ eventId: "m", title: "天神で待ち合わせ", startTime: "22:00", endTime: null });
    expect(JSON.stringify(messages.m22Maybe(shift, meet).flex)).toContain(
      "「バイト」（21:00〜）の終わりが未定のため、22:00より前に終わるか分かりません",
    );
  });
  it("終わり未定の予定の開始が相手の終了と同じならかぶらない（間が0分として知らせる：v1.19）", () => {
    const shift = makeEvent({ eventId: "s", kind: "shift", startTime: "10:00", endTime: "13:00" });
    const play = makeEvent({ eventId: "p", startTime: "13:00", endTime: null });
    expect(findClashes(play, [shift]).map((c) => [c.kind, c.gapMinutes])).toEqual([["shortGap", 0]]);
  });
});

describe("findClashes（日をまたぐ予定）", () => {
  const nightShift = makeEvent({
    eventId: "n",
    kind: "shift",
    date: "2026-12-09",
    startTime: "22:00",
    endTime: "05:00",
  });

  it("夜勤 22:00〜翌5:00 と翌1:00 の予定はかぶる", () => {
    const play = makeEvent({ eventId: "p", date: "2026-12-10", startTime: "01:00", endTime: "02:00" });
    expect(findClashes(play, [nightShift]).map((c) => c.kind)).toEqual(["certain"]);
    expect(findClashes(nightShift, [play]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("endDate が次の日でも同じように判定する", () => {
    const withEndDate = makeEvent({ ...nightShift, eventId: "n2", endDate: "2026-12-10" });
    const play = makeEvent({ eventId: "p", date: "2026-12-10", startTime: "04:00", endTime: null });
    expect(findClashes(play, [withEndDate]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("夜勤が終わった後（翌5:00 から）の予定はかぶらない", () => {
    const play = makeEvent({ eventId: "p", date: "2026-12-10", startTime: "06:00", endTime: "07:00" });
    expect(findClashes(play, [nightShift])).toEqual([]);
  });
});

describe("findClashes（何日もある予定）", () => {
  const trip = makeEvent({
    eventId: "t",
    title: "旅行",
    date: "2026-12-20",
    endDate: "2026-12-22",
    startTime: null,
    endTime: null,
  });

  it("旅行の期間中の予定は確実なかぶり", () => {
    const shift = makeEvent({
      eventId: "s",
      kind: "shift",
      date: "2026-12-21",
      startTime: "10:00",
      endTime: "15:00",
    });
    expect(findClashes(shift, [trip]).map((c) => c.kind)).toEqual(["certain"]);
    expect(findClashes(trip, [shift]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("旅行の最後の日の日付だけの予定も確実なかぶり", () => {
    const other = makeEvent({ eventId: "o", date: "2026-12-22", startTime: null, endTime: null });
    expect(findClashes(other, [trip]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("旅行の次の日の予定はかぶらない", () => {
    const other = makeEvent({ eventId: "o", date: "2026-12-23", startTime: "00:00", endTime: "01:00" });
    expect(findClashes(other, [trip])).toEqual([]);
  });
  it("時刻つきで何日もある予定は、最初の日の開始から最後の日の終了まで", () => {
    const camp = makeEvent({
      eventId: "c",
      date: "2026-12-20",
      startTime: "10:00",
      endDate: "2026-12-22",
      endTime: "15:00",
    });
    const inMiddle = makeEvent({ eventId: "a", date: "2026-12-21", startTime: "03:00", endTime: "04:00" });
    const afterEnd = makeEvent({ eventId: "b", date: "2026-12-22", startTime: "15:10", endTime: "17:00" });
    expect(findClashes(inMiddle, [camp]).map((c) => c.kind)).toEqual(["certain"]);
    expect(findClashes(afterEnd, [camp]).map((c) => c.kind)).toEqual(["shortGap"]);
  });
});

describe("findClashes（あいまいな時刻）", () => {
  it("夕方の予定と 17:00〜18:00 はかぶるかも", () => {
    const vague = makeEvent({ eventId: "v", startTime: null, endTime: null, vagueTime: "evening" });
    const play = makeEvent({ eventId: "p", startTime: "17:00", endTime: "18:00" });
    expect(findClashes(vague, [play]).map((c) => c.kind)).toEqual(["maybe"]);
    expect(findClashes(play, [vague]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("朝の予定と 15:00〜16:00 はかぶらない", () => {
    const vague = makeEvent({ eventId: "v", startTime: null, endTime: null, vagueTime: "morning" });
    const play = makeEvent({ eventId: "p", startTime: "15:00", endTime: "16:00" });
    expect(findClashes(vague, [play])).toEqual([]);
  });
  it("あいまいな時刻どうしで範囲が重なればかぶるかも（昼と午後）", () => {
    const a = makeEvent({ eventId: "a", startTime: null, endTime: null, vagueTime: "noon" });
    const b = makeEvent({ eventId: "b", startTime: null, endTime: null, vagueTime: "afternoon" });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("あいまいな時刻どうしで範囲が重ならなければかぶらない（朝と夜）", () => {
    const a = makeEvent({ eventId: "a", startTime: null, endTime: null, vagueTime: "morning" });
    const b = makeEvent({ eventId: "b", startTime: null, endTime: null, vagueTime: "night" });
    expect(findClashes(a, [b])).toEqual([]);
  });
  it("終わり未定の予定の開始があいまいな範囲に入ればかぶるかも", () => {
    const vague = makeEvent({ eventId: "v", startTime: null, endTime: null, vagueTime: "evening" });
    const play = makeEvent({ eventId: "p", startTime: "18:30", endTime: null });
    expect(findClashes(play, [vague]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("あいまいな時刻の範囲は設定で変えられる", () => {
    const config = {
      ...defaultConfig,
      vagueRanges: { ...defaultConfig.vagueRanges, evening: { start: 18 * 60, end: 20 * 60 } },
    };
    const vague = makeEvent({ eventId: "v", startTime: null, endTime: null, vagueTime: "evening" });
    const play = makeEvent({ eventId: "p", startTime: "17:00", endTime: "18:00" });
    expect(findClashes(vague, [play], config)).toEqual([]);
  });
});

describe("findClashes（日付だけ・終日）", () => {
  const dateOnly = makeEvent({ eventId: "d", startTime: null, endTime: null });

  it("日付だけの予定は、同じ日に何かあればかぶるかも", () => {
    const play = makeEvent({ eventId: "p", startTime: "20:00", endTime: "21:00" });
    expect(findClashes(dateOnly, [play]).map((c) => c.kind)).toEqual(["maybe"]);
    expect(findClashes(play, [dateOnly]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("日付だけの予定どうしでも同じ日ならかぶるかも", () => {
    const other = makeEvent({ eventId: "o", startTime: null, endTime: null });
    expect(findClashes(dateOnly, [other]).map((c) => c.kind)).toEqual(["maybe"]);
  });
  it("日付だけの予定と違う日の予定はかぶらない", () => {
    const play = makeEvent({ eventId: "p", date: "2026-12-10", startTime: "00:00", endTime: "01:00" });
    expect(findClashes(dateOnly, [play])).toEqual([]);
  });
});

describe("findClashes（間が短い）", () => {
  const shift = makeEvent({ eventId: "s", kind: "shift", startTime: "10:00", endTime: "13:00" });

  it("間が 30分未満なら間が短い（target が後）", () => {
    const play = makeEvent({ eventId: "p", startTime: "13:20", endTime: "15:00" });
    expect(findClashes(play, [shift])).toEqual([
      { kind: "shortGap", with: shift, gapMinutes: 20, order: "otherFirst" },
    ]);
  });
  it("間が 0分（終了と開始が同じ）も間が短い", () => {
    const play = makeEvent({ eventId: "p", startTime: "08:00", endTime: "10:00" });
    expect(findClashes(play, [shift])).toEqual([
      { kind: "shortGap", with: shift, gapMinutes: 0, order: "targetFirst" },
    ]);
  });
  it("間がちょうど 30分なら知らせない", () => {
    const play = makeEvent({ eventId: "p", startTime: "13:30", endTime: "15:00" });
    expect(findClashes(play, [shift])).toEqual([]);
  });
  it("しきい値は設定で変えられる", () => {
    const play = makeEvent({ eventId: "p", startTime: "13:30", endTime: "15:00" });
    const result = findClashes(play, [shift], { ...defaultConfig, shortGapMinutes: 60 });
    expect(result.map((c) => c.gapMinutes)).toEqual([30]);
  });
  // 直した不具合（実機テスト 1-12）：後の予定が終わり未定（「23時15分から銭湯」）でも、前の予定との間は分かるので知らせる
  it("後の予定の終わりが分からなくても、前の予定の終わりが分かれば間が短いを出す", () => {
    const play = makeEvent({ eventId: "p", startTime: "13:10", endTime: null });
    expect(findClashes(play, [shift])).toEqual([
      { kind: "shortGap", with: shift, gapMinutes: 10, order: "otherFirst" },
    ]);
  });
  it("前の予定（すでにある予定）が終わり未定なら、間が短いは出さない", () => {
    const open = makeEvent({ eventId: "o", startTime: "06:00", endTime: null });
    const play = makeEvent({ eventId: "p", startTime: "09:30", endTime: "10:00" });
    expect(findClashes(play, [open])).toEqual([]);
  });
  it("新しい予定が先で、後のすでにある予定が終わり未定でも間が短いを出す", () => {
    const later = makeEvent({ eventId: "l", startTime: "15:10", endTime: null });
    const play = makeEvent({ eventId: "p", startTime: "14:00", endTime: "15:00" });
    expect(findClashes(play, [later])).toEqual([
      { kind: "shortGap", with: later, gapMinutes: 10, order: "targetFirst" },
    ]);
  });
  it("日をまたいでも間を数える（夜勤の終わり 5:00 と 5:15 の予定）", () => {
    const night = makeEvent({ eventId: "n", kind: "shift", startTime: "22:00", endTime: "05:00" });
    const play = makeEvent({ eventId: "p", date: "2026-12-10", startTime: "05:15", endTime: "06:00" });
    expect(findClashes(play, [night])).toEqual([
      { kind: "shortGap", with: night, gapMinutes: 15, order: "otherFirst" },
    ]);
  });
});

describe("findClashes（同じ予定）", () => {
  it("同じ日・同じ開始・同じ種類で、題名が同じなら同じ予定", () => {
    const a = makeEvent({ eventId: "a", title: "ごはん", startTime: "18:00", endTime: "20:00" });
    const b = makeEvent({ eventId: "b", title: "ごはん", startTime: "18:00", endTime: null });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["same"]);
  });
  it("題名の片方がもう片方を含んでいれば同じ予定", () => {
    const a = makeEvent({ eventId: "a", title: "ごはん", startTime: "18:00", endTime: null });
    const b = makeEvent({ eventId: "b", title: "田中とごはん", startTime: "18:00", endTime: null });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["same"]);
  });
  it("場所が同じなら題名が違っても同じ予定", () => {
    const a = makeEvent({ eventId: "a", title: "集まり", startTime: "18:00", endTime: null, place: "渋谷" });
    const b = makeEvent({ eventId: "b", title: "飲み会", startTime: "18:00", endTime: null, place: "渋谷" });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["same"]);
  });
  it("種類が違えば題名が同じでも同じ予定ではない（確実なかぶり）", () => {
    const a = makeEvent({ eventId: "a", kind: "play", title: "カフェ", startTime: "10:00", endTime: null });
    const b = makeEvent({
      eventId: "b",
      kind: "shift",
      title: "カフェ",
      startTime: "10:00",
      endTime: "15:00",
    });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("同じ日・同じ開始・同じ終了のシフトどうしは同じ予定", () => {
    const a = makeEvent({
      eventId: "a",
      kind: "shift",
      title: "コンビニ",
      startTime: "10:00",
      endTime: "15:00",
    });
    const b = makeEvent({
      eventId: "b",
      kind: "shift",
      title: "シフト",
      startTime: "10:00",
      endTime: "15:00",
    });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["same"]);
  });
  it("開始時刻がない予定どうしは同じ予定にしない", () => {
    const a = makeEvent({ eventId: "a", title: "ごはん", startTime: null, endTime: null });
    const b = makeEvent({ eventId: "b", title: "ごはん", startTime: null, endTime: null });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["maybe"]);
  });
});

describe("findClashes（仮の予定）", () => {
  it("仮の予定どうしは知らせない", () => {
    const a = makeEvent({ eventId: "a", status: "tentative", startTime: "11:00", endTime: "12:00" });
    const b = makeEvent({ eventId: "b", status: "tentative", startTime: "11:00", endTime: "12:00" });
    expect(findClashes(a, [b])).toEqual([]);
  });
  it("仮の予定は、確定の予定とは比べる", () => {
    const a = makeEvent({ eventId: "a", status: "tentative", startTime: "11:00", endTime: "12:00" });
    const b = makeEvent({
      eventId: "b",
      title: "シフト",
      kind: "shift",
      startTime: "10:00",
      endTime: "13:00",
    });
    expect(findClashes(a, [b]).map((c) => c.kind)).toEqual(["certain"]);
  });
  it("確定の予定は、仮の予定とは比べない", () => {
    const a = makeEvent({ eventId: "a", startTime: "11:00", endTime: "12:00" });
    const b = makeEvent({ eventId: "b", status: "tentative", startTime: "10:00", endTime: "13:00" });
    expect(findClashes(a, [b])).toEqual([]);
  });
});

describe("findClashes（いくつもの予定）", () => {
  it("相手ごとに1つずつ、優先度の高いかぶりを返す", () => {
    const target = makeEvent({ eventId: "t", startTime: "12:00", endTime: "14:00" });
    const overlap = makeEvent({ eventId: "o", title: "別", startTime: "13:00", endTime: "15:00" });
    const near = makeEvent({ eventId: "n", title: "別", startTime: "14:10", endTime: "15:00" });
    const far = makeEvent({ eventId: "f", title: "別", startTime: "20:00", endTime: "21:00" });
    const result = findClashes(target, [overlap, near, far]);
    expect(result.map((c) => [c.with.eventId, c.kind])).toEqual([
      ["o", "certain"],
      ["n", "shortGap"],
    ]);
  });
});
