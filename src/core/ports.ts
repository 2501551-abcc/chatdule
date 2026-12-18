// core（ロジック）が外の世界を使うときの「差し込み口」。
// 本物（Claude API・LINE・DynamoDB）も見本（fake・memory）も、この形さえ守れば差し替えられる。
import type {
  AiAdjustment,
  AiContextEvent,
  AiReadResult,
  AiShiftTableResult,
  BotUser,
  GroupInfo,
  ProposalCandidate,
  ScheduleEvent,
  Workplace,
} from "../shared/index.js";
import type { ScheduleConfig } from "./config.js";

/** シフト表のファイル（画像・PDF） */
export interface ContentFile {
  data: Uint8Array;
  /** "image/png" "image/jpeg" "application/pdf" など */
  mediaType: string;
}

export interface AiReader {
  /** 発言を読み取る（Claude Haiku）。today は「明日」などの基準日 */
  readMessage(input: {
    text: string;
    today: string;
    upcomingEvents: AiContextEvent[];
    /** グループで今出ている日時の提案（Issue #7）。「15か16」などの数字だけの時刻を、この日の時刻として読む */
    openProposal?: ProposalCandidate[];
  }): Promise<AiReadResult>;
  /** シフト表の画像・PDF を読み取る（Claude Sonnet）。本人の分だけ */
  readShiftTable(input: {
    file: ContentFile;
    nameOnShiftTable: string;
    today: string;
  }): Promise<AiShiftTableResult>;
  /** かぶった2つの予定の調整案と文面を作る（Claude Sonnet。F-08）。fixed は動かせない方（F-14） */
  suggestAdjustment(input: { movable: ScheduleEvent; fixed: ScheduleEvent }): Promise<AiAdjustment>;
}

export interface EventStore {
  listByUser(userId: string): Promise<ScheduleEvent[]>;
  get(eventId: string): Promise<ScheduleEvent | null>;
  save(event: ScheduleEvent): Promise<void>;
  remove(eventId: string): Promise<void>;
}

/** 利用者・バイト先・グループの保存場所 */
export interface UserStore {
  getUser(userId: string): Promise<BotUser | null>;
  saveUser(user: BotUser): Promise<void>;
  /** 購読URLの文字列から利用者を探す（③ カレンダー） */
  findByCalendarToken(token: string): Promise<BotUser | null>;
  listWorkplaces(userId: string): Promise<Workplace[]>;
  saveWorkplace(workplace: Workplace): Promise<void>;
  removeWorkplace(userId: string, workplaceId: string): Promise<void>;
  /** 利用者を見かけたグループ（初期設定でバイト先のグループを選ぶため） */
  addUserGroup(userId: string, groupId: string): Promise<void>;
  listUserGroups(userId: string): Promise<string[]>;
  getGroup(groupId: string): Promise<GroupInfo | null>;
  saveGroup(group: GroupInfo): Promise<void>;
}

/**
 * 決まった時間だけ置いておく値（確認待ち・発言の ID・交代の見張りなど）。
 * 値の形は使う側がスキーマで検査する。
 */
export interface TempStore {
  put(key: string, value: unknown, ttlSeconds: number): Promise<void>;
  get(key: string): Promise<unknown>;
  /** 読むと同時に消す */
  take(key: string): Promise<unknown>;
  remove(key: string): Promise<void>;
}

/** ボタン。data は postback、uri は LIFF などを開く、text はその言葉を利用者の発言として送る */
export type MessageAction =
  /** displayText はボタンを押したときにトークに出る文（なければ label） */
  | { label: string; data: string; displayText?: string }
  | { label: string; uri: string }
  | { label: string; text: string };

/** Flex Message の中身（LINE の決まった JSON の形）。core では組み立てるだけで、中身は adapters が送る */
export type FlexContainer = { type: "bubble" | "carousel" } & Record<string, unknown>;

/**
 * LINE へ送るメッセージ。ボタンは quickReply で表す。
 * flex があればカードの形で送る。そのとき text は通知やトーク一覧に出る短い文（altText）になる。
 */
export interface OutgoingMessage {
  text: string;
  quickReply?: MessageAction[];
  flex?: FlexContainer;
  /** ボタンをカードの中に置いた（カードを送れたときは quickReply を出さない） */
  buttonsInCard?: boolean;
}

export interface Messenger {
  /** 応答メッセージ（無料） */
  reply(replyToken: string, messages: OutgoingMessage[]): Promise<void>;
  /**
   * プッシュメッセージ（月の通数に数えられる）。
   * retryKey（UUID）を付けると、同じキーで2回目に送ったものは LINE が送らない（処理のやり直しで二重に届かない）
   */
  push(userId: string, messages: OutgoingMessage[], opts?: { retryKey?: string }): Promise<void>;
  /** 送られた画像・ファイルの中身 */
  getContent(messageId: string): Promise<ContentFile>;
  /** その人がグループのメンバーか（F-13。登録のたびに確かめる） */
  isGroupMember(groupId: string, userId: string): Promise<boolean>;
  /** グループの名前 */
  getGroupName(groupId: string): Promise<string>;
  /** グループの人数（F-20。分からなければ null） */
  getGroupMemberCount(groupId: string): Promise<number | null>;
}

export interface Deps {
  ai: AiReader;
  events: EventStore;
  users: UserStore;
  temp: TempStore;
  messenger: Messenger;
  /** 日本時間の今（テストで固定できるように外から渡す） */
  now: () => { date: string; time: string };
  newId: () => string;
  config: ScheduleConfig;
  /** LIFF の ID（なければ LIFF のボタンの代わりにトークで案内する） */
  liffId: string | null;
}
