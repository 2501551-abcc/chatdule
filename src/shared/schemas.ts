// データの形はすべてここで決める。ほかのファイルで同じ形を作り直さないこと。
// 型（TypeScript）は z.infer で自動で作られるので、形を変えるときはこのファイルだけ直す。
// 名前の対応は AGENTS.md の「用語の対応表」を見る。
import { z } from "zod";
import { DATE_PATTERN, TIME_PATTERN } from "./time.js";

export const dateString = z.string().regex(DATE_PATTERN, "日付は 2026-12-09 の形");
export const timeString = z.string().regex(TIME_PATTERN, "時刻は 11:00 の形");

/** 予定の種類。shift＝シフト、play＝遊び、other＝その他（仕様書 F-14） */
export const eventKind = z.enum(["shift", "play", "other"]);
/** confirmed＝確定の予定、tentative＝仮の予定（仕様書 F-19） */
export const eventStatus = z.enum(["confirmed", "tentative"]);
/** あいまいな時刻（仕様書 3章 かぶりの判定ルールの対応表） */
export const vagueTime = z.enum(["morning", "noon", "afternoon", "evening", "night"]);
/** 予定がどこから来たか */
export const eventSource = z.object({
  type: z.enum(["group", "direct", "shiftTable", "manual"]),
  groupId: z.string().nullable(),
  messageId: z.string().nullable(),
});

/** 予定（シフトも予定の1つとして扱う） */
export const scheduleEvent = z.object({
  eventId: z.string().min(1),
  userId: z.string().min(1),
  title: z.string().min(1),
  kind: eventKind,
  status: eventStatus,
  date: dateString,
  /** null＝日付だけの予定・終日 */
  startTime: timeString.nullable(),
  /** null＝終わり未定 */
  endTime: timeString.nullable(),
  /** 何日もある予定・日をまたぐ予定の最後の日。1日だけなら null */
  endDate: dateString.nullable(),
  vagueTime: vagueTime.nullable(),
  place: z.string().nullable(),
  workplaceId: z.string().nullable(),
  source: eventSource,
});

/** 利用者（Botを友だち追加している人） */
export const botUser = z.object({
  userId: z.string().min(1),
  displayName: z.string(),
  calendarToken: z.string().min(1),
  blocked: z.boolean(),
});

/** バイト先 */
export const workplace = z.object({
  workplaceId: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  /** シフト表に書かれる自分の名前 */
  nameOnShiftTable: z.string().min(1),
  groupId: z.string().nullable(),
});

/** AIが発言を読み取った結果（Claude API はこの形の JSON だけを返す） */
export const aiReadResult = z.object({
  /** 発言の種類 */
  intent: z.enum([
    "planDecided", // 予定が決まった
    "planProposed", // 日時の提案（F-23）
    "swapRequest", // 交代の依頼
    "change", // 変更
    "cancel", // 中止
    "freeTimeQuestion", // 空き時間の質問
    "none", // どれでもない
  ]),
  events: z.array(
    z.object({
      title: z.string(),
      kind: eventKind,
      date: dateString.nullable(),
      startTime: timeString.nullable(),
      endTime: timeString.nullable(),
      endDate: dateString.nullable(),
      vagueTime: vagueTime.nullable(),
      place: z.string().nullable(),
    }),
  ),
});

/** シフト表を読み取った結果 */
export const aiShiftTableResult = z.object({
  shifts: z.array(z.object({ date: dateString, startTime: timeString, endTime: timeString })),
});

/**
 * LINE から届く Webhook の本文（受付 Lambda で使う分だけ検査する）。
 * 1つ1つのイベントの中身は ② 処理 Lambda で扱うので、ここでは webhookEventId だけ確かめて残りはそのまま通す。
 */
export const lineWebhookBody = z.object({
  destination: z.string().optional(),
  events: z.array(z.object({ webhookEventId: z.string().min(1) }).passthrough()),
});

/**
 * LINE のイベント1つ（② 処理 Lambda で使う分だけ検査する）。知らない項目はそのまま通す。
 * グループの発言・画像・送信取消などを扱うときは、ここに項目を足す（担当B と相談）。
 */
export const lineEvent = z
  .object({
    type: z.string(),
    webhookEventId: z.string().optional(),
    replyToken: z.string().optional(),
    source: z
      .object({
        type: z.enum(["user", "group", "room"]),
        userId: z.string().optional(),
        groupId: z.string().optional(),
      })
      .passthrough(),
    message: z.object({ type: z.string(), text: z.string().optional() }).passthrough().optional(),
    postback: z.object({ data: z.string() }).passthrough().optional(),
  })
  .passthrough();

export type EventKind = z.infer<typeof eventKind>;
export type EventStatus = z.infer<typeof eventStatus>;
export type ScheduleEvent = z.infer<typeof scheduleEvent>;
export type BotUser = z.infer<typeof botUser>;
export type Workplace = z.infer<typeof workplace>;
export type AiReadResult = z.infer<typeof aiReadResult>;
export type AiShiftTableResult = z.infer<typeof aiShiftTableResult>;
export type LineWebhookBody = z.infer<typeof lineWebhookBody>;
export type LineEvent = z.infer<typeof lineEvent>;
