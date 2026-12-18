// かぶり判定（仕様書 F-07 と 3章「かぶりの判定ルール」）。担当：C
// 予定はすべて「基準の日（target の日付）の 0時からの分」の1本の時間軸にのせて比べる。
// こうすると、日をまたぐ予定（夜勤 22:00〜翌5:00 など）も、そのまま次の日の予定と比べられる。
// 移動時間と場所は判定に使わない（場所は「同じ予定」の見分けにだけ使う）。
import { addDays, diffDays, toMinutes, type ScheduleEvent } from "../shared/index.js";
import { defaultConfig, type ScheduleConfig } from "./config.js";

export type ClashKind = "certain" | "maybe" | "shortGap" | "same";

export interface Clash {
  kind: ClashKind;
  with: ScheduleEvent;
  /** shortGap のときの間の分数 */
  gapMinutes?: number;
  /** shortGap のとき、どちらが先か */
  order?: "targetFirst" | "otherFirst";
}

const DAY = 24 * 60;

/**
 * 時間軸の上での予定の形。
 * - exact: 始まりも終わりも分かる（何日もある予定・日をまたぐ予定もここ）
 * - period: 何日もある「日付だけ」の予定（旅行など）。期間に入るものは確実なかぶり
 * - openEnd: 終わり未定。start だけ意味がある
 * - fuzzy: あいまいな時刻・1日だけの「日付だけ」の予定。重なっても「かぶるかも」
 */
type Span =
  | { type: "exact"; start: number; end: number }
  | { type: "period"; start: number; end: number }
  | { type: "openEnd"; start: number }
  | { type: "fuzzy"; start: number; end: number };

/** 新しい予定が、登録済みの予定とかぶっていないか調べる。相手1件につき、かぶりは1つまで */
export function findClashes(
  target: ScheduleEvent,
  existing: ScheduleEvent[],
  config: ScheduleConfig = defaultConfig,
): Clash[] {
  const base = target.date;
  const targetSpan = toSpan(target, base, config);
  const clashes: Clash[] = [];
  for (const other of existing) {
    if (other.eventId === target.eventId) continue;
    // 仮の予定どうしは知らせない。確定の予定にとって、仮の予定は比べる相手にしない。
    // （target が仮でも確定でも、相手が仮なら比べない）
    if (other.status === "tentative") continue;
    const clash = judge(target, targetSpan, other, toSpan(other, base, config), config);
    if (clash) clashes.push(clash);
  }
  return clashes;
}

/** 優先順：同じ予定 > 確実 > かぶるかも > 間が短い */
function judge(
  target: ScheduleEvent,
  a: Span,
  other: ScheduleEvent,
  b: Span,
  config: ScheduleConfig,
): Clash | null {
  const sameStart =
    target.startTime !== null && target.date === other.date && target.startTime === other.startTime;
  if (sameStart && isSameEvent(target, other)) return { kind: "same", with: other };
  if (sameStart || isCertain(a, b)) return { kind: "certain", with: other };
  if (isMaybe(a, b) || openEndMaybe(a, b, config)) return { kind: "maybe", with: other };
  return shortGap(a, b, other, config);
}

/**
 * 終わりの日。endDate がなくても、終わりが始まりより前の時刻（22:00〜5:00 の夜勤）なら次の日（#22）。
 * シフト表は endDate に次の日を入れ、トークから入れた予定は endDate が null のことがあるため。
 */
function lastDayOf(e: ScheduleEvent): string {
  if (e.endDate) return e.endDate;
  if (e.startTime && e.endTime && e.endTime <= e.startTime) return addDays(e.date, 1);
  return e.date;
}

/** 同じ予定かどうか（同じ日・同じ開始時刻であることは呼ぶ側で確かめている） */
function isSameEvent(a: ScheduleEvent, b: ScheduleEvent): boolean {
  if (a.kind !== b.kind) return false;
  // シフトどうしで、開始も終了も同じなら同じシフト（呼ぶ側でだまってまとめる）
  if (a.kind === "shift" && a.endTime === b.endTime && lastDayOf(a) === lastDayOf(b)) return true;
  if (a.title === b.title || a.title.includes(b.title) || b.title.includes(a.title)) return true;
  return a.place !== null && b.place !== null && a.place === b.place;
}

function isCertain(a: Span, b: Span): boolean {
  if (a.type === "fuzzy" && b.type === "fuzzy") return false;
  // 何日もある予定は、期間に少しでも入っていれば確実
  if (a.type === "period") return touches(a, b);
  if (b.type === "period") return touches(b, a);
  // 終わり未定は「開始が相手の時間内か」だけ見る
  if (a.type === "openEnd" && b.type === "exact") return inside(a.start, b);
  if (b.type === "openEnd" && a.type === "exact") return inside(b.start, a);
  if (a.type === "exact" && b.type === "exact") return overlaps(a, b);
  return false;
}

function isMaybe(a: Span, b: Span): boolean {
  if (a.type === "fuzzy") return touches(a, b);
  if (b.type === "fuzzy") return touches(b, a);
  return false;
}

/**
 * 前の予定の終わりが未定で、後の予定がその開始から少しの間（config.openEndMaybeMinutes 未満）に始まる
 * （例：21:00〜終わり未定のバイトと、22:00の待ち合わせ）。終わるか分からないので「かぶるかも」とする。
 * （v1.14。それまでは「かぶりとはしない」だった）
 */
function openEndMaybe(a: Span, b: Span, config: ScheduleConfig): boolean {
  const [first, second] = a.start <= b.start ? [a, b] : [b, a];
  if (first.type !== "openEnd" || second.type === "period") return false;
  const after = second.start - first.start;
  return after > 0 && after < config.openEndMaybeMinutes;
}

function shortGap(a: Span, b: Span, other: ScheduleEvent, config: ScheduleConfig): Clash | null {
  // 前の予定の終わりと、後の予定の始まりが分かるときだけ。後の予定は終わり未定でもよい
  // （「23時15分から銭湯」のような終わり未定の予定でも、前の予定との間は分かる。実機テスト 1-12）。
  // 前の予定の終わりが分からないときは出さない
  const gapOf = (first: Span, second: Span): number | null =>
    first.type === "exact" &&
    (second.type === "exact" || second.type === "openEnd") &&
    first.end <= second.start
      ? second.start - first.end
      : null;
  const afterTarget = gapOf(a, b);
  const beforeTarget = gapOf(b, a);
  const targetFirst = afterTarget !== null;
  const gap = afterTarget ?? beforeTarget;
  if (gap === null || gap >= config.shortGapMinutes) return null;
  return {
    kind: "shortGap",
    with: other,
    gapMinutes: gap,
    order: targetFirst ? "targetFirst" : "otherFirst",
  };
}

/** 1分でも重なるか。終了と次の開始が同じなら重ならない */
function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

function inside(t: number, range: { start: number; end: number }): boolean {
  return t >= range.start && t < range.end;
}

/** 範囲 range に、相手 s が少しでも入っているか（終わり未定は開始時刻だけで見る） */
function touches(range: { start: number; end: number }, s: Span): boolean {
  return s.type === "openEnd" ? inside(s.start, range) : overlaps(range, s);
}

/** 予定を基準の日からの分の時間軸にのせる */
function toSpan(event: ScheduleEvent, base: string, config: ScheduleConfig): Span {
  const day = diffDays(base, event.date) * DAY;
  const lastDay = event.endDate !== null ? diffDays(base, event.endDate) * DAY : day;
  const multiDay = lastDay > day;

  if (event.startTime === null) {
    // 何日もある日付だけの予定（旅行など）は、期間をまるごと使う
    if (multiDay) return { type: "period", start: day, end: lastDay + DAY };
    if (event.vagueTime !== null) {
      const range = config.vagueRanges[event.vagueTime];
      return { type: "fuzzy", start: day + range.start, end: day + range.end };
    }
    // 日付だけ・終日
    return { type: "fuzzy", start: day, end: day + DAY };
  }

  const start = day + toMinutes(event.startTime);
  if (event.endTime === null) {
    // 最後の日だけ分かっているときは、その日の終わりまでとみなす
    if (multiDay) return { type: "exact", start, end: lastDay + DAY };
    return { type: "openEnd", start };
  }
  let end = lastDay + toMinutes(event.endTime);
  // 日をまたぐ予定（22:00〜5:00 で endDate がない）は次の日に終わる
  if (end < start) end += DAY;
  return { type: "exact", start, end };
}
