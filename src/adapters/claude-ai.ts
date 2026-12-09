// 本物の AI（Claude API）。担当A。
// AI の返事は必ず共通のスキーマで検査してから使う（形がずれていたらエラーにする）。
// モデル名は Claude Console のモデル一覧で確認して、ここだけ直す。
import type { z } from "zod";
import { aiReadResult, aiShiftTableResult } from "../shared/index.js";
import type { AiReader } from "../core/ports.js";

export const MODELS = {
  /** 発言の読み取り・判断（安くて速い） */
  read: "claude-haiku-5-5",
  /** シフト表の画像・調整案（精度重視） */
  vision: "claude-sonnet-5-5",
} as const;

// TODO（担当A）: プロンプトは設計資料で決めてから書く。返事は JSON だけにさせる。
const READ_PROMPT = `あなたはLINEの発言から予定を読み取る係です。JSONだけを返してください。`;

async function callClaude(apiKey: string, model: string, content: unknown[]): Promise<unknown> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      system: READ_PROMPT,
      messages: [{ role: "user", content }],
    }),
  });
  if (!res.ok) throw new Error(`Claude API エラー: ${res.status}`);
  const data = (await res.json()) as { content: { type: string; text?: string }[] };
  const text = data.content.find((c) => c.type === "text")?.text ?? "";
  return extractJson(text);
}

/**
 * AI の返事から JSON を取り出す。AI は「```json ... ```」で囲んだり前後に文を付けたりすることがあるので、
 * 最初の { から最後の } までを読む。
 * 読めなかったときのエラーに返事の中身を入れない（発言の本文がログに出てしまうため。仕様書 6章）。
 */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end < start) throw new Error("AI の返事に JSON がありません");
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new Error("AI の返事の JSON が読めません");
  }
}

/** スキーマで検査する。合わなかったときは、項目の場所だけをエラーに出す（値は出さない） */
function check<T>(schema: z.ZodType<T>, raw: unknown): T {
  const r = schema.safeParse(raw);
  if (r.success) return r.data;
  const where = r.error.issues.map((i) => i.path.join(".") || "(全体)").join(", ");
  throw new Error(`AI の返事の形が違います: ${where}`);
}

export function createClaudeAi(apiKey: string): AiReader {
  return {
    async readMessage({ text, today, upcomingEvents }) {
      const raw = await callClaude(apiKey, MODELS.read, [
        { type: "text", text: JSON.stringify({ today, text, upcomingEvents }) },
      ]);
      return check(aiReadResult, raw);
    },
    async readShiftTable({ image, nameOnShiftTable, today }) {
      const raw = await callClaude(apiKey, MODELS.vision, [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: Buffer.from(image).toString("base64") },
        },
        { type: "text", text: JSON.stringify({ today, nameOnShiftTable }) },
      ]);
      return check(aiShiftTableResult, raw);
    },
  };
}
