// 空き時間の出し方（仕様書 F-09 と 3章「空き時間の出し方」）。担当：C
// 1日の時間帯（config.freeDayStart〜freeDayEnd）を config.slotMinutes ずつに分けて、
// 予定がまったく入っていないコマだけを「空き」とする。表示のときは続いた空きを1つにまとめる。
// 予定は「from の日の 0時からの分」の1本の時間軸にのせるので、日をまたぐ予定も次の日をふさぐ。
import { addDays, diffDays, fromMinutes, toMinutes, type ScheduleEvent } from "../shared/index.js";
import { defaultConfig, type ScheduleConfig } from "./config.js";

export interface FreeDay {
  date: string;
  slots: { start: string; end: string }[];
  /** 終わり未定の予定がある日は、その開始時刻（これより後は空き時間に含めない） */
  openEndFrom: string | null;
}

export interface FreeTimeResult {
  days: FreeDay[];
  /** 期間内の仮の予定の件数 */
  tentativeCount: number;
}

const DAY = 24 * 60;

interface Busy {
  start: number;
  end: number;
}

/** 期間（from〜to。両方の日を含む）の空き時間を出す */
export function findFreeTime(
  input: { from: string; to: string; events: ScheduleEvent[]; now?: { date: string; time: string } },
  config: ScheduleConfig = defaultConfig,
): FreeTimeResult {
  const { from, to, events, now } = input;
  const dayCount = diffDays(from, to) + 1;

  const busy: Busy[] = [];
  /** 日（from からの日数）→ その日の終わり未定の予定の一番早い開始（分） */
  const openEnd = new Map<number, number>();
  let tentativeCount = 0;

  for (const event of events) {
    if (event.status === "tentative") {
      // 仮の予定は空き時間をふさがない。期間に入っている件数だけ数える
      const lastDate = event.endDate ?? event.date;
      if (event.date <= to && lastDate >= from) tentativeCount++;
      continue;
    }
    const day = diffDays(from, event.date);
    const range = toBusy(event, day, config);
    busy.push(range);
    if (event.startTime !== null && event.endTime === null && event.endDate === null) {
      const start = toMinutes(event.startTime);
      const prev = openEnd.get(day);
      if (prev === undefined || start < prev) openEnd.set(day, start);
    }
  }

  const days: FreeDay[] = [];
  for (let i = 0; i < dayCount; i++) {
    const date = addDays(from, i);
    // 今日より前の日は出さない
    if (now && date < now.date) continue;
    const notBefore = now && date === now.date ? toMinutes(now.time) : 0;
    const open = openEnd.get(i);
    days.push({
      date,
      slots: freeSlots(i * DAY, busy, notBefore, config),
      openEndFrom: open === undefined ? null : fromMinutes(open),
    });
  }
  return { days, tentativeCount };
}

/** 1日分の空き時間。dayBase はその日の 0時（時間軸の分） */
function freeSlots(
  dayBase: number,
  busy: Busy[],
  notBefore: number,
  config: ScheduleConfig,
): { start: string; end: string }[] {
  const ranges: { start: number; end: number }[] = [];
  for (let t = config.freeDayStart; t < config.freeDayEnd; t += config.slotMinutes) {
    const end = Math.min(t + config.slotMinutes, config.freeDayEnd);
    // 今より前に始まるコマは空きにしない（今の時刻をコマの区切りに切り上げるのと同じ）
    if (t < notBefore) continue;
    const s = dayBase + t;
    const e = dayBase + end;
    // コマ全体が空いているときだけ空き
    if (busy.some((b) => b.start < e && s < b.end)) continue;
    const last = ranges[ranges.length - 1];
    if (last && last.end === t) last.end = end;
    else ranges.push({ start: t, end });
  }
  return ranges.map((r) => ({ start: showTime(r.start), end: showTime(r.end) }));
}

/** 24:00 は "00:00" ではなく "24:00" と出す */
function showTime(minutes: number): string {
  return minutes >= DAY ? "24:00" : fromMinutes(minutes);
}

/** 予定がふさぐ範囲。day は from からの日数 */
function toBusy(event: ScheduleEvent, day: number, config: ScheduleConfig): Busy {
  const base = day * DAY;
  const lastBase = event.endDate !== null ? (day + diffDays(event.date, event.endDate)) * DAY : base;
  const multiDay = lastBase > base;

  if (event.startTime === null) {
    if (event.vagueTime !== null && !multiDay) {
      const range = config.vagueRanges[event.vagueTime];
      return { start: base + range.start, end: base + range.end };
    }
    // 日付だけ・終日・何日もある日付だけの予定は、その日（期間）をまるごとふさぐ
    return { start: base, end: lastBase + DAY };
  }

  const start = base + toMinutes(event.startTime);
  // 終わり未定は、その日の終わりまでふさぐ（最後の日だけ分かるときは、その日の終わりまで）
  if (event.endTime === null) return { start, end: lastBase + DAY };
  let end = lastBase + toMinutes(event.endTime);
  // 日をまたぐ予定（22:00〜5:00）は次の日に終わる
  if (end < start) end += DAY;
  return { start, end };
}
