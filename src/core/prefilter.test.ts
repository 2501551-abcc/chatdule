import { describe, expect, it } from "vitest";
import { hasScheduleWords, isSwapAccept, readJoinReply } from "./prefilter.js";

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
