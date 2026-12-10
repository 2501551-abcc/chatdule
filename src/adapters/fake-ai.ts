// AI の見本。Claude API を呼ばずに fixtures/ai の JSON を返す（APIキーがなくても開発できる）。
// 見本を増やしたいときは fixtures/ai/read-message.json に追加する。
import { aiAdjustment, aiReadResult, aiShiftTableResult } from "../shared/index.js";
import type { AiReader } from "../core/ports.js";
import samples from "../../fixtures/ai/read-message.json" with { type: "json" };

export function createFakeAi(): AiReader {
  // 見本も共通のスキーマで検査する（形がずれていたらここで止まる）
  const table = samples.map((s) => ({ text: s.text, result: aiReadResult.parse(s.result) }));
  return {
    async readMessage({ text }) {
      return (
        table.find((s) => s.text === text)?.result ?? {
          intent: "none",
          events: [],
          targetRef: null,
          freeTimeRange: null,
        }
      );
    },
    async readShiftTable() {
      // 見本：いつも同じ2件を返す
      return aiShiftTableResult.parse({
        shifts: [
          { date: "2026-11-24", startTime: "17:00", endTime: "21:00" },
          { date: "2026-11-27", startTime: "10:00", endTime: "15:00" },
        ],
      });
    },
    async suggestAdjustment({ movable, fixed }) {
      const end = fixed.endTime ?? "あと";
      return aiAdjustment.parse({
        proposal: `${end}からにずらせないか聞く`,
        drafts: [`ごめん、その日${movable.title}の時間にバイトが入ってて…${end}からにできない？`],
      });
    },
  };
}
