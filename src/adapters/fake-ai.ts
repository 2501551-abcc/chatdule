// AI の見本。Claude API を呼ばずに fixtures/ai の JSON を返す（APIキーがなくても開発できる）。
// 見本を増やしたいときは fixtures/ai/read-message.json に追加する。
import { aiReadResult, aiShiftTableResult } from "../shared/index.js";
import type { AiReader } from "../core/ports.js";
import samples from "../../fixtures/ai/read-message.json" with { type: "json" };

export function createFakeAi(): AiReader {
  // 見本も共通のスキーマで検査する（形がずれていたらここで止まる）
  const table = samples.map((s) => ({ text: s.text, result: aiReadResult.parse(s.result) }));
  return {
    async readMessage({ text }) {
      return table.find((s) => s.text === text)?.result ?? { intent: "none", events: [] };
    },
    async readShiftTable() {
      return aiShiftTableResult.parse({ shifts: [] });
    },
  };
}
