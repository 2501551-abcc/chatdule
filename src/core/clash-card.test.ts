// かぶりのお知らせのカード（図）のテスト。帯で示す時間が正しいかを見る。
import { describe, expect, it } from "vitest";
import { bandText, clashBand, clashCard } from "./clash-card.js";
import { messages } from "./messages.js";
import { makeEvent } from "./test-helpers.js";

const shift = makeEvent({
  title: "一蘭のシフト",
  kind: "shift",
  date: "2026-12-19",
  startTime: "18:00",
  endTime: "22:00",
});

describe("かぶりのカード", () => {
  it("かぶってる：重なる時間（19:00〜21:00）を帯にする", () => {
    const dinner = makeEvent({ title: "ご飯", date: "2026-12-19", startTime: "19:00", endTime: "21:00" });
    const band = clashBand("certain", dinner, shift);
    expect(band && bandText(band)).toBe("19:00〜21:00");
  });

  it("間が短い：前の予定の終わりから次の予定の始まりまでを帯にする", () => {
    const lunch = makeEvent({ title: "ランチ", date: "2026-12-19", startTime: "22:15", endTime: "23:00" });
    const band = clashBand("shortGap", lunch, shift);
    expect(band && bandText(band)).toBe("22:00〜22:15");
  });

  it("わからない：時刻なしの予定なら、もう片方の時間ぜんぶを帯にする", () => {
    const meet = makeEvent({ title: "博多駅で集合", date: "2026-12-19" });
    const band = clashBand("maybe", shift, meet);
    expect(band && bandText(band)).toBe("18:00〜22:00");
  });

  it("わからない：終わり未定なら、もう片方が終わるまでを帯にする", () => {
    const drink = makeEvent({ title: "飲み会", date: "2026-12-19", startTime: "17:00", endTime: null });
    const band = clashBand("maybe", drink, shift);
    expect(band && bandText(band)).toBe("18:00〜22:00");
  });

  it("日をまたぐ予定は 24:00 として扱う", () => {
    const night = makeEvent({
      title: "夜勤",
      kind: "shift",
      date: "2026-12-19",
      startTime: "20:00",
      endTime: "00:00",
    });
    const band = clashBand("certain", night, shift);
    expect(band && bandText(band)).toBe("20:00〜22:00");
  });

  it("カードは左に新規の予定、右に既存の予定の見出しを持つ", () => {
    const card = JSON.stringify(
      clashCard({
        tone: "certain",
        title: "予定がかぶってます",
        newEvent: shift,
        existing: [shift],
        band: null,
        note: "n",
      }),
    );
    expect(card).toContain("新規の予定");
    expect(card).toContain("既存の予定");
  });

  it("M-06・M-22 はカードを持ち、通知の文はこれまでどおり", () => {
    const dinner = makeEvent({ title: "ご飯", date: "2026-12-19", startTime: "19:00", endTime: "21:00" });
    const m = messages.m06Clash(dinner, [shift], null, null);
    expect(m.flex?.type).toBe("bubble");
    expect(m.text).toContain("かぶってます");
    expect(messages.m22Maybe(shift, makeEvent({ title: "集合", date: "2026-12-19" })).flex?.type).toBe(
      "bubble",
    );
  });
});

describe("ボタンをカードの中に置く", () => {
  it("予定の確認（M-03）はカードの中に［はい］［いいえ］を置き、カードを送れたら quickReply を出さない", async () => {
    const { toLineMessage } = await import("../adapters/line-messenger.js");
    const m = messages.m03Confirm(shift, "p1");
    expect(m.buttonsInCard).toBe(true);
    expect(JSON.stringify(m.flex)).toContain('"data":"p1:0"');
    expect(toLineMessage(m).quickReply).toBeUndefined();
    // カードが断られて文章で送り直すときは、ボタンを quickReply で出す
    expect(toLineMessage({ ...m, flex: undefined }).quickReply).toBeDefined();
  });

  it("グループの誘いのかぶり（M-14）は図のカードに［参加する］［参加しない］を置く", () => {
    const party = makeEvent({ title: "カラオケ", date: "2026-12-19", startTime: "20:00", endTime: "23:00" });
    const m = messages.m14Tentative("花音", party, shift, "p2");
    const card = JSON.stringify(m.flex);
    expect(card).toContain("新規の予定");
    expect(card).toContain("参加しない");
  });
});

describe("予定の確認（M-03）のカード", () => {
  it("予定の名前と、終わりの時刻まで出す", () => {
    const m = messages.m03Confirm(
      makeEvent({ title: "バイト", date: "2026-12-12", startTime: "18:00", endTime: "22:00" }),
      "p",
    );
    const card = JSON.stringify(m.flex);
    expect(card).toContain("バイト");
    expect(card).toContain("12/12(土) 18:00〜22:00");
  });

  it("帯のふち（赤い線）は予定の文字にかからない（文字を線の下にずらす）", () => {
    const early = makeEvent({
      title: "バイト",
      kind: "shift",
      date: "2026-12-12",
      startTime: "17:00",
      endTime: "22:00",
    });
    const late = makeEvent({
      title: "バイト",
      kind: "shift",
      date: "2026-12-12",
      startTime: "18:00",
      endTime: "22:00",
    });
    const card = clashCard({
      tone: "certain",
      title: "予定がかぶってます",
      newEvent: early,
      existing: [late],
      band: clashBand("certain", early, late),
      note: "",
    });
    const json = JSON.stringify(card);
    // 17:00 の予定の文字は、18:00 の線より下から始まる
    expect(json).toMatch(/"paddingTop":"\d+px"/);
  });
});
