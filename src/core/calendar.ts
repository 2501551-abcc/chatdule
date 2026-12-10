// F-10 カレンダー反映。予定を iCalendar（.ics）の文字列にする。担当E
// 確定の予定だけを入れる（仮の予定は入れない）。時刻はすべて日本時間（Asia/Tokyo）。
import { addDays, diffDays, fromMinutes, toMinutes } from "../shared/index.js";
import type { ScheduleEvent } from "../shared/index.js";

const CALENDAR_NAME = "予定かぶり防止bot";
const TZID = "Asia/Tokyo";
const CRLF = "\r\n";
/** 1行の長さの上限（バイト数。RFC 5545） */
const MAX_LINE_OCTETS = 75;

const VAGUE_LABELS: Record<NonNullable<ScheduleEvent["vagueTime"]>, string> = {
  morning: "朝",
  noon: "昼",
  afternoon: "午後",
  evening: "夕方",
  night: "夜",
};

/** 文字の中の \ ; , 改行 を iCalendar の書き方にする */
export function escapeText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** 75バイトを超える行を折り返す（続きの行は空白1つで始める）。日本語の文字の途中では切らない */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = "";
  let octets = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, "utf8");
    // 2行目からは先頭の空白1つ分も数える
    if (octets + size > MAX_LINE_OCTETS) {
      parts.push(current);
      current = " ";
      octets = 1;
    }
    current += ch;
    octets += size;
  }
  parts.push(current);
  return parts.join(CRLF);
}

/** "2026-11-21" → "20261121" */
function icsDate(date: string): string {
  return date.replace(/-/g, "");
}

/** "2026-11-21" と "11:00" → "20261121T110000" */
function icsDateTime(date: string, time: string): string {
  return `${icsDate(date)}T${time.replace(":", "")}00`;
}

/**
 * 日本時間の「今」→ DTSTAMP に使う UTC の形（"20261210T000000Z"）。
 * 日本時間は UTC より 9 時間進んでいるので、9 時間戻す。
 */
export function utcStampFromJst(now: { date: string; time: string }): string {
  let minutes = toMinutes(now.time) - 9 * 60;
  let date = now.date;
  if (minutes < 0) {
    minutes += 24 * 60;
    date = addDays(date, -1);
  }
  return `${icsDateTime(date, fromMinutes(minutes))}Z`;
}

/** 終日として入れるか（日付だけ・あいまいな時刻・何日もある予定） */
function isAllDay(event: ScheduleEvent): boolean {
  if (event.startTime === null) return true;
  if (event.endDate === null || event.endDate === event.date) return false;
  // 終わりの時刻が分からないまま日をまたぐ予定、3日以上ある予定は終日にする
  if (event.endTime === null) return true;
  return diffDays(event.date, event.endDate) >= 2;
}

function eventLines(event: ScheduleEvent, stamp: string): string[] {
  const lines = ["BEGIN:VEVENT", `UID:${event.eventId}@chatdule`, `DTSTAMP:${stamp}`];
  let title = event.title;

  if (isAllDay(event)) {
    // 終わりの日は「最後の日の次の日」を書く決まり
    const lastDay = event.endDate ?? event.date;
    lines.push(`DTSTART;VALUE=DATE:${icsDate(event.date)}`);
    lines.push(`DTEND;VALUE=DATE:${icsDate(addDays(lastDay, 1))}`);
    if (event.startTime === null && event.vagueTime !== null) {
      title += `（${VAGUE_LABELS[event.vagueTime]}）`;
    }
  } else if (event.startTime !== null) {
    lines.push(`DTSTART;TZID=${TZID}:${icsDateTime(event.date, event.startTime)}`);
    if (event.endTime === null) {
      // 終わり未定：始まりだけ入れる
      title += "（終わり未定）";
    } else {
      const endDay =
        event.endDate ??
        (toMinutes(event.endTime) < toMinutes(event.startTime) ? addDays(event.date, 1) : event.date);
      lines.push(`DTEND;TZID=${TZID}:${icsDateTime(endDay, event.endTime)}`);
    }
  }

  lines.push(`SUMMARY:${escapeText(title)}`);
  if (event.place !== null && event.place !== "") lines.push(`LOCATION:${escapeText(event.place)}`);
  lines.push("END:VEVENT");
  return lines;
}

function sortKey(event: ScheduleEvent): string {
  return `${event.date} ${event.startTime ?? ""} ${event.eventId}`;
}

/**
 * 予定の一覧を .ics の文字列にする（F-10）。
 * stamp は DTSTAMP に入れる UTC の時刻（"20261210T000000Z"）。utcStampFromJst で作る。
 */
export function buildIcs(events: ScheduleEvent[], stamp: string): string {
  const confirmed = events
    .filter((event) => event.status === "confirmed")
    .sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Chatdule//LINE Schedule Bot//JA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(CALENDAR_NAME)}`,
    `X-WR-TIMEZONE:${TZID}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
    "BEGIN:VTIMEZONE",
    `TZID:${TZID}`,
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0900",
    "TZOFFSETTO:+0900",
    "TZNAME:JST",
    "END:STANDARD",
    "END:VTIMEZONE",
    ...confirmed.flatMap((event) => eventLines(event, stamp)),
    "END:VCALENDAR",
  ];
  return lines.map(foldLine).join(CRLF) + CRLF;
}
