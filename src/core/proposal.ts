// 提案の段階のお知らせ（仕様書 F-23・M-23）。登録はしない。担当：C
// 日時の提案や交代の依頼が出たら、その時刻の前後（2時間以内）の予定を本人に知らせる。
import { toMinutes, type ScheduleEvent } from "../shared/index.js";
import type { ScheduleConfig } from "./config.js";
import { durationText, spanText } from "./messages.js";

export interface Candidate {
  date: string;
  /** 時刻がない提案（「土曜どう？」）は null */
  startTime: string | null;
}

/**
 * 1つの候補について、知らせる文を作る。知らせることがなければ空の配列。
 * events は確定した予定だけを渡す。
 */
export function proposalLines(c: Candidate, events: ScheduleEvent[], config: ScheduleConfig): string[] {
  const sameDay = events
    .filter((e) => e.status === "confirmed" && e.date === c.date)
    .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  if (c.startTime === null) {
    // 時刻がない提案：その日の予定を知らせる
    return sameDay.map((e) => `その日は${spanText(e)}に${e.title}があります。`);
  }
  const t = toMinutes(c.startTime);
  const win = config.proposalWindowMinutes;
  const lines: string[] = [];
  for (const e of sameDay) {
    if (!e.startTime) continue;
    const s = toMinutes(e.startTime);
    const end = e.endTime ? toMinutes(e.endTime) + (e.endTime <= e.startTime ? 1440 : 0) : null;
    if (s === t || (end !== null && s <= t && t < end)) {
      lines.push(`その時間は${spanText(e)}に${e.title}が入っています（かぶっています）。`);
    } else if (end !== null && end <= t && t - end <= win) {
      lines.push(`${spanText(e)}に${e.title}があり、終わってから${durationText(t - end)}あきます。`);
    } else if (end === null && s < t && t - s <= win) {
      lines.push(`${e.startTime}の${e.title}（終わり未定）の開始から${durationText(t - s)}後です。`);
    } else if (s > t && s - t <= win) {
      lines.push(
        `${e.startTime}から${e.title}があります。${c.startTime}から${durationText(s - t)}あります。`,
      );
    }
  }
  return lines;
}
