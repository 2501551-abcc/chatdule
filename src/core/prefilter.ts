// 事前ふるい落とし（仕様書 F-12）。AIに渡す前に、プログラムだけで判断する。
// 言葉の一覧は「未定」なので、増やすときはこのファイルとテストを一緒に直す。

/** 予定に関する言葉。どれも含まない発言は AI に渡さない（例外なし） */
const SCHEDULE_WORDS = [
  "シフト",
  "代わ",
  "かわれ",
  "場所",
  "集合",
  "駅",
  "今日",
  "明日",
  "明後日",
  "今週",
  "来週",
  "週末",
  "月曜",
  "火曜",
  "水曜",
  "木曜",
  "金曜",
  "土曜",
  "日曜",
  "朝",
  "昼",
  "午前",
  "午後",
  "夕方",
  "夜",
];
const DATE_OR_TIME = /\d{1,2}\s*[:：時]|\d{1,2}\s*[/／月]\s*\d{1,2}|\d{1,2}日/;

export function hasScheduleWords(text: string): boolean {
  return DATE_OR_TIME.test(text) || SCHEDULE_WORDS.some((w) => text.includes(w));
}

/** 交代を引き受ける言葉（F-12 ①） */
const ACCEPT_SWAP = ["入れます", "入れる", "代わります", "かわります", "いけます", "行けます"];
/** 参加する／しない言葉（F-12 ②）。「行けない」を先に調べないと「行け」で参加と誤判定する */
const DECLINE = ["行けない", "いけない", "無理", "むり", "パス", "不参加"];
const JOIN = ["行く", "いく", "いける", "行ける", "参加", "OK", "ok", "おけ", "了解"];

/** 提案が「決まった」ときの言葉（Issue #5）。「いこう」だけは提案（「飲みいこう」）にも使うので入れない */
const DECIDED = [
  "おけ",
  "おっけ",
  "オッケ",
  "オーケー",
  "OK",
  "ok",
  "了解",
  "それで",
  "でいこう",
  "でいい",
  "決まり",
  "決定",
  "賛成",
];

/**
 * 日時の提案のあとに来た、「決まった」を表す発言か。
 * 質問（「それでいい？」）と、断りの言葉（「無理」）は決まりではない
 */
export function isDecisionWord(text: string): boolean {
  if (/[?？]/.test(text)) return false;
  if (DECLINE.some((w) => text.includes(w))) return false;
  return DECIDED.some((w) => text.includes(w));
}

export function isSwapAccept(text: string): boolean {
  return ACCEPT_SWAP.some((w) => text.includes(w));
}

export type JoinReply = "join" | "decline" | null;

export function readJoinReply(text: string): JoinReply {
  if (DECLINE.some((w) => text.includes(w))) return "decline";
  if (JOIN.some((w) => text.includes(w))) return "join";
  return null;
}
