import { describe, expect, it } from "vitest";
import { cutText, flexAction } from "./cards.js";

// 直したリスク（#30-5）：ボタンのラベルを20文字で切るとき、絵文字を途中で切らない
describe("ラベルを切る（cutText）", () => {
  it("20文字までならそのまま", () => {
    expect(cutText("バイト仲間", 20)).toBe("バイト仲間");
  });

  it("長い文字は20文字で切る", () => {
    expect(cutText("あ".repeat(25), 20)).toBe("あ".repeat(20));
  });

  it("絵文字を半分に切らない（切れるところの絵文字は入れない）", () => {
    const name = `${"あ".repeat(19)}🎤カラオケ`;
    const out = cutText(name, 20);
    expect(out).toBe("あ".repeat(19));
    expect(out.length).toBeLessThanOrEqual(20);
  });

  it("いくつかの文字でできた絵文字（家族など）も途中で切らない", () => {
    const family = "👨‍👩‍👧";
    expect(cutText(`${"あ".repeat(15)}${family}`, 20)).toBe("あ".repeat(15));
    expect(cutText(`${"あ".repeat(5)}${family}`, 20)).toBe(`${"あ".repeat(5)}${family}`);
  });

  it("カードのボタンのラベルも同じように切る", () => {
    const action = flexAction({ label: `${"あ".repeat(19)}🎤`, data: "p:0" });
    expect(action["label"]).toBe("あ".repeat(19));
  });
});
