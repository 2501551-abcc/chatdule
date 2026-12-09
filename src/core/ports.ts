// core（ロジック）が外の世界を使うときの「差し込み口」。
// 本物（Claude API・LINE・DynamoDB）も見本（fake）も、この形さえ守れば差し替えられる。
import type { AiReadResult, AiShiftTableResult, ScheduleEvent } from "../shared/index.js";

export interface AiReader {
  /** 発言を読み取る（Claude Haiku）。today は「明日」などの基準日 */
  readMessage(input: { text: string; today: string; upcomingEvents: ScheduleEvent[] }): Promise<AiReadResult>;
  /** シフト表の画像を読み取る（Claude Sonnet） */
  readShiftTable(input: {
    image: Uint8Array;
    nameOnShiftTable: string;
    today: string;
  }): Promise<AiShiftTableResult>;
}

export interface EventStore {
  listByUser(userId: string): Promise<ScheduleEvent[]>;
  save(event: ScheduleEvent): Promise<void>;
  remove(eventId: string): Promise<void>;
}

/** LINE へ送るメッセージ。ボタンは quickReply で表す */
export interface OutgoingMessage {
  text: string;
  quickReply?: { label: string; data: string }[];
}

export interface Messenger {
  /** 応答メッセージ（無料） */
  reply(replyToken: string, messages: OutgoingMessage[]): Promise<void>;
  /** プッシュメッセージ（月の通数に数えられる） */
  push(userId: string, messages: OutgoingMessage[]): Promise<void>;
}

/** 確認待ちの予定（M-03 で［はい］が押されるまで置いておく） */
export interface PendingStore {
  put(pendingId: string, event: ScheduleEvent): Promise<void>;
  take(pendingId: string): Promise<ScheduleEvent | null>;
}

export interface Deps {
  ai: AiReader;
  events: EventStore;
  messenger: Messenger;
  pending: PendingStore;
  /** 日本時間の今日（テストで固定できるように外から渡す） */
  today: () => string;
  newId: () => string;
}
