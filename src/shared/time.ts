// 日時の扱いはこのファイルの関数だけで行う（日本時間のずれを防ぐため）。
// 日付は "2026-12-09"、時刻は "11:00" の文字列で持つ。すべて日本時間（JST）。

/** "2026-12-09" の形かどうか */
export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** "11:00" の形かどうか（24時間表記） */
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "11:30" → 690（0時からの分） */
export function toMinutes(time: string): number {
  if (!TIME_PATTERN.test(time)) throw new Error(`時刻の形が正しくありません: ${time}`);
  const [h, m] = time.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/** 690 → "11:30" */
export function fromMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** 日付に日数を足す。"2026-12-31" + 1 → "2027-01-01" */
export function addDays(date: string, days: number): string {
  if (!DATE_PATTERN.test(date)) throw new Error(`日付の形が正しくありません: ${date}`);
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 2つの日付の差（日数）。b - a */
export function diffDays(a: string, b: string): number {
  const ms = new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime();
  return Math.round(ms / 86_400_000);
}

/** 日本時間の「今日」 */
export function todayJst(now: Date = new Date()): string {
  return new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"] as const;

/** "2026-11-21" と "11:00" → "11/21(土) 11:00"（時刻がなければ日付だけ） */
export function formatJp(date: string, time: string | null = null): string {
  const d = new Date(`${date}T00:00:00Z`);
  const head = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${WEEKDAYS[d.getUTCDay()]})`;
  return time ? `${head} ${time}` : head;
}

/** 今の時刻（1970年からの秒）。DynamoDB の TTL（自動で消す時刻）に使う */
export function nowEpochSeconds(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 1000);
}

/** 日本時間の「今」。日付と時刻（"2026-12-09" と "11:00"） */
export function nowJst(now: Date = new Date()): { date: string; time: string } {
  const iso = new Date(now.getTime() + 9 * 3_600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

/** 曜日の番号（0＝日曜 … 6＝土曜） */
export function weekdayOf(date: string): number {
  if (!DATE_PATTERN.test(date)) throw new Error(`日付の形が正しくありません: ${date}`);
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** 曜日の漢字1文字（"土" など） */
export function weekdayJp(date: string): string {
  return WEEKDAYS[weekdayOf(date)] ?? "";
}

/** 1970年からの秒 → 日本時間の日付と時刻 */
export function fromEpochSeconds(seconds: number): { date: string; time: string } {
  return nowJst(new Date(seconds * 1000));
}

/** 日本時間の日付と時刻 → 1970年からの秒 */
export function toEpochSeconds(date: string, time: string = "00:00"): number {
  if (!DATE_PATTERN.test(date)) throw new Error(`日付の形が正しくありません: ${date}`);
  return Math.floor(new Date(`${date}T${time}:00+09:00`).getTime() / 1000);
}
