// かぶり判定（仕様書 F-07 と 3章「かぶりの判定ルール」）。担当：C
// ここでは「時刻が分かる予定どうしの確実なかぶり」だけ作ってある。
// TODO（担当C）: 終わり未定・あいまいな時刻・日付だけ・何日もある・間が短い・同じ予定 のルールを足す。
//   ルールを1つ足すたびに clash.test.ts にテストを足すこと。
import { toMinutes, type ScheduleEvent } from "../shared/index.js";

export type ClashKind = "certain" | "maybe" | "shortGap" | "same";

export interface Clash {
  kind: ClashKind;
  with: ScheduleEvent;
}

/** 新しい予定が、登録済みの予定とかぶっていないか調べる */
export function findClashes(target: ScheduleEvent, existing: ScheduleEvent[]): Clash[] {
  const clashes: Clash[] = [];
  for (const other of existing) {
    if (other.eventId === target.eventId) continue;
    if (other.date !== target.date) continue;
    // 仮の予定どうしは知らせない
    if (other.status === "tentative" && target.status === "tentative") continue;
    if (isCertainOverlap(target, other)) clashes.push({ kind: "certain", with: other });
  }
  return clashes;
}

function isCertainOverlap(a: ScheduleEvent, b: ScheduleEvent): boolean {
  if (!a.startTime || !b.startTime) return false;
  // 開始時刻が同じなら確実なかぶり
  if (a.startTime === b.startTime) return true;
  const aStart = toMinutes(a.startTime);
  const bStart = toMinutes(b.startTime);
  // 終わり未定の予定は「開始時刻が相手の時間帯に入っているか」だけ見る
  const inside = (t: number, e: ScheduleEvent) =>
    e.endTime !== null && e.startTime !== null && t >= toMinutes(e.startTime) && t < toMinutes(e.endTime);
  if (a.endTime && b.endTime) {
    // 1分でも重なれば確実。終了時刻と次の開始時刻が同じなら重ならない
    return aStart < toMinutes(b.endTime) && bStart < toMinutes(a.endTime);
  }
  return inside(aStart, b) || inside(bStart, a);
}
