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

/** AI に渡す「これからの予定」（グループの発言を読むときは、そのグループから登録した予定だけ） */
export const aiContextEvent = z.object({
  /** どの予定の話かを AI に答えてもらうための目印（グループの予定は元の発言の ID） */
  ref: z.string(),
  title: z.string(),
  kind: eventKind,
  date: dateString,
  startTime: timeString.nullable(),
  endTime: timeString.nullable(),
  place: z.string().nullable(),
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
    "addDetail", // 決まった予定に、後から場所や時刻を書き足す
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
  /** change・cancel・addDetail のとき、どの予定の話か（aiContextEvent の ref）。分からなければ null */
  targetRef: z.string().nullable(),
  /** freeTimeQuestion のとき、聞かれている期間。分からなければ null */
  freeTimeRange: z.object({ from: dateString, to: dateString, label: z.string() }).nullable(),
});

/** 調整案と文面（F-08。Claude Sonnet が作る） */
export const aiAdjustment = z.object({
  /** 調整案（例：「14時からにずらせないか聞く」） */
  proposal: z.string(),
  /** 相手に送る文面の候補 */
  drafts: z.array(z.string()),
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
        roomId: z.string().optional(),
      })
      .passthrough(),
    message: z
      .object({
        id: z.string().optional(),
        type: z.string(),
        text: z.string().optional(),
        /** リプライのときの引用元の発言 ID */
        quotedMessageId: z.string().optional(),
        /** メンション（isSelf が true なら Bot へのメンション） */
        mention: z
          .object({
            mentionees: z.array(
              z
                .object({ index: z.number(), length: z.number(), isSelf: z.boolean().optional() })
                .passthrough(),
            ),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
    postback: z.object({ data: z.string() }).passthrough().optional(),
    /** 送信取消 */
    unsend: z.object({ messageId: z.string() }).optional(),
    /** メンバーの退出 */
    left: z
      .object({ members: z.array(z.object({ userId: z.string().optional() }).passthrough()) })
      .optional(),
  })
  .passthrough();

/** Bot を追加したグループ */
export const groupInfo = z.object({
  groupId: z.string().min(1),
  name: z.string(),
  /** このグループで見かけた利用者（登録の前に、毎回メンバーかどうか LINE に確かめる：F-13） */
  userIds: z.array(z.string()),
  /** Bot がグループから外されたら false（F-17） */
  active: z.boolean(),
});

/**
 * ボタンが押されるのを待っている操作。ボタンの data は「pendingId:何番目のボタンか」。
 * 押されたら取り出して消す（2回押されても1回だけ動く）。
 */
export const pendingAction = z.discriminatedUnion("type", [
  /** M-03 予定の確認［はい］［いいえ］ */
  z.object({ type: z.literal("confirmEvent"), event: scheduleEvent }),
  /** M-03c シフトのバイト先の確認［{バイト先}で登録］…［バイト先なしで登録］［登録しない］ */
  z.object({
    type: z.literal("confirmShiftAt"),
    event: scheduleEvent,
    workplaceIds: z.array(z.string()),
  }),
  /** M-16 シフト表の確認［登録する］［やめる］ */
  z.object({ type: z.literal("confirmShifts"), events: z.array(scheduleEvent) }),
  /** M-18 どのバイト先のシフト表か［バイト先1］［バイト先2］… */
  z.object({
    type: z.literal("chooseWorkplace"),
    messageId: z.string(),
    workplaceIds: z.array(z.string()),
  }),
  /** M-17 交代の確認（引き受け）［はい］［いいえ］。依頼した人のシフトがあれば、登録後に M-19 を送る */
  z.object({
    type: z.literal("confirmSwap"),
    event: scheduleEvent,
    requester: z.object({ userId: z.string(), eventId: z.string() }).nullable(),
  }),
  /** M-19 交代の確認（依頼側）［外す］［外さない］ */
  z.object({ type: z.literal("removeShift"), eventId: z.string() }),
  /** M-24 同じ予定の確認［同じ］［別の予定］ */
  z.object({ type: z.literal("sameEvent"), keepEventId: z.string(), dropEventId: z.string() }),
  /** M-14 仮の予定のかぶり［参加する］［参加しない］ */
  z.object({ type: z.literal("joinTentative"), eventId: z.string() }),
  /** M-28 グループから登録したお知らせ［取り消す］ */
  z.object({ type: z.literal("undoGroupEvent"), eventId: z.string() }),
  /** M-26 参加する予定の選択［予定1］［予定2］…［どれでもない］ */
  z.object({ type: z.literal("chooseJoin"), eventIds: z.array(z.string()) }),
  /** M-06 調整の文面［文面を見る］（LIFF がまだないときは、トークに文面を出す） */
  z.object({ type: z.literal("showDrafts"), drafts: z.array(z.string()) }),
]);

/** LIFF の画面から送られる予定（追加・修正。F-15・UC-09） */
export const eventInput = z
  .object({
    title: z.string().trim().min(1).max(100),
    kind: eventKind,
    date: dateString,
    startTime: timeString.nullable(),
    endTime: timeString.nullable(),
    endDate: dateString.nullable(),
    place: z.string().trim().max(100).nullable(),
  })
  .refine((e) => e.endDate === null || e.endDate >= e.date, {
    message: "終わりの日は始まりの日より後にしてください",
    path: ["endDate"],
  });

/** LIFF の画面から送られるバイト先の設定（F-01） */
export const workplaceInput = z.object({
  workplaceId: z.string().min(1).nullable(),
  name: z.string().trim().min(1).max(50),
  nameOnShiftTable: z.string().trim().min(1).max(50),
  groupId: z.string().min(1).nullable(),
});

/**
 * グループの参加確認（M-29。v1.13）。グループのだれでも［参加］［不参加］を押せる。
 * messageId は Bot をメンションした発言。その発言から登録した予定を、押した人の分だけ直す。
 */
export const groupInvite = z.object({
  groupId: z.string(),
  messageId: z.string(),
  event: scheduleEvent.pick({
    title: true,
    kind: true,
    date: true,
    startTime: true,
    endTime: true,
    endDate: true,
    vagueTime: true,
    place: true,
  }),
});

/** 確認待ちの記録。ボタンを押せるのは userId の人だけ */
export const pendingRecord = z.object({ userId: z.string(), action: pendingAction });

/** 一時保存する発言の記録（本文は保存しない。F-12・F-21） */
export const messageLog = z.object({
  messageId: z.string(),
  groupId: z.string().nullable(),
  userId: z.string().nullable(),
  /** この発言だけを元に登録した予定 */
  eventIds: z.array(z.string()),
  /** この発言から作った確認待ち（送信取消されたら消す） */
  pendingIds: z.array(z.string()),
});

/** グループで出た交代の依頼（後の5件の発言を見張る：F-05・F-12①） */
export const swapWatch = z.object({
  requestMessageId: z.string(),
  requesterUserId: z.string().nullable(),
  date: dateString.nullable(),
  startTime: timeString.nullable(),
  endTime: timeString.nullable(),
  /** あと何件の発言を見るか */
  remaining: z.number().int(),
  /** 引き受ける言葉を言った人 */
  acceptors: z.array(z.string()),
});

/** グループで提案された日時の候補1つ（AI が読み取った項目だけ。発言の本文は含めない） */
export const proposalCandidate = z.object({
  /** 「遊ぶ」「飲み会」など、AI が付けた短い名前（決まったときの予定の名前になる） */
  title: z.string(),
  kind: eventKind,
  date: dateString,
  startTime: timeString.nullable(),
  place: z.string().nullable(),
});

/**
 * グループで出た日時の提案（提案から決まりまでの流れ：Issue #5）。
 * 「おけ」などで決まったときに、この日時で登録する。有効な時間は一時保存の期限で決める。
 */
export const proposalWatch = z.object({
  /** 提案した人（分からなければ null） */
  proposerUserId: z.string().nullable(),
  /** 最初に提案した人。「15か16やね」のように同じ日の言い直しがあっても変えない（決まったら確定にする：#31-1） */
  firstProposerUserId: z.string().nullable().optional(),
  /** 提案の発言の ID（登録する予定の元の発言になる） */
  messageId: z.string().nullable(),
  /** 提案された日時。「15か16」のように複数のこともある */
  candidates: z.array(proposalCandidate),
});

/** 交代の転送を頼んで待っている間（F-24：10分） */
export const swapForwardWait = z.object({
  groupId: z.string(),
  groupName: z.string(),
  requester: z.object({ userId: z.string(), eventId: z.string() }).nullable(),
  /** 日付だけ分かっているとき（時刻だけ送ってもらえば登録できる） */
  date: dateString.nullable().default(null),
});

export type EventKind = z.infer<typeof eventKind>;
export type EventStatus = z.infer<typeof eventStatus>;
export type ScheduleEvent = z.infer<typeof scheduleEvent>;
export type BotUser = z.infer<typeof botUser>;
export type Workplace = z.infer<typeof workplace>;
export type AiReadResult = z.infer<typeof aiReadResult>;
export type AiShiftTableResult = z.infer<typeof aiShiftTableResult>;
export type LineWebhookBody = z.infer<typeof lineWebhookBody>;
export type LineEvent = z.infer<typeof lineEvent>;
export type AiContextEvent = z.infer<typeof aiContextEvent>;
export type AiAdjustment = z.infer<typeof aiAdjustment>;
export type GroupInfo = z.infer<typeof groupInfo>;
export type PendingAction = z.infer<typeof pendingAction>;
export type PendingRecord = z.infer<typeof pendingRecord>;
export type EventInput = z.infer<typeof eventInput>;
export type WorkplaceInput = z.infer<typeof workplaceInput>;
export type MessageLog = z.infer<typeof messageLog>;
export type SwapWatch = z.infer<typeof swapWatch>;
export type ProposalCandidate = z.infer<typeof proposalCandidate>;
export type ProposalWatch = z.infer<typeof proposalWatch>;
export type SwapForwardWait = z.infer<typeof swapForwardWait>;
export type GroupInvite = z.infer<typeof groupInvite>;
