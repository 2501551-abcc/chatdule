import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { createClaudeAi } from "./claude-ai.js";

/** Claude API の代わり。messages.parse が返す parsed_output だけをまねる */
function fakeClient(parsed: unknown, calls: unknown[] = []): Anthropic {
  return {
    messages: {
      parse: async (params: unknown) => {
        calls.push(params);
        return { parsed_output: parsed };
      },
    },
  } as unknown as Anthropic;
}

const input = { text: "土曜11時に天神", today: "2026-12-09", upcomingEvents: [] };

describe("本物の AI（Claude API）", () => {
  it("返事がスキーマに合えば、そのまま使う", async () => {
    const result = {
      intent: "planDecided",
      events: [
        {
          title: "天神",
          kind: "play",
          date: "2026-12-12",
          startTime: "11:00",
          endTime: null,
          endDate: null,
          vagueTime: null,
          place: "天神",
        },
      ],
    };
    const calls: unknown[] = [];
    const ai = createClaudeAi("key", fakeClient(result, calls));
    expect(await ai.readMessage(input)).toEqual(result);
    // 発言の読み取りは Haiku を使い、返事の形をスキーマで固定する
    expect(calls[0]).toMatchObject({
      model: "claude-haiku-5-5",
      output_config: { format: { type: "json_schema" } },
    });
  });

  it("返事の形が違えば、項目の場所だけを出してエラーにする（中身は出さない）", async () => {
    const ai = createClaudeAi("key", fakeClient({ intent: "天神に行く", events: [] }));
    await expect(ai.readMessage(input)).rejects.toThrow("AI の返事の形が違います: intent");
  });

  it("返事がなければエラーにする", async () => {
    const ai = createClaudeAi("key", fakeClient(null));
    await expect(ai.readMessage(input)).rejects.toThrow("AI の返事の形が違います: (返事がない)");
  });
});
