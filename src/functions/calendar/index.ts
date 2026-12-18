// ③ カレンダー Lambda（仕様書 F-10）。GET /calendar/{token} で .ics を返す。担当E
// スマホのカレンダーが webcal の購読URLとして定期的に読みに来る。
// ログに購読URLの文字列（token）を出さないこと（知られると予定を見られてしまう）。
import { createDocClient, createDynamoEventStore, createDynamoUserStore } from "../../adapters/dynamodb.js";
import { buildIcs, utcStampFromJst } from "../../core/calendar.js";
import type { EventStore, UserStore } from "../../core/ports.js";
import { nowJst } from "../../shared/index.js";

export interface CalendarDeps {
  users: UserStore;
  events: EventStore;
  /** DTSTAMP に入れる UTC の時刻（"20261210T000000Z"） */
  stamp: string;
}

export interface CalendarResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
}

const NOT_FOUND: CalendarResult = {
  statusCode: 404,
  headers: { "content-type": "text/plain; charset=utf-8" },
  body: "not found",
};

/** パスの {token} から購読URLの文字列を取り出す（末尾の ".ics" は外す） */
export function tokenFromPath(raw: string | undefined): string {
  if (!raw) return "";
  return raw.endsWith(".ics") ? raw.slice(0, -".ics".length) : raw;
}

export async function serveCalendar(token: string, deps: CalendarDeps): Promise<CalendarResult> {
  if (token === "") return NOT_FOUND;
  const user = await deps.users.findByCalendarToken(token);
  // ブロックした人のカレンダーも見せない
  if (!user || user.blocked) return NOT_FOUND;
  const events = await deps.events.listByUser(user.userId);
  return {
    statusCode: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "max-age=900",
    },
    body: buildIcs(events, deps.stamp),
  };
}

let storesCache: Omit<CalendarDeps, "stamp"> | undefined;

function getStores(): Omit<CalendarDeps, "stamp"> {
  if (!storesCache) {
    const need = (name: string) => {
      const v = process.env[name];
      if (!v) throw new Error(`${name} がありません`);
      return v;
    };
    const db = createDocClient();
    storesCache = {
      events: createDynamoEventStore(db, need("EVENTS_TABLE")),
      users: createDynamoUserStore(db, need("STATE_TABLE")),
    };
  }
  return storesCache;
}

export async function handler(event: {
  pathParameters?: Record<string, string | undefined>;
}): Promise<CalendarResult> {
  const token = tokenFromPath(event.pathParameters?.["token"]);
  try {
    return await serveCalendar(token, { ...getStores(), stamp: utcStampFromJst(nowJst()) });
  } catch (e) {
    // 失敗はログに残し（購読URLの文字列やエラーの本文は出さない）、Lambda のエラーにしてアラームで知らせる（#30-6）
    storesCache = undefined;
    console.error("カレンダーを返せませんでした", e instanceof Error ? e.name : "unknown");
    throw new Error("カレンダーを返せませんでした");
  }
}
