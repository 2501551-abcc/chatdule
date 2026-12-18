// 1対1のトークの流れのテスト（仕様書 4-1・UC-04）。本物の LINE・AI・DB の代わりに見本を差し込んでいる。
import { describe, expect, it } from "vitest";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { handleDirectMessage } from "./direct.js";
import { handlePostback } from "./postback.js";
import { makeEvent } from "./test-helpers.js";

const shift = makeEvent({
  eventId: "s1",
  userId: "U1",
  kind: "shift",
  title: "塾のシフト",
  date: "2026-11-21",
  startTime: "10:00",
  endTime: "13:00",
});

const text = (t: string) => ({
  userId: "U1",
  replyToken: "r",
  messageId: `m-${t}`,
  type: "text" as const,
  text: t,
});

describe("1対1トーク", () => {
  it("予定を送ると確認（M-03）が返り、［はい］でかぶり通知（M-06）と調整案が届く", async () => {
    const t = createTestDeps({ events: [shift] });
    await handleDirectMessage(text("土曜11時に天神ね"), t.deps);
    expect(t.messenger.last()?.text).toBe("11/21(土) 11:00 天神で合ってる？");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("かぶってます");
    expect(t.messenger.last()?.text).toContain("調整案：");
    expect(t.events.all()).toHaveLength(2);
  });

  it("［文面を見る］で文面がトークに出る（LIFF がないとき）", async () => {
    const t = createTestDeps({ events: [shift] });
    await handleDirectMessage(text("土曜11時に天神ね"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    await handlePostback({ userId: "U1", data: t.button("文面を見る"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("ごめん");
  });

  it("かぶりがなければ登録完了（M-04）", async () => {
    const t = createTestDeps({ events: [shift] });
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("を登録しました。");
  });

  it("ほかの人のボタンは押せない", async () => {
    const t = createTestDeps({ events: [shift] });
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    await handlePostback({ userId: "U2", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(1);
  });

  it("同じボタンを2回押しても1回だけ登録する", async () => {
    const t = createTestDeps();
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    const yes = t.button("はい");
    await handlePostback({ userId: "U1", data: yes, replyToken: "r" }, t.deps);
    await handlePostback({ userId: "U1", data: yes, replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(1);
  });

  it("予定の言葉がない発言は AI に渡さず使い方を案内する（M-10）", async () => {
    const t = createTestDeps();
    await handleDirectMessage(text("おはよう"), t.deps);
    expect(t.messenger.last()?.text).toContain("「使い方」と送ってください");
  });

  it("スタンプなどは使い方を案内する（M-10）", async () => {
    const t = createTestDeps();
    await handleDirectMessage({ userId: "U1", replyToken: "r", type: "other" }, t.deps);
    expect(t.messenger.last()?.text).toContain("「使い方」と送ってください");
  });

  it("「使い方」「予定」は決まった返事（M-02・M-13）", async () => {
    const t = createTestDeps();
    await handleDirectMessage(text("使い方"), t.deps);
    expect(t.messenger.last()?.text).toContain("【使い方】");
    // カード（横にスライド）6枚で、一通りの使い方を見せる
    const flex = t.messenger.last()?.flex as { type: string; contents: unknown[] } | undefined;
    expect(flex?.type).toBe("carousel");
    expect(flex?.contents).toHaveLength(6);
    await handleDirectMessage(text("予定"), t.deps);
    expect(t.messenger.last()?.text).toContain("確認・修正できます");
  });

  it("友だち追加の案内（M-01）に［使い方を見る］ボタンがあり、押すと「使い方」と発言したことになる", async () => {
    const { handleFollow } = await import("./direct.js");
    const t = createTestDeps();
    await handleFollow(t.deps, "U1", "r");
    expect(t.messenger.last()?.quickReply).toContainEqual({ label: "使い方を見る", text: "使い方" });
  });

  it("［いいえ］なら登録しない（M-20）", async () => {
    const t = createTestDeps({ events: [shift] });
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("いいえ"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("登録しませんでした");
    expect(t.events.all()).toHaveLength(1);
  });

  it("予定が見つからなければ M-07", async () => {
    const t = createTestDeps({ reads: { 明日なにかあったっけ: readResult("none") } });
    await handleDirectMessage(text("明日なにかあったっけ"), t.deps);
    expect(t.messenger.last()?.text).toContain("予定が見つかりませんでした");
  });

  it("AI がエラーなら M-11", async () => {
    const t = createTestDeps();
    t.deps.ai.readMessage = async () => {
      throw new Error("混んでいます");
    };
    await handleDirectMessage(text("明日10時に駅"), t.deps);
    expect(t.messenger.last()?.text).toContain("ただいま処理できません");
  });

  it("空き時間を聞くと、空いている時間帯が届く（M-08）", async () => {
    const t = createTestDeps({ events: [{ ...shift, date: "2026-11-23" }] });
    await handleDirectMessage(text("来週空いてる時間は？"), t.deps);
    const reply = t.messenger.last()?.text ?? "";
    expect(reply).toContain("【来週の空き時間】");
    expect(reply).toContain("11/23(月) 08:00〜10:00");
    expect(reply).toContain("11/23(月) 13:00〜23:00");
  });

  it("近くの予定との間が30分未満なら、登録完了に M-22 を添える", async () => {
    const t = createTestDeps({
      events: [shift],
      reads: {
        土曜13時15分から天神: readResult("planDecided", [
          { title: "天神", date: "2026-11-21", startTime: "13:15", endTime: "15:00" },
        ]),
      },
    });
    await handleDirectMessage(text("土曜13時15分から天神"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    const texts = t.messenger.sent.slice(-2).map((s) => s.message.text);
    expect(texts[0]).toContain("を登録しました。");
    expect(texts[1]).toContain("15分しかありません");
  });

  it("開始時刻が同じで似た予定があれば、同じ予定か聞き（M-24）、［同じ］で1つにまとめる", async () => {
    const play = makeEvent({
      eventId: "p1",
      userId: "U1",
      title: "天神で遊ぶ",
      date: "2026-11-21",
      startTime: "11:00",
      place: "天神",
    });
    const t = createTestDeps({ events: [play] });
    await handleDirectMessage(text("土曜11時に天神ね"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toContain("同じ予定ですか？");
    await handlePostback({ userId: "U1", data: t.button("同じ"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(1);
  });

  // 直した不具合（実機テスト 1-20）：［同じ］でまとめたとき、残す予定に場所がなければ新しい方の場所を入れる
  it("［同じ］でまとめるとき、残す予定にない場所・終わりの時刻を書き写す", async () => {
    const lunch = makeEvent({
      eventId: "p1",
      userId: "U1",
      title: "昼ごはん",
      date: "2026-11-22",
      startTime: "12:00",
      endTime: null,
      place: null,
    });
    const t = createTestDeps({
      events: [lunch],
      reads: {
        "日曜12時から13時 博多で昼ごはん": readResult("planDecided", [
          { title: "昼ごはん", date: "2026-11-22", startTime: "12:00", endTime: "13:00", place: "博多" },
        ]),
      },
    });
    await handleDirectMessage(text("日曜12時から13時 博多で昼ごはん"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    await handlePostback({ userId: "U1", data: t.button("同じ"), replyToken: "r" }, t.deps);
    expect(t.events.all()).toEqual([
      expect.objectContaining({ eventId: "p1", place: "博多", startTime: "12:00", endTime: "13:00" }),
    ]);
  });

  it("送信取消されたら、その発言から作った確認待ちを消す（F-21）", async () => {
    const { handleUnsend } = await import("./group.js");
    const t = createTestDeps();
    await handleDirectMessage(text("土曜15時から博多でご飯"), t.deps);
    const yes = t.button("はい");
    await handleUnsend(t.deps, "m-土曜15時から博多でご飯");
    await handlePostback({ userId: "U1", data: yes, replyToken: "r" }, t.deps);
    expect(t.events.all()).toHaveLength(0);
  });
});

describe("シフト表（F-04）", () => {
  it("バイト先が1つなら読み取って確認（M-16）し、［登録する］で登録する", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace({
      workplaceId: "w1",
      userId: "U1",
      name: "カフェ",
      nameOnShiftTable: "山田",
      groupId: null,
    });
    await handleDirectMessage({ userId: "U1", replyToken: "r", messageId: "img1", type: "image" }, t.deps);
    expect(t.messenger.last()?.text).toContain("2件のシフトを読み取りました");
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.events.all().map((e) => e.title)).toEqual(["カフェのシフト", "カフェのシフト"]);
  });

  it("バイト先が2つ以上なら、先にどのバイト先か聞く（M-18）", async () => {
    const t = createTestDeps();
    await t.users.saveWorkplace({
      workplaceId: "w1",
      userId: "U1",
      name: "カフェ",
      nameOnShiftTable: "山田",
      groupId: null,
    });
    await t.users.saveWorkplace({
      workplaceId: "w2",
      userId: "U1",
      name: "塾",
      nameOnShiftTable: "山田",
      groupId: null,
    });
    await handleDirectMessage({ userId: "U1", replyToken: "r", messageId: "img1", type: "image" }, t.deps);
    expect(t.messenger.last()?.text).toContain("どのバイト先");
    await handlePostback({ userId: "U1", data: t.button("塾"), replyToken: "r" }, t.deps);
    await handlePostback({ userId: "U1", data: t.button("登録する"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]?.title).toBe("塾のシフト");
  });

  it("見つからなければ名前の確認を案内する", async () => {
    const t = createTestDeps();
    t.deps.ai.readShiftTable = async () => ({ shifts: [] });
    await t.users.saveWorkplace({
      workplaceId: "w1",
      userId: "U1",
      name: "カフェ",
      nameOnShiftTable: "山田",
      groupId: null,
    });
    await handleDirectMessage({ userId: "U1", replyToken: "r", messageId: "img1", type: "image" }, t.deps);
    expect(t.messenger.last()?.text).toContain("山田さんのシフトが見つかりませんでした");
  });
});
