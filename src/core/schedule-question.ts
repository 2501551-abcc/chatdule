// 「明日の予定」「来週のシフト」「12/20の予定は？」のような、予定を聞く言葉を読む。担当：B
// 決まった言い方だけを読むので AI は使わない（すぐ答えられて、AI の料金もかからない）。
// 仕様書にない（2026/12/11 リーダー確認済み）。
import { addDays, diffDays, formatJp, weekdayOf } from "../shared/index.js";
import { dateOfWeekday } from "./read.js";

export interface ScheduleQuestion {
  /** 「明日」「来週」「12/20(日)」など、答えの見出しに使う言葉 */
  label: string;
  from: string;
  to: string;
  /** 「シフト」と聞かれたら、シフトだけ答える */
  shiftOnly: boolean;
}

// 「土曜の予定」「来週の土曜日の予定」「19日の予定」も読む（実機テスト 1-27）
const PATTERN =
  /^(?<word>今日|きょう|本日|明日|あした|あす|明後日|あさって|今週|来週|今月|(?<month>\d{1,2})[/月](?<day>\d{1,2})日?|(?<onlyDay>\d{1,2})日|(?<weeks>(?:再?来週)の?)?(?<weekday>[日月火水木金土])曜日?)(?:の|は)?(?<what>予定|よてい|シフト)(?:は|って|を?教えて|ある|ある？)?[?？!！。]*$/;

const WEEKDAY_CHARS = "日月火水木金土";

export function parseScheduleQuestion(text: string, today: string): ScheduleQuestion | null {
  const t = text.normalize("NFKC").replace(/\s/g, "");
  const m = PATTERN.exec(t);
  if (!m) return null;
  const g = m.groups ?? {};
  const word = g["word"] ?? "";
  const shiftOnly = g["what"] === "シフト";
  const ask = (label: string, from: string, to: string) => ({ label, from, to, shiftOnly });
  const w = weekdayOf(today); // 0 が日曜
  switch (word) {
    case "今日":
    case "きょう":
    case "本日":
      return ask("今日", today, today);
    case "明日":
    case "あした":
    case "あす":
      return ask("明日", addDays(today, 1), addDays(today, 1));
    case "明後日":
    case "あさって":
      return ask("明後日", addDays(today, 2), addDays(today, 2));
    case "今週":
      // 週は月曜から日曜まで。今日から今週の日曜まで
      return ask("今週", today, addDays(today, (7 - w) % 7));
    case "来週": {
      const monday = addDays(today, (8 - w) % 7 || 7);
      return ask("来週", monday, addDays(monday, 6));
    }
    case "今月": {
      const [y, mo] = today.split("-").map(Number) as [number, number];
      const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, "0")}-01`;
      return ask("今月", today, addDays(next, -1));
    }
  }
  // 「土曜」「来週の土曜日」：その曜日の日（今日と同じ曜日なら今日）
  if (g["weekday"]) {
    const date = dateOfWeekday(today, WEEKDAY_CHARS.indexOf(g["weekday"]), g["weeks"] ?? "");
    return ask(formatJp(date), date, date);
  }
  // 「19日」：今月のその日。もう過ぎていれば来月
  if (g["onlyDay"]) {
    const d = Number(g["onlyDay"]);
    if (d < 1 || d > 31) return null;
    const [y, mo] = today.split("-").map(Number) as [number, number];
    const pick = (yy: number, mm: number) =>
      `${yy}-${String(mm).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    let date = pick(y, mo);
    if (d < Number(today.slice(8, 10))) date = mo === 12 ? pick(y + 1, 1) : pick(y, mo + 1);
    // 存在しない日（31日がない月など）は読まない
    if (addDays(addDays(date, 1), -1) !== date) return null;
    return ask(formatJp(date), date, date);
  }
  const month = Number(g["month"]);
  const day = Number(g["day"]);
  if (!month || !day || month > 12 || day > 31) return null;
  const year = Number(today.slice(0, 4));
  const make = (y: number) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  let date = make(year);
  // 存在しない日（2/30 など）は読まない
  if (addDays(addDays(date, 1), -1) !== date || Number(addDays(date, 0).slice(5, 7)) !== month) return null;
  // 2か月より前の日付なら、来年のこととみなす
  if (diffDays(date, today) > 60) date = make(year + 1);
  const label = `${month}/${day}`;
  return ask(label, date, date);
}
