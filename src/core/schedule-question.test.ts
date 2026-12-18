// 予定を聞く言葉（「明日の予定」など）を読むテスト。今日は 2026-12-11（金）とする。
import { describe, expect, it } from "vitest";
import { createTestDeps } from "../adapters/test-deps.js";
import { handleDirectMessage } from "./direct.js";
import { parseScheduleQuestion } from "./schedule-question.js";
import { makeEvent } from "./test-helpers.js";

const today = "2026-12-11";

describe("予定を聞く言葉", () => {
  it.each([
    ["明日の予定", "明日", "2026-12-12", "2026-12-12"],
    ["今日の予定は？", "今日", "2026-12-11", "2026-12-11"],
    ["あさっての予定", "明後日", "2026-12-13", "2026-12-13"],
    ["今週の予定", "今週", "2026-12-11", "2026-12-13"],
    ["来週の予定教えて", "来週", "2026-12-14", "2026-12-20"],
    ["12/20の予定", "12/20", "2026-12-20", "2026-12-20"],
    ["１２月２０日の予定", "12/20", "2026-12-20", "2026-12-20"],
    ["1/5の予定", "1/5", "2027-01-05", "2027-01-05"],
    // 直した不具合（実機テスト 1-27）：曜日・日だけの聞き方も読む
    ["土曜の予定", "12/12(土)", "2026-12-12", "2026-12-12"],
    ["土曜日の予定は？", "12/12(土)", "2026-12-12", "2026-12-12"],
    ["金曜の予定", "12/11(金)", "2026-12-11", "2026-12-11"],
    ["来週の土曜の予定", "12/19(土)", "2026-12-19", "2026-12-19"],
    ["19日の予定は？", "12/19(土)", "2026-12-19", "2026-12-19"],
    ["5日の予定", "1/5(火)", "2027-01-05", "2027-01-05"],
  ])("「%s」は %s（%s〜%s）", (text, label, from, to) => {
    expect(parseScheduleQuestion(text, today)).toMatchObject({ label, from, to, shiftOnly: false });
  });

  it("「明日のシフト」はシフトだけ", () => {
    expect(parseScheduleQuestion("明日のシフト", today)?.shiftOnly).toBe(true);
  });

  it("予定を登録する発言や、ない日付は読まない", () => {
    expect(parseScheduleQuestion("明日18時から22時バイト", today)).toBeNull();
    expect(parseScheduleQuestion("明日の予定キャンセルになった", today)).toBeNull();
    expect(parseScheduleQuestion("2/30の予定", today)).toBeNull();
    expect(parseScheduleQuestion("土曜18時から予定", today)).toBeNull();
    expect(parseScheduleQuestion("45日の予定", today)).toBeNull();
  });

  it("トークで「明日の予定」と聞くと、明日の予定を答える（AI は使わない）", async () => {
    const t = createTestDeps({
      now: { date: today, time: "11:00" },
      events: [
        makeEvent({
          eventId: "a",
          userId: "U1",
          title: "バイト",
          kind: "shift",
          date: "2026-12-12",
          startTime: "18:00",
          endTime: "22:00",
        }),
        makeEvent({
          eventId: "b",
          userId: "U1",
          title: "ランチ",
          date: "2026-12-13",
          startTime: "12:00",
          endTime: "13:00",
        }),
      ],
    });
    await handleDirectMessage(
      { userId: "U1", replyToken: "r", messageId: "m1", type: "text", text: "明日の予定" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toBe("【明日の予定】\n12/12(土) 18:00〜22:00 バイト");
    expect(t.messenger.last()?.flex?.type).toBe("bubble");
    await handleDirectMessage(
      { userId: "U1", replyToken: "r", messageId: "m2", type: "text", text: "今日の予定" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toBe("今日の予定はありません。");
  });
});

describe("登録のお知らせ（M-04・M-04b）", () => {
  const ask = (t: ReturnType<typeof createTestDeps>, text: string, id: string) =>
    handleDirectMessage({ userId: "U1", replyToken: "r", messageId: id, type: "text", text }, t.deps);

  it("終わりの時刻まで出し、まったく同じシフトをもう一度登録しようとしたら「もう登録されています」と返す", async () => {
    const { handlePostback } = await import("./postback.js");
    const { readResult } = await import("../adapters/test-deps.js");
    const shift = {
      title: "バイト",
      kind: "shift" as const,
      date: "2026-12-12",
      startTime: "18:00",
      endTime: "22:00",
    };
    const t = createTestDeps({
      now: { date: today, time: "11:00" },
      reads: { 明日18時から22時バイト: readResult("planDecided", [shift]) },
    });
    await ask(t, "明日18時から22時バイト", "m1");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe("12/12(土) 18:00〜22:00 バイトを登録しました。");
    await ask(t, "明日18時から22時バイト", "m2");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.messenger.last()?.text).toBe(
      "12/12(土) 18:00〜22:00 バイトは、もう登録されています。同じ予定なので、新しくは登録しませんでした。",
    );
    expect(t.events.all()).toHaveLength(1);
  });
});
