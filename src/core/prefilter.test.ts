import { describe, expect, it } from "vitest";
import { hasScheduleWords, isDecisionWord, isSwapAccept, readJoinReply } from "./prefilter.js";

describe("hasScheduleWords（F-12）", () => {
  it.each(["土曜11時に天神ね", "12/5 17時からバイト", "来週空いてる？", "集合は博多駅"])(
    "%s は AI に渡す",
    (t) => {
      expect(hasScheduleWords(t)).toBe(true);
    },
  );
  it.each(["おはよう", "それな", "入れます"])("%s は AI に渡さない", (t) => {
    expect(hasScheduleWords(t)).toBe(false);
  });
});

describe("返事の言葉（F-12 ①②）", () => {
  it("交代を引き受ける言葉", () => {
    expect(isSwapAccept("入れます！")).toBe(true);
    expect(isSwapAccept("ごめん無理")).toBe(false);
  });
  it("参加する・しない", () => {
    expect(readJoinReply("行く！")).toBe("join");
    expect(readJoinReply("OK")).toBe("join");
    expect(readJoinReply("ごめん行けない")).toBe("decline");
    expect(readJoinReply("それな")).toBeNull();
  });
});

describe("提案が決まった言葉（Issue #5）", () => {
  it.each(["おけ", "OK！", "おけ、16でいこう", "それでいこう", "了解", "じゃあそれで", "決まりね"])(
    "%s は決まり",
    (t) => {
      expect(isDecisionWord(t)).toBe(true);
    },
  );
  it.each([
    "まじさ、飲みいこう",
    "それでいい？",
    "ok？",
    "ごめん無理",
    "行けない",
    "いつがいいかな",
    "それな",
  ])("%s は決まりではない", (t) => {
    expect(isDecisionWord(t)).toBe(false);
  });
});
