import { describe, expect, it, vi } from "vitest";
import { createConsoleMessenger } from "./console-messenger.js";
import { createDeps } from "./index.js";

// 直したリスク（#30-8）：USE_FAKES=true で Lambda に上げても、返信の本文をログに出さない
describe("見本の LINE（console-messenger）のログ", () => {
  it("hideBody なら、本文も宛先も出さない（長さだけ）", async () => {
    const lines: string[] = [];
    const m = createConsoleMessenger((l) => lines.push(l), { hideBody: true });
    await m.push("Uxxxx", [{ text: "土曜18時からカラオケを登録しました" }]);
    expect(lines.join("\n")).not.toContain("カラオケ");
    expect(lines.join("\n")).not.toContain("Uxxxx");
    expect(lines).toEqual(["Bot（プッシュ）18文字"]);
  });

  it("手元（npm run fake）では今までどおり本文を出す", async () => {
    const lines: string[] = [];
    const m = createConsoleMessenger((l) => lines.push(l));
    await m.reply("r", [{ text: "登録しました" }]);
    expect(lines.join("\n")).toContain("登録しました");
  });

  it("Lambda の上（AWS_LAMBDA_FUNCTION_NAME がある）で USE_FAKES なら、本文を出さない", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const deps = createDeps({ USE_FAKES: "true", AWS_LAMBDA_FUNCTION_NAME: "processor" });
      await deps.messenger.push("U1", [{ text: "ひみつの本文" }]);
      expect(log.mock.calls.flat().join("\n")).not.toContain("ひみつの本文");
    } finally {
      log.mockRestore();
    }
  });
});
