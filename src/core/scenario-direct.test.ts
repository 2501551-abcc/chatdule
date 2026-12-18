// 1対1のトーク・かぶり・LIFF の画面（④）・カレンダーのシナリオテスト（2026/12/16 テストの日 3 の分）。
// 本物の LINE・AI・DB は使わず、見本（fake-ai・memory・console-messenger）を差し込む。
// 「// 直した不具合（#番号）」と書いたテストは、fake で見つけて直した不具合の確認（GitHub の Issue の番号）。
import { describe, expect, it, vi } from "vitest";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { toLineMessage } from "../adapters/line-messenger.js";
import { scheduleEvent, type AiReadResult, type ScheduleEvent } from "../shared/index.js";
import { handleApi } from "./app-api.js";
import { buildIcs } from "./calendar.js";
import { findClashes } from "./clash.js";
import { defaultConfig } from "./config.js";
import { handleDirectMessage } from "./direct.js";
import { handleUnsend } from "./group.js";
import { messages } from "./messages.js";
import type { OutgoingMessage } from "./ports.js";
import { handlePostback } from "./postback.js";
import { fixWeekdays } from "./read.js";
import { saveAndCheck } from "./schedule.js";
import { makeEvent } from "./test-helpers.js";

// ---------------------------------------------------------------- 共通の道具

const text = (t: string, userId = "U1") => ({
  userId,
  replyToken: "r",
  messageId: `m-${t}`,
  type: "text" as const,
  text: t,
});

const ev = (o: Partial<ScheduleEvent>) => makeEvent({ userId: "U1", date: "2026-11-21", ...o });
const kinds = (target: ScheduleEvent, existing: ScheduleEvent[], config = defaultConfig) =>
  findClashes(target, existing, config).map((c) => c.kind);

/** 1件だけ読んだ AI の結果 */
const one = (e: Partial<AiReadResult["events"][number]>) => readResult("planDecided", [e]);

const wp = (workplaceId: string, name: string, userId = "U1") => ({
  workplaceId,
  userId,
  name,
  nameOnShiftTable: "山田",
  groupId: null,
});

/** LINE が断る形になっていないか（文 5000 字・ボタン 13 個・ラベル 20 字・data 300 字・altText 400 字） */
function lineProblems(m: OutgoingMessage): string[] {
  const p: string[] = [];
  const line = toLineMessage(m);
  if (line.type === "text" && m.text.length > 5000) p.push(`文が ${m.text.length} 字`);
  if (m.text.length === 0) p.push("文が空");
  const qr = (line.quickReply as { items: { action: Record<string, string> }[] } | undefined)?.items ?? [];
  if (qr.length > 13) p.push(`ボタンが ${qr.length} 個`);
  for (const q of qr) {
    if ((q.action.label ?? "").length > 20) p.push(`ラベル「${q.action.label}」が20字より長い`);
    if ((q.action.data ?? "").length > 300) p.push("data が300字より長い");
  }
  if (line.type === "flex" && String(line.altText).length > 400) p.push("altText が400字より長い");
  // カードの中の text は空にできない
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === "object") {
      const o = n as Record<string, unknown>;
      if (o.type === "text" && (typeof o.text !== "string" || o.text.length === 0)) p.push("カードに空の文");
      if (o.type === "button") {
        const a = o.action as Record<string, string>;
        if ((a.label ?? "").length > 20) p.push(`カードのボタン「${a.label}」が20字より長い`);
      }
      Object.values(o).forEach(walk);
    }
  };
  walk(m.flex);
  return p;
}

// ---------------------------------------------------------------- 曜日の直し（read.ts）

describe("曜日の直し（read.ts・SPEC_CHANGES #21）", () => {
  const r = (date: string | null, endDate: string | null = null) =>
    one({ title: "バイト", kind: "shift", date, startTime: "18:00", endDate });
  const fix = (date: string, t: string, today: string) => fixWeekdays(r(date), t, today).events[0]?.date;

  it("「土曜日18からバイト」（12/11(金)）で AI が 12/15(火) なら 12/12(土) に直す", () => {
    expect(fix("2026-12-15", "土曜日18からバイト", "2026-12-11")).toBe("2026-12-12");
  });
  it("「来週の水曜18時」（11/18(水)）は 11/25(水)", () => {
    expect(fix("2026-11-18", "来週の水曜18時から", "2026-11-18")).toBe("2026-11-25");
  });
  it("「再来週の月曜」（11/18(水)）は 11/30(月)", () => {
    expect(fix("2026-11-23", "再来週の月曜18時", "2026-11-18")).toBe("2026-11-30");
  });
  it("「12/26(土)」のように数字の日付があれば、AI の日付をそのまま使う", () => {
    expect(fix("2026-12-26", "12/26(土)18時から", "2026-12-16")).toBe("2026-12-26");
  });
  it("「毎週土曜」は直さない", () => {
    expect(fix("2026-12-26", "毎週土曜18時からバイト", "2026-12-16")).toBe("2026-12-26");
  });
  it("「今週の土曜」（12/16(水)）は 12/19(土)", () => {
    expect(fix("2026-12-26", "今週の土曜18時から", "2026-12-16")).toBe("2026-12-19");
  });
  it("「土日」（曜の字がない）は直さない", () => {
    expect(fix("2026-12-20", "土日18時からバイト", "2026-12-16")).toBe("2026-12-20");
  });
  it("曜日が2つ（「土曜か日曜」）なら直さない", () => {
    expect(fix("2026-12-20", "土曜か日曜の18時", "2026-12-16")).toBe("2026-12-20");
  });
  it("全角のかっこ「（土）」も曜日として読む", () => {
    expect(fix("2026-12-22", "（土）18時からバイト", "2026-12-16")).toBe("2026-12-19");
  });
  it("年をまたぐ（12/28(月)）：「土曜」は 1/2、「来週の土曜」は 1/9", () => {
    expect(fix("2027-01-05", "土曜18時", "2026-12-28")).toBe("2027-01-02");
    expect(fix("2027-01-02", "来週の土曜18時", "2026-12-28")).toBe("2027-01-09");
  });
  it("何日も続く予定は最後の日も同じだけずらす", () => {
    const res = fixWeekdays(r("2026-12-15", "2026-12-17"), "土曜から旅行", "2026-12-11");
    expect([res.events[0]?.date, res.events[0]?.endDate]).toEqual(["2026-12-12", "2026-12-14"]);
  });
  // #31-7 で決めた：今日が土曜のとき「土曜18時」は今日。もう18時を過ぎていたら来週の土曜
  it("今日が土曜で「土曜18時」なら今日にする（AI が来週の土曜と読んでも直す）", () => {
    expect(fix("2026-12-26", "土曜18時からバイト", "2026-12-19")).toBe("2026-12-19");
    expect(fixWeekdays(r("2026-12-26"), "土曜18時からバイト", "2026-12-19", "17:59").events[0]?.date).toBe(
      "2026-12-19",
    );
  });
  it("今日が土曜で、もう18時を過ぎてから「土曜18時」と言ったら来週の土曜にする", () => {
    expect(fixWeekdays(r("2026-12-19"), "土曜18時からバイト", "2026-12-19", "20:00").events[0]?.date).toBe(
      "2026-12-26",
    );
  });

  // 直した不具合（#24）： 全角数字の日付「１月９日（土）」を数字の日付と見なさず、次の土曜（12/19）に書き換えてしまう
  it("全角数字の日付「１月９日（土）」は、AI の日付（1/9）のまま", () => {
    expect(fix("2027-01-09", "１月９日（土）18時からバイト", "2026-12-16")).toBe("2027-01-09");
  });
  // 直した不具合（#24）： 「明日」は除外しているのに、ひらがなの「あした」「あす」を除外していない
  it("「あした」と別の曜日が書かれていても、AI の日付（あした）を曜日で書き換えない", () => {
    expect(fix("2026-12-12", "金曜に話してたカラオケ、あした18時からね", "2026-12-11")).toBe("2026-12-12");
  });
  // 直した不具合（#24）： 「1日中」を数字の日付（〇日）と見なすので、曜日のずれを直さない
  it("「土曜は1日中バイト」でも AI の曜日のずれを直す", () => {
    expect(fix("2026-12-15", "土曜は1日中バイト", "2026-12-11")).toBe("2026-12-12");
  });

  it("1対1のトークでも直した日付で確認（M-03）を出す", async () => {
    const t = createTestDeps({
      now: { date: "2026-12-11", time: "09:00" },
      reads: { 土曜日18からバイト: r("2026-12-15") },
    });
    await handleDirectMessage(text("土曜日18からバイト"), t.deps);
    expect(t.messenger.last()?.text).toContain("12/12(土) 18:00");
  });
});

// ---------------------------------------------------------------- かぶりの判定（clash.ts）

describe("かぶりの判定（3章）", () => {
  const shift = ev({
    eventId: "s",
    kind: "shift",
    title: "カフェのシフト",
    startTime: "18:00",
    endTime: "22:00",
  });

  it("1分でも重なれば確実（certain）", () => {
    expect(kinds(ev({ eventId: "p", startTime: "21:59", endTime: "23:00" }), [shift])).toEqual(["certain"]);
  });
  it("終了＝次の開始なら重ならない（間が短い 0分 だけ）", () => {
    expect(kinds(ev({ eventId: "p", startTime: "22:00", endTime: "23:00" }), [shift])).toEqual(["shortGap"]);
  });
  // #31-8 で決めた：間が0分でもお知らせは出す。「0分しかありません」とは言わない
  it("間が0分のお知らせは「終わってすぐ」と言う", () => {
    const next = ev({ eventId: "p", title: "カラオケ", startTime: "22:00", endTime: "23:00" });
    const m = messages.m22ShortGap(shift, next, 0, false);
    expect(m.text).toBe(`${shift.title}が終わってすぐカラオケです。`);
    expect(JSON.stringify(m.flex)).toContain("間がありません");
    expect(messages.m22ShortGap(shift, next, 15, false).text).toContain("15分しかありません");
  });
  it("間が29分なら間が短い、30分ならなし", () => {
    expect(kinds(ev({ eventId: "p", startTime: "22:29", endTime: "23:00" }), [shift])).toEqual(["shortGap"]);
    expect(kinds(ev({ eventId: "p", startTime: "22:30", endTime: "23:00" }), [shift])).toEqual([]);
  });
  it("開始が同じで名前が違えば確実、名前が似ていれば同じ予定（same）", () => {
    expect(kinds(ev({ eventId: "p", title: "映画", startTime: "18:00", endTime: "20:00" }), [shift])).toEqual(
      ["certain"],
    );
    const a = ev({ eventId: "a", title: "博多でご飯", startTime: "15:00" });
    const b = ev({ eventId: "b", title: "ご飯", startTime: "15:00", endTime: "17:00" });
    expect(kinds(a, [b])).toEqual(["same"]);
  });
  it("終わり未定の開始が相手の時間内なら確実", () => {
    expect(kinds(ev({ eventId: "p", startTime: "19:00" }), [shift])).toEqual(["certain"]);
  });
  it("終わり未定の後、3時間未満に始まれば「かぶるかも」、3時間ちょうどならなし", () => {
    const open = ev({ eventId: "o", kind: "shift", title: "バイト", startTime: "21:00" });
    expect(kinds(ev({ eventId: "p", startTime: "22:00", endTime: "23:00" }), [open])).toEqual(["maybe"]);
    expect(kinds(ev({ eventId: "p", startTime: "23:59", endTime: "23:59" }), [open])).toEqual(["maybe"]);
    const next = ev({ eventId: "p", date: "2026-11-22", startTime: "00:00", endTime: "01:00" });
    expect(kinds(next, [open])).toEqual([]);
  });
  it("終わり未定の3時間は config.openEndMaybeMinutes で変えられる", () => {
    const open = ev({ eventId: "o", startTime: "21:00" });
    const cfg = { ...defaultConfig, openEndMaybeMinutes: 60 };
    expect(kinds(ev({ eventId: "p", startTime: "22:00", endTime: "23:00" }), [open], cfg)).toEqual([]);
  });
  it("前の日の22時から終わり未定の予定と、次の日 0:30 の予定は「かぶるかも」", () => {
    const open = ev({ eventId: "o", startTime: "22:00" });
    expect(
      kinds(ev({ eventId: "p", date: "2026-11-22", startTime: "00:30", endTime: "02:00" }), [open]),
    ).toEqual(["maybe"]);
  });
  it("日付だけの予定は、その日の予定と「かぶるかも」（確実にしない）", () => {
    expect(kinds(ev({ eventId: "p", startTime: null, title: "家の用事" }), [shift])).toEqual(["maybe"]);
  });
  it("あいまいな時刻（夕方 16〜19時）は範囲に入れば「かぶるかも」、入らなければなし", () => {
    expect(kinds(ev({ eventId: "p", startTime: null, vagueTime: "evening" }), [shift])).toEqual(["maybe"]);
    const morning = ev({ eventId: "p", startTime: null, vagueTime: "morning" });
    expect(kinds(morning, [shift])).toEqual([]);
  });
  it("あいまいどうし（夜と夕方）は重なっても確実にしない", () => {
    const a = ev({ eventId: "a", startTime: null, vagueTime: "night" });
    const b = ev({ eventId: "b", startTime: null, vagueTime: "evening" });
    expect(kinds(a, [b])).toEqual(["maybe"]);
  });
  it("何日もある予定（旅行 11/20〜11/22）の期間に入れば確実、外ならなし", () => {
    const trip = ev({
      eventId: "t",
      title: "旅行",
      date: "2026-11-20",
      endDate: "2026-11-22",
      startTime: null,
    });
    expect(kinds(shift, [trip])).toEqual(["certain"]);
    expect(
      kinds(ev({ eventId: "p", date: "2026-11-23", startTime: "00:00", endTime: "01:00" }), [trip]),
    ).toEqual([]);
  });
  it("日をまたぐ夜勤（22:00〜5:00）は次の日の朝の予定とかぶる", () => {
    const night = ev({ eventId: "n", kind: "shift", title: "夜勤", startTime: "22:00", endTime: "05:00" });
    const morning = ev({ eventId: "p", date: "2026-11-22", startTime: "04:00", endTime: "06:00" });
    expect(kinds(morning, [night])).toEqual(["certain"]);
    expect(kinds(ev({ ...morning, startTime: "05:00" }), [night])).toEqual(["shortGap"]);
  });
  it("相手が仮の予定なら比べない", () => {
    expect(
      kinds(ev({ eventId: "p", startTime: "19:00", endTime: "20:00" }), [{ ...shift, status: "tentative" }]),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------- どのお知らせを送るか（saveAndCheck）

describe("かぶりのお知らせ（M-04・M-06・M-14・M-22・M-24）", () => {
  const shift = ev({
    eventId: "s",
    kind: "shift",
    title: "カフェのシフト",
    startTime: "18:00",
    endTime: "22:00",
  });

  it("確実なかぶりは M-06（赤のカード・調整案・［文面を見る］）", async () => {
    const t = createTestDeps({
      events: [shift],
      reads: {
        土曜19時からカラオケ: one({
          title: "カラオケ",
          date: "2026-11-21",
          startTime: "19:00",
          endTime: "21:00",
        }),
      },
    });
    await handleDirectMessage(text("土曜19時からカラオケ"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    const m = t.messenger.last();
    expect(m?.text).toBe(
      "11/21(土) 19:00のカラオケと、カフェのシフト（18:00〜22:00）がかぶってます。\n\n調整案：22:00からにずらせないか聞く",
    );
    expect(m?.buttonsInCard).toBe(true);
    expect(JSON.stringify(m?.flex)).toContain("予定がかぶってます");
    expect(m?.quickReply?.[0]?.label).toBe("文面を見る");
  });

  it("F-14：シフトを後から入れても、動かす方は遊び（シフトは動かさない）", async () => {
    const play = ev({ eventId: "p", title: "カラオケ", startTime: "19:00", endTime: "21:00" });
    const t = createTestDeps({ events: [play] });
    const spy = vi.spyOn(t.deps.ai, "suggestAdjustment");
    await saveAndCheck(t.deps, { ...shift, eventId: "new" });
    expect(spy.mock.calls[0]?.[0].movable.title).toBe("カラオケ");
    expect(spy.mock.calls[0]?.[0].fixed.title).toBe("カフェのシフト");
  });

  it("2つの予定と確実にかぶれば M-06 は1通にまとめる", async () => {
    const a = ev({ eventId: "a", title: "映画", startTime: "19:00", endTime: "21:00" });
    const t = createTestDeps({ events: [shift, a] });
    const after = await saveAndCheck(
      t.deps,
      ev({ eventId: "n", title: "ご飯", startTime: "20:00", endTime: "21:30" }),
    );
    expect(after.messages).toHaveLength(1);
    expect(after.messages[0]?.text).toContain(
      "カフェのシフト（18:00〜22:00）、映画（19:00〜21:00）がかぶってます",
    );
  });

  it("かぶるかもは M-04 の後に M-22（終わり未定の説明つき）", async () => {
    const open = ev({ eventId: "o", kind: "shift", title: "バイト", startTime: "21:00" });
    const t = createTestDeps({
      events: [open],
      reads: {
        土曜22時に天神: one({
          title: "待ち合わせ",
          date: "2026-11-21",
          startTime: "22:00",
          endTime: "23:00",
        }),
      },
    });
    await handleDirectMessage(text("土曜22時に天神"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    const sent = t.messenger.sent.slice(-2).map((s) => s.message);
    expect(sent[0]?.text).toBe("11/21(土) 22:00〜23:00 待ち合わせを登録しました。");
    expect(sent[1]?.text).toContain("かぶるかもしれません");
    expect(JSON.stringify(sent[1]?.flex)).toContain(
      "「バイト」（21:00〜）の終わりが未定のため、22:00より前に終わるか分かりません",
    );
  });

  it("間が短いは M-22「〇分しかありません」", async () => {
    const t = createTestDeps({ events: [shift] });
    const after = await saveAndCheck(
      t.deps,
      ev({ eventId: "n", title: "飲み", startTime: "22:15", endTime: "23:30" }),
    );
    expect(after.plain).toBe(true);
    expect(after.messages[0]?.text).toBe("カフェのシフトが終わってから飲みまで15分しかありません。");
  });

  // 直した不具合（#21）： 3章「1つの予定が複数の予定とかぶる場合は、1通にまとめて知らせる」。M-22 は相手ごとに1通ずつ出る
  it("日付だけの予定が3件の予定とかぶるかもなら、M-22 は1通にまとめる", async () => {
    const others = ["a", "b", "c"].map((id, i) =>
      ev({ eventId: id, title: `予定${id}`, startTime: `${10 + i * 3}:00`, endTime: `${11 + i * 3}:00` }),
    );
    const t = createTestDeps({ events: others });
    const after = await saveAndCheck(t.deps, ev({ eventId: "n", title: "家の用事", startTime: null }));
    expect(after.messages).toHaveLength(1);
  });

  // 直した不具合（#21）： 送るのは5通まで（replyOrPush の slice(0, 5)）なので、M-04 の後の M-22 が5件目から消える
  it("6件の予定とかぶるかもでも、すべての相手が知らされる", async () => {
    const others = ["a", "b", "c", "d", "e", "f"].map((id, i) =>
      ev({
        eventId: id,
        title: `予定${id}`,
        startTime: `${String(8 + i * 2).padStart(2, "0")}:00`,
        endTime: `${String(9 + i * 2).padStart(2, "0")}:00`,
      }),
    );
    const t = createTestDeps({
      events: others,
      reads: { 土曜は家の用事: one({ title: "家の用事", date: "2026-11-21" }) },
    });
    await handleDirectMessage(text("土曜は家の用事"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    const all = t.messenger.sent.map((s) => s.message.text).join("\n");
    for (const id of ["a", "b", "c", "d", "e", "f"]) expect(all).toContain(`予定${id}`);
  });

  it("仮の予定が確実にかぶれば M-14（参加する・参加しない）、かぶるかもなら何も送らない", async () => {
    const t = createTestDeps({ events: [shift] });
    const tent = ev({
      eventId: "t",
      title: "カラオケ",
      status: "tentative",
      startTime: "19:00",
      endTime: "21:00",
    });
    const after = await saveAndCheck(t.deps, tent, { groupName: "サークル" });
    expect(after.messages[0]?.text).toBe(
      "サークルで11/21(土) 19:00のカラオケが話されています。参加する場合、カフェのシフト（18:00〜22:00）とかぶります。",
    );
    expect(after.messages[0]?.quickReply?.map((q) => q.label)).toEqual(["参加する", "参加しない"]);
    const maybe = await saveAndCheck(
      t.deps,
      { ...tent, eventId: "t2", startTime: null, endTime: null },
      { groupName: "サークル" },
    );
    expect(maybe.messages).toEqual([]);
  });

  // #31-6 で決めた：M-14 の［参加しない］は M-33（予定を消したことを知らせる）
  it("M-14 の［参加しない］は M-33 を返す", async () => {
    const t = createTestDeps({ events: [shift] });
    const tent = ev({
      eventId: "t",
      title: "カラオケ",
      status: "tentative",
      startTime: "19:00",
      endTime: "21:00",
    });
    await saveAndCheck(t.deps, tent, { groupName: "サークル" });
    const after = await saveAndCheck(t.deps, { ...tent, eventId: "t3" }, { groupName: "サークル" });
    const data = (after.messages[0]?.quickReply?.[1] as { data: string }).data;
    await handlePostback({ userId: "U1", data, replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe(
      "［参加しない］を押したので、11/21(土) 19:00〜21:00 カラオケを予定から外しました。",
    );
  });

  it("同じ予定（遊び）は M-24。［同じ］で新しい方を消して M-33", async () => {
    const a = ev({ eventId: "a", title: "ご飯", startTime: "15:00" });
    const t = createTestDeps({
      events: [a],
      reads: { 土曜15時から博多でご飯: one({ title: "博多でご飯", date: "2026-11-21", startTime: "15:00" }) },
    });
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 15:00の博多でご飯とご飯は同じ予定ですか？");
    await handlePostback({ userId: "U1", data: t.button("同じ"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(1);
    expect(t.messenger.last()?.text).toBe(
      "同じ予定なので1つにまとめたので、11/21(土) 15:00 博多でご飯を予定から外しました。",
    );
  });
});

// ---------------------------------------------------------------- 1対1：シフトとバイト先（M-03・M-03c・M-04b）

describe("1対1でシフトを送る（F-04・M-03c・M-04b）", () => {
  const read = one({
    title: "バイト",
    kind: "shift",
    date: "2026-11-21",
    startTime: "18:00",
    endTime: "22:00",
  });

  it("バイト先がないと M-03 に「［設定］でバイト先を登録すると…」を添える", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時バイト: read } });
    await handleDirectMessage(text("土曜18時から22時バイト"), t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 18:00で合ってる？");
    expect(JSON.stringify(t.messenger.last()?.flex)).toContain(
      "［設定］でバイト先を登録すると、店の名前で登録できます",
    );
  });

  it("バイト先が1つなら、そのバイト先のシフトにする", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時バイト: read } });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await handleDirectMessage(text("土曜18時から22時バイト"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 18:00〜22:00 カフェのシフトを登録しました。");
    expect(t.events.all()[0]?.workplaceId).toBe("w1");
  });

  it("バイト先が2つで名前がなければ M-03c。［塾で登録］で登録、［バイト先なしで登録］、［登録しない］で M-05", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時バイト: read } });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await t.users.saveWorkplace(wp("w2", "塾"));
    await handleDirectMessage(text("土曜18時から22時バイト"), t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 18:00〜22:00のシフトは、どのバイト先ですか？");
    expect(t.messenger.last()?.quickReply?.map((q) => q.label)).toEqual([
      "カフェで登録",
      "塾で登録",
      "バイト先なしで登録",
      "登録しない",
    ]);
    await handlePostback({ userId: "U1", data: t.button("塾で登録"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 18:00〜22:00 塾のシフトを登録しました。");

    const t2 = createTestDeps({ reads: { 土曜18時から22時バイト: read } });
    await t2.users.saveWorkplace(wp("w1", "カフェ"));
    await t2.users.saveWorkplace(wp("w2", "塾"));
    await handleDirectMessage(text("土曜18時から22時バイト"), t2.deps);
    await handlePostback({ userId: "U1", data: t2.button("バイト先なしで登録"), replyToken: "r" }, t2.deps);
    expect(t2.events.all()[0]).toMatchObject({ title: "バイト", workplaceId: null });

    await handleDirectMessage({ ...text("土曜18時から22時バイト"), messageId: "m2" }, t2.deps);
    await handlePostback({ userId: "U1", data: t2.button("登録しない"), replyToken: "r" }, t2.deps);
    expect(t2.messenger.last()?.text).toBe("登録しませんでした。");
  });

  it("発言にバイト先の名前があれば、聞かずにそのバイト先にする", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時塾: read } });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await t.users.saveWorkplace(wp("w2", "塾"));
    await handleDirectMessage(text("土曜18時から22時塾"), t.deps);
    expect(JSON.stringify(t.messenger.last()?.flex)).toContain("塾のシフト");
  });

  // 直した不具合（#28）： バイト先の名前が別の名前を含む（「カフェ」と「カフェ天神」）と、先に登録した短い方を選ぶ
  it("「カフェ天神でバイト」なら、カフェではなくカフェ天神のシフト", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時カフェ天神でバイト: read } });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await t.users.saveWorkplace(wp("w2", "カフェ天神"));
    await handleDirectMessage(text("土曜18時から22時カフェ天神でバイト"), t.deps);
    expect(JSON.stringify(t.messenger.last()?.flex)).toContain("カフェ天神のシフト");
  });

  it("まったく同じシフトがもうあれば、登録せずに M-04b", async () => {
    const t = createTestDeps({
      reads: { 土曜18時から22時バイト: read },
      events: [
        ev({
          eventId: "s",
          kind: "shift",
          title: "カフェのシフト",
          startTime: "18:00",
          endTime: "22:00",
          workplaceId: "w1",
        }),
      ],
    });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await handleDirectMessage(text("土曜18時から22時バイト"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe(
      "11/21(土) 18:00〜22:00 カフェのシフトは、もう登録されています。同じ予定なので、新しくは登録しませんでした。",
    );
    expect(t.events.all()).toHaveLength(1);
  });

  it("［いいえ］なら M-20", async () => {
    const t = createTestDeps({ reads: { 土曜18時から22時バイト: read } });
    await handleDirectMessage(text("土曜18時から22時バイト"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("いいえ"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("登録しませんでした。日付がずれていた場合は");
  });

  // 直した不具合（#23）： AI の題名が空（aiReadResult の title は z.string() で空を許す）だと、M-03 のカードに空の文が入り、
  // 確認待ちは scheduleEvent（title は1字以上）に合わないので readPending が null を返し、［はい］を押しても何も起きない
  it("AI が題名を空で返しても、［はい］を押せば登録して返事をする", async () => {
    const t = createTestDeps({
      reads: { 土曜18時から: one({ title: "", date: "2026-11-21", startTime: "18:00" }) },
    });
    await handleDirectMessage(text("土曜18時から"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(1);
    for (const e of t.events.all()) expect(scheduleEvent.safeParse(e).success).toBe(true);
  });
});

describe("1対1：シフト表の画像（F-04・M-16・M-18）", () => {
  const image = (messageId = "img1") => ({
    userId: "U1",
    replyToken: "r",
    messageId,
    type: "image" as const,
  });

  it("バイト先がないと M-01 で設定をお願いする", async () => {
    const t = createTestDeps();
    await handleDirectMessage(image(), t.deps);
    expect(t.messenger.last()?.text).toContain("最初に、シフト表での自分の名前を設定してください");
  });

  it("バイト先が1つなら 2件を読んで M-16、［登録する］で M-04 をまとめて。2回目は「もう登録されていた」", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await handleDirectMessage(image(), t.deps);
    expect(t.messenger.last()?.text).toBe(
      "シフト表から2件のシフトを読み取りました。\n11/24(火) 17:00〜21:00\n11/27(金) 10:00〜15:00",
    );
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe(
      "11/24(火) 17:00〜21:00 カフェのシフトを登録しました。\n11/27(金) 10:00〜15:00 カフェのシフトを登録しました。",
    );
    await handleDirectMessage(image("img2"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("次の2件は、もう登録されていたのでそのままにしました。");
    expect(t.events.all()).toHaveLength(2);
  });

  it("バイト先が2つなら M-18 で選んでから読む", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await t.users.saveWorkplace(wp("w2", "塾"));
    await handleDirectMessage(image(), t.deps);
    expect(t.messenger.last()?.text).toBe("どのバイト先のシフト表ですか？");
    await handlePostback({ userId: "U1", data: t.button("塾"), replyToken: "r" }, t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.events.all().every((e) => e.title === "塾のシフト")).toBe(true);
  });

  it("［やめる］なら登録しない（M-05）", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await handleDirectMessage(image(), t.deps);
    await handlePostback({ userId: "U1", data: t.button("やめる"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe("登録しませんでした。");
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#22）： 夜勤の同じシフトでも、トークで入れたもの（endDate なし）とシフト表（endDate が次の日）で形が違い、
  // 同じシフトと見なされずに「かぶってます」（M-06）が出る。昼のシフトなら黙って1つにまとまる
  it("トークで入れた夜勤 22:00〜5:00 と、シフト表の同じ夜勤は1つにまとめる", async () => {
    const t = createTestDeps({
      events: [
        ev({
          eventId: "s",
          kind: "shift",
          title: "バイト",
          date: "2026-11-24",
          startTime: "22:00",
          endTime: "05:00",
        }),
      ],
    });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    t.deps.ai = {
      ...t.deps.ai,
      readShiftTable: async () => ({
        shifts: [{ date: "2026-11-24", startTime: "22:00", endTime: "05:00" }],
      }),
    };
    await handleDirectMessage(image(), t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.messenger.sent.map((s) => s.message.text).join("\n")).not.toContain("かぶってます");
    expect(t.events.all()).toHaveLength(1);
  });

  it("（比べるため）昼のシフトなら、題名が違っても同じシフトとして1つにまとめる", async () => {
    const t = createTestDeps({
      events: [
        ev({
          eventId: "s",
          kind: "shift",
          title: "バイト",
          date: "2026-11-24",
          startTime: "17:00",
          endTime: "21:00",
        }),
      ],
    });
    await t.users.saveWorkplace(wp("w1", "カフェ"));
    await handleDirectMessage(image(), t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(2); // 11/24 は1つにまとまり、11/27 が増える
  });
});

// ---------------------------------------------------------------- 1対1：決まった言葉・質問

describe("1対1：使い方・予定・空き時間・予定の質問", () => {
  it("「使い方」は M-02（6枚のカード）", async () => {
    const t = createTestDeps();
    await handleDirectMessage(text("使い方"), t.deps);
    const flex = t.messenger.last()?.flex as { type: string; contents: unknown[] };
    expect(flex.type).toBe("carousel");
    expect(flex.contents).toHaveLength(6);
    expect(lineProblems(t.messenger.last() ?? { text: "" })).toEqual([]);
  });

  it("「予定」は M-13", async () => {
    const t = createTestDeps();
    await handleDirectMessage(text("予定"), t.deps);
    expect(t.messenger.last()?.text).toContain("登録されている予定は、こちらから確認・修正できます。");
  });

  it("空き時間の質問は M-08（終わり未定の予定と仮の予定の件数を添える）", async () => {
    const events = [
      ev({
        eventId: "a",
        kind: "shift",
        title: "シフト",
        date: "2026-11-19",
        startTime: "10:00",
        endTime: "13:00",
      }),
      ev({ eventId: "b", title: "飲み", date: "2026-11-19", startTime: "20:00" }),
      ev({
        eventId: "c",
        title: "仮",
        date: "2026-11-19",
        status: "tentative",
        startTime: "15:00",
        endTime: "16:00",
      }),
    ];
    const t = createTestDeps({
      events,
      reads: {
        明日空いてる時間は: readResult("freeTimeQuestion", [], {
          freeTimeRange: { from: "2026-11-19", to: "2026-11-19", label: "明日" },
        }),
      },
    });
    await handleDirectMessage(text("明日空いてる時間は"), t.deps);
    expect(t.messenger.last()?.text).toBe(
      "【明日の空き時間】11/19(木) 08:00〜10:00、11/19(木) 13:00〜20:00\n（11/19(木)は20:00から終わり未定の予定あり。仮の予定1件あり）",
    );
  });

  it("空きがなければ M-09", async () => {
    const t = createTestDeps({
      events: [ev({ eventId: "a", title: "旅行", date: "2026-11-19", startTime: null })],
      reads: {
        明日空いてる時間は: readResult("freeTimeQuestion", [], {
          freeTimeRange: { from: "2026-11-19", to: "2026-11-19", label: "明日" },
        }),
      },
    });
    await handleDirectMessage(text("明日空いてる時間は"), t.deps);
    expect(t.messenger.last()?.text).toBe("明日に空いている時間はありません。");
  });

  it("「明日の予定」は M-27（AI を使わない）", async () => {
    const t = createTestDeps({
      events: [ev({ eventId: "a", title: "ご飯", date: "2026-11-19", startTime: "18:00", endTime: "20:00" })],
    });
    const spy = vi.spyOn(t.deps.ai, "readMessage");
    await handleDirectMessage(text("明日の予定は？"), t.deps);
    expect(t.messenger.last()?.text).toBe("【明日の予定】\n11/19(木) 18:00〜20:00 ご飯");
    expect(spy).not.toHaveBeenCalled();
  });

  it("「今週のシフト」はシフトだけ答える。なければ「今週のシフトはありません。」", async () => {
    const t = createTestDeps({
      events: [ev({ eventId: "a", title: "ご飯", date: "2026-11-19", startTime: "18:00" })],
    });
    await handleDirectMessage(text("今週のシフト"), t.deps);
    expect(t.messenger.last()?.text).toBe("今週のシフトはありません。");
  });

  // 直した不具合（#25）： M-27 の文に長さの上限がなく、予定が多い月は LINE の上限（5000字）を超えて送れない
  it("「今月の予定」で予定が多くても、LINE の上限を超えない", async () => {
    const events = Array.from({ length: 60 }, (_, i) =>
      ev({
        eventId: `e${i}`,
        title: "あ".repeat(100),
        date: `2026-11-${String(18 + (i % 12)).padStart(2, "0")}`,
        startTime: "10:00",
        endTime: "11:00",
      }),
    );
    const t = createTestDeps({ events });
    await handleDirectMessage(text("今月の予定"), t.deps);
    expect(lineProblems({ text: t.messenger.last()?.text ?? "" })).toEqual([]);
  });

  it("予定の言葉がない・スタンプは M-10、AI が何も読めなければ M-07、AI が落ちたら M-11", async () => {
    const t = createTestDeps({ reads: { "18時": readResult("none") } });
    await handleDirectMessage(text("ありがとう"), t.deps);
    expect(t.messenger.last()?.text).toBe("予定が書かれた発言を転送するか、「使い方」と送ってください。");
    await handleDirectMessage(text("18時"), t.deps);
    expect(t.messenger.last()?.text).toBe("予定が見つかりませんでした。日時が書かれた発言を送ってください。");
    t.deps.ai = { ...t.deps.ai, readMessage: async () => Promise.reject(new Error("x")) };
    await handleDirectMessage(text("明日18時"), t.deps);
    expect(t.messenger.last()?.text).toBe("ただいま処理できません。時間をおいてもう一度お試しください。");
  });
});

// ---------------------------------------------------------------- 1対1：送信取消（F-21・M-33）

describe("1対1：送信取消（F-21・M-33）", () => {
  it("確認待ちのうちに取り消したら、［はい］を押しても登録しない", async () => {
    const t = createTestDeps({
      reads: { 土曜18時からご飯: one({ title: "ご飯", date: "2026-11-21", startTime: "18:00" }) },
    });
    await handleDirectMessage(text("土曜18時からご飯"), t.deps);
    const yes = t.button("はい");
    await handleUnsend(t.deps, "m-土曜18時からご飯");
    await handlePostback({ userId: "U1", data: yes, replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#19）： 1対1の発言から［はい］で登録した予定は、発言の記録（msg#）に eventId が残らないので、
  // 送信取消しても消えず、M-33 も届かない（4-1「発言を送信取消（1対1・グループ）」）
  it("［はい］で登録した後に元の発言を取り消したら、予定を消して M-33 で知らせる", async () => {
    const t = createTestDeps({
      reads: { 土曜18時からご飯: one({ title: "ご飯", date: "2026-11-21", startTime: "18:00" }) },
    });
    await handleDirectMessage(text("土曜18時からご飯"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    await handleUnsend(t.deps, "m-土曜18時からご飯");
    expect(t.events.all()).toHaveLength(0);
    expect(t.messenger.last()?.text).toBe(
      "元の発言が送信取消されたので、11/21(土) 18:00 ご飯を予定から外しました。",
    );
  });
});

// ---------------------------------------------------------------- ④ 画面用（app-api.ts）

describe("④ 画面用（LIFF・F-15）", () => {
  const base = "https://example.com/calendar/";
  const call = (
    t: ReturnType<typeof createTestDeps>,
    method: string,
    path: string,
    body: unknown = null,
    userId = "U1",
  ) => handleApi({ method, path, body, userId, calendarBase: base }, t.deps);
  const input = {
    title: "ご飯",
    kind: "play",
    date: "2026-11-21",
    startTime: "18:00",
    endTime: "20:00",
    endDate: null,
    place: null,
  };

  it("ほかの人の予定は、直す・消す・参加するのどれも 404 で、中身も変わらない", async () => {
    const mine = ev({ eventId: "x", userId: "U2", status: "tentative", startTime: "18:00" });
    const t = createTestDeps({ events: [mine] });
    expect((await call(t, "PUT", "/events/x", input)).status).toBe(404);
    expect((await call(t, "DELETE", "/events/x")).status).toBe(404);
    expect((await call(t, "POST", "/events/x/join", { join: true })).status).toBe(404);
    expect(t.events.all()[0]).toEqual(mine);
    const list = (await call(t, "GET", "/events")).body as { events: unknown[] };
    expect(list.events).toHaveLength(0);
  });

  it("形がおかしい入力は 400（題名が空・101字・時刻の形・種類）", async () => {
    const t = createTestDeps();
    for (const bad of [
      { ...input, title: "   " },
      { ...input, title: "あ".repeat(101) },
      { ...input, startTime: "25:00" },
      { ...input, kind: "work" },
      { ...input, date: "2026/11/21" },
      null,
    ]) {
      expect((await call(t, "POST", "/events", bad)).status).toBe(400);
    }
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#26）： eventInput に「終わりの日 ≧ 始まりの日」の検査がない。カレンダー（.ics）で DTEND が DTSTART より前になる
  it("終わりの日が始まりの日より前なら 400", async () => {
    const t = createTestDeps();
    const res = await call(t, "POST", "/events", {
      ...input,
      date: "2026-11-25",
      endDate: "2026-11-21",
      startTime: null,
      endTime: null,
    });
    expect(res.status).toBe(400);
  });

  // #31-9 で決めた：今のままでよい
  it("終了が開始より前（23:00〜01:00）は日をまたぐ予定として受け付ける", async () => {
    const t = createTestDeps();
    expect(
      (await call(t, "POST", "/events", { ...input, startTime: "23:00", endTime: "01:00" })).status,
    ).toBe(200);
  });

  it("過去の日付の予定も追加できる（記録として残せる）", async () => {
    const t = createTestDeps();
    expect((await call(t, "POST", "/events", { ...input, date: "2025-01-01" })).status).toBe(200);
  });

  it("直してかぶるようになったら、1対1で M-06 を送り、画面にも返す", async () => {
    const shift = ev({
      eventId: "s",
      kind: "shift",
      title: "カフェのシフト",
      date: "2026-11-22",
      startTime: "18:00",
      endTime: "22:00",
    });
    const play = ev({ eventId: "p", title: "ご飯", startTime: "18:00", endTime: "20:00" });
    const t = createTestDeps({ events: [shift, play] });
    const res = await call(t, "PUT", "/events/p", {
      ...input,
      date: "2026-11-22",
      startTime: "19:00",
      endTime: "21:00",
    });
    expect((res.body as { notices: string[] }).notices[0]).toContain("かぶってます");
    expect(t.messenger.sent.at(-1)?.kind).toBe("push");
    expect(t.messenger.sent.at(-1)?.to).toBe("U1");
  });

  it("LIFF で本人が直した・消したときは、かぶりがなければ1対1に何も送らない（SPEC_CHANGES #19）", async () => {
    const t = createTestDeps({
      events: [ev({ eventId: "p", title: "ご飯", startTime: "18:00", endTime: "20:00" })],
    });
    await call(t, "PUT", "/events/p", { ...input, place: "天神" });
    await call(t, "DELETE", "/events/p");
    expect(t.messenger.sent).toHaveLength(0);
  });

  // 直した不具合（#20）： シフトを LIFF で直して、ほかの同じシフトと同じ形になると saveAndCheck が「まとめた」と返して保存しない。
  // 画面には 200 で直した後の予定を返すのに、DB は直す前のまま（M-04b も届かない）
  it("シフトを別の同じシフトと同じ日時に直したら、直したことが DB に残るか、そうでないと知らせる", async () => {
    const a = ev({
      eventId: "a",
      kind: "shift",
      title: "カフェのシフト",
      startTime: "18:00",
      endTime: "22:00",
    });
    const b = ev({
      eventId: "b",
      kind: "shift",
      title: "カフェのシフト",
      date: "2026-11-22",
      startTime: "18:00",
      endTime: "22:00",
    });
    const t = createTestDeps({ events: [a, b] });
    const res = await call(t, "PUT", "/events/b", {
      ...input,
      kind: "shift",
      title: "カフェのシフト",
      startTime: "18:00",
      endTime: "22:00",
    });
    const told = (res.body as { notices: string[] }).notices.length > 0 || res.status !== 200;
    const updated = (await t.events.get("b"))?.date === "2026-11-21";
    expect(told || updated).toBe(true);
  });

  it("仮の予定の［参加する］で確定、［参加しない］で消す", async () => {
    const t = createTestDeps({
      events: [
        ev({ eventId: "t1", status: "tentative", startTime: "18:00" }),
        ev({ eventId: "t2", status: "tentative", date: "2026-11-22", startTime: "18:00" }),
      ],
    });
    await call(t, "POST", "/events/t1/join", { join: true });
    await call(t, "POST", "/events/t2/join", { join: false });
    expect(t.events.all().map((e) => [e.eventId, e.status])).toEqual([["t1", "confirmed"]]);
    expect((await call(t, "POST", "/events/t1/join", { join: true })).status).toBe(404);
  });

  it("予定一覧は今日から（from で過去も）、日付と時刻の順", async () => {
    const t = createTestDeps({
      events: [
        ev({ eventId: "b", date: "2026-11-21", startTime: "18:00" }),
        ev({ eventId: "a", date: "2026-11-21", startTime: "09:00" }),
        ev({ eventId: "old", date: "2026-11-01", startTime: "09:00" }),
      ],
    });
    const ids = (r: { body: unknown }) =>
      (r.body as { events: { eventId: string }[] }).events.map((e) => e.eventId);
    expect(ids(await call(t, "GET", "/events"))).toEqual(["a", "b"]);
    expect(
      ids(
        await call(t, "GET", "/events", null, "U1").then(() =>
          handleApi(
            {
              method: "GET",
              path: "/events",
              body: null,
              userId: "U1",
              calendarBase: base,
              query: { from: "2026-11-01" },
            },
            t.deps,
          ),
        ),
      ),
    ).toEqual(["old", "a", "b"]);
  });
});

// ---------------------------------------------------------------- カレンダー（calendar.ts・F-10）

describe("カレンダー（.ics・F-10）", () => {
  const unfold = (ics: string) => ics.replace(/\r\n /g, "").split("\r\n");
  const ics = (e: Partial<ScheduleEvent>) =>
    unfold(buildIcs([ev({ eventId: "e", ...e })], "20261210T000000Z"));

  it("題名・場所の , ; 改行 \\ をエスケープする", () => {
    const lines = ics({ title: "飲み会,2次会;カラオケ\nその後\\", place: "天神,博多", endTime: "20:00" });
    expect(lines).toContain("SUMMARY:飲み会\\,2次会\\;カラオケ\\nその後\\\\");
    expect(lines).toContain("LOCATION:天神\\,博多");
  });
  it("時刻は日本時間（TZID=Asia/Tokyo）", () => {
    const lines = ics({ startTime: "18:00", endTime: "22:00" });
    expect(lines).toContain("DTSTART;TZID=Asia/Tokyo:20261121T180000");
    expect(lines).toContain("DTEND;TZID=Asia/Tokyo:20261121T220000");
  });
  it("終わり未定は DTEND を入れず、題名に（終わり未定）", () => {
    const lines = ics({ title: "飲み", startTime: "20:00", endTime: null });
    expect(lines).toContain("SUMMARY:飲み（終わり未定）");
    expect(lines.some((l) => l.startsWith("DTEND"))).toBe(false);
  });
  it("日付だけは終日（DTEND は次の日）、何日もある予定は最後の日の次の日まで", () => {
    expect(ics({ startTime: null })).toContain("DTEND;VALUE=DATE:20261122");
    const trip = ics({ startTime: null, endDate: "2026-11-23" });
    expect(trip).toContain("DTSTART;VALUE=DATE:20261121");
    expect(trip).toContain("DTEND;VALUE=DATE:20261124");
  });
  it("夜勤 22:00〜5:00（endDate なし）は次の日に終わる", () => {
    expect(ics({ startTime: "22:00", endTime: "05:00" })).toContain("DTEND;TZID=Asia/Tokyo:20261122T050000");
  });
  it("仮の予定は入れない", () => {
    expect(ics({ status: "tentative" }).includes("BEGIN:VEVENT")).toBe(false);
  });
  it("100字の題名でも1行は75バイト以内に折り返す", () => {
    const raw = buildIcs([ev({ title: "あ".repeat(100) })], "20261210T000000Z");
    for (const l of raw.split("\r\n")) expect(Buffer.byteLength(l, "utf8")).toBeLessThanOrEqual(75);
  });
});

// ---------------------------------------------------------------- LINE の上限

describe("LINE が断らない形か（文字数・ボタンの数・ラベル）", () => {
  const long = "あ".repeat(100);

  it("100字の題名・場所でも M-03・M-04・M-06・M-22 は LINE の上限に収まる", async () => {
    const shift = ev({
      eventId: "s",
      kind: "shift",
      title: long,
      startTime: "18:00",
      endTime: "22:00",
      place: long,
    });
    const t = createTestDeps({
      events: [shift],
      reads: {
        土曜19時から: one({
          title: long,
          date: "2026-11-21",
          startTime: "19:00",
          endTime: "21:00",
          place: long,
        }),
      },
    });
    await handleDirectMessage(text("土曜19時から"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    const after = await saveAndCheck(t.deps, ev({ eventId: "n", title: long, startTime: null }));
    for (const m of [...t.messenger.sent.map((s) => s.message), ...after.messages])
      expect(lineProblems(m)).toEqual([]);
  });

  it("バイト先が12個・名前が50字でも M-03c のボタンは13個まで・ラベル20字まで", async () => {
    const t = createTestDeps({
      reads: {
        土曜18時バイト: one({ title: "バイト", kind: "shift", date: "2026-11-21", startTime: "18:00" }),
      },
    });
    for (let i = 0; i < 12; i++) await t.users.saveWorkplace(wp(`w${i}`, `${i}`.padStart(50, "店")));
    await handleDirectMessage(text("土曜18時バイト"), t.deps);
    expect(lineProblems(t.messenger.last() ?? { text: "" })).toEqual([]);
  });

  it("シフト表で31件読んでも M-16・M-04 は上限に収まる", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace(wp("w1", "あ".repeat(50)));
    t.deps.ai = {
      ...t.deps.ai,
      readShiftTable: async () => ({
        shifts: Array.from({ length: 31 }, (_, i) => ({
          date: `2026-12-${String(i + 1).padStart(2, "0")}`,
          startTime: "10:00",
          endTime: "18:00",
        })),
      }),
    };
    await handleDirectMessage({ userId: "U1", replyToken: "r", messageId: "img", type: "image" }, t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    for (const s of t.messenger.sent) expect(lineProblems(s.message)).toEqual([]);
  });
});
