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

describe("提案の候補を AI に渡す", () => {
  const empty = { intent: "none", events: [], targetRef: null, freeTimeRange: null };
  const proposal = { title: "飲み会", kind: "play", date: "2026-12-16", startTime: "17:00", place: null };

  it("候補があるときだけ proposals を入力に入れる", async () => {
    const calls: { messages: { content: string }[] }[] = [];
    const ai = createClaudeAi("key", fakeClient(empty, calls));
    await ai.readMessage(input);
    await ai.readMessage({ ...input, proposals: [proposal as never] });
    expect(JSON.parse(calls[0]?.messages[0]?.content ?? "{}")).not.toHaveProperty("proposals");
    expect(JSON.parse(calls[1]?.messages[0]?.content ?? "{}").proposals).toEqual([proposal]);
  });
});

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
      targetRef: null,
      freeTimeRange: null,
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

  it("調整案は Sonnet で作り、形をスキーマで固定する", async () => {
    const calls: unknown[] = [];
    const adj = { proposal: "14時からにずらせないか聞く", drafts: ["14時からにできない？"] };
    const ai = createClaudeAi("key", fakeClient(adj, calls));
    const e = {
      eventId: "e",
      userId: "U",
      title: "天神",
      kind: "play" as const,
      status: "confirmed" as const,
      date: "2026-12-12",
      startTime: "11:00",
      endTime: null,
      endDate: null,
      vagueTime: null,
      place: "天神",
      workplaceId: null,
      source: { type: "direct" as const, groupId: null, messageId: null },
    };
    expect(await ai.suggestAdjustment({ movable: e, fixed: { ...e, kind: "shift" } })).toEqual(adj);
    expect(calls[0]).toMatchObject({ model: "claude-sonnet-5-5" });
  });

  it("PDF のシフト表は document として送る", async () => {
    const calls: unknown[] = [];
    const ai = createClaudeAi("key", fakeClient({ shifts: [] }, calls));
    await ai.readShiftTable({
      file: { data: new Uint8Array([1]), mediaType: "application/pdf" },
      nameOnShiftTable: "山田",
      today: "2026-12-09",
    });
    expect(JSON.stringify(calls[0])).toContain('"type":"document"');
  });
});
