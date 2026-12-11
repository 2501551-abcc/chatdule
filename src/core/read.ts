// AI で発言を読み取る入口。AI が曜日を間違えたときは、プログラムで直す。
// 例：今日が 12/11(金) で「土曜日18からバイト」なのに、AI が 12/15(火) と返した（実機テスト）。
import { addDays, diffDays, weekdayOf, type AiReadResult } from "../shared/index.js";
import type { Deps } from "./ports.js";

type ReadInput = Parameters<Deps["ai"]["readMessage"]>[0];

/** AI で発言を読み取り、曜日のずれを直して返す */
export async function readMessage(deps: Deps, input: ReadInput): Promise<AiReadResult> {
  const result = await deps.ai.readMessage(input);
  return fixWeekdays(result, input.text, input.today);
}

const WEEKDAY_CHARS = "日月火水木金土";

/** 発言に書かれた曜日（0＝日曜 … 6＝土曜）。「土曜」「土曜日」「(土)」「（土）」を見つける */
export function weekdaysIn(text: string): number[] {
  const found = new Set<number>();
  for (const m of text.matchAll(/([日月火水木金土])曜|[（(]([日月火水木金土])[)）]/g)) {
    const ch = m[1] ?? m[2] ?? "";
    found.add(WEEKDAY_CHARS.indexOf(ch));
  }
  return [...found];
}

/** 「12/12」「12月12日」「12日」のように日付が数字で書かれているか */
export function hasNumericDate(text: string): boolean {
  return /\d{1,2}\s*[/／月]\s*\d{1,2}|\d{1,2}\s*日(?!曜)/.test(text);
}

/** 書かれた曜日に当たる日付。「来週」「再来週」なら、その週（月曜〜日曜）の中から選ぶ */
export function dateOfWeekday(today: string, weekday: number, text: string): string {
  const weeks = text.includes("再来週") ? 2 : text.includes("来週") ? 1 : 0;
  if (weeks === 0) {
    const ahead = (weekday - weekdayOf(today) + 7) % 7;
    return addDays(today, ahead);
  }
  const toMonday = (8 - weekdayOf(today)) % 7 || 7; // 次の月曜まで
  const monday = addDays(today, toMonday + (weeks - 1) * 7);
  return addDays(monday, (weekday + 6) % 7); // 月曜を0とした位置
}

/**
 * 発言に曜日が1つだけ書かれていて、数字の日付や「明日」などが書かれていないのに、
 * AI の日付がその曜日の日付（「来週」「再来週」も見る）と違っていたら、その日付に直す（何日も続く予定は最後の日も同じだけずらす）。
 */
export function fixWeekdays(result: AiReadResult, text: string, today: string): AiReadResult {
  const days = weekdaysIn(text);
  if (days.length !== 1 || hasNumericDate(text) || /毎週|今日|明日|明後日|あさって|今夜|今晩/.test(text))
    return result;
  const weekday = days[0] ?? 0;
  const right = dateOfWeekday(today, weekday, text);
  return {
    ...result,
    events: result.events.map((e) => {
      if (!e.date || e.date === right) return e;
      const shift = diffDays(e.date, right);
      return { ...e, date: right, endDate: e.endDate ? addDays(e.endDate, shift) : null };
    }),
  };
}
