// 事前ふるい落とし（仕様書 F-12）。AIに渡す前に、プログラムだけで判断する。
// 言葉の一覧は「未定」なので、増やすときはこのファイルとテストを一緒に直す。

/** 予定に関する言葉。どれも含まない発言は AI に渡さない（例外は、提案が出ている間の数字だけの時刻：Issue #7） */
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

/** 数字の後に続くと、時刻ではないとみなす言葉（「3人」「1000円」「2回」など） */
const NOT_TIME_UNITS = "人名円万千個件回杯本枚歳才位番号点台匹冊階分秒%％kKmMgG年月日週";

/**
 * 「時」を書かない時刻（「15か16やね」「14〜18なら空いてる」「17でいい？」）。0〜24 の数字だけを見る（Issue #7）。
 * 前後が数字・小数点のもの、単位（人・円など）が続くもの、「¥」「$」が前にあるものは時刻としない。
 */
export function hasBareHours(text: string): boolean {
  const ascii = text.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const re = new RegExp(`(?<![\\d.,¥$￥])(?:[01]?\\d|2[0-4])(?![\\d.,])(?!\\s*[${NOT_TIME_UNITS}])`);
  return re.test(ascii);
}

/** 交代を引き受ける言葉（F-12 ①） */
const ACCEPT_SWAP = ["入れます", "入れる", "代わります", "かわります", "いけます", "行けます"];
/** 参加する／しない言葉（F-12 ②）。「行けない」を先に調べないと「行け」で参加と誤判定する */
const DECLINE = ["行けない", "いけない", "無理", "むり", "パス", "不参加"];
const JOIN = [
  "行く",
  "いく",
  "いける",
  "行ける",
  "参加",
  "OK",
  "ok",
  "Ok",
  "ＯＫ",
  "おk",
  "おK",
  "おけ",
  "オッケ",
  "おっけ",
  "了解",
  "りょ",
  "いいよ",
  "いいね",
  "賛成",
];

export function isSwapAccept(text: string): boolean {
  return ACCEPT_SWAP.some((w) => text.includes(w));
}

export type JoinReply = "join" | "decline" | null;

/** 日時の提案に同意する言葉（Issue #5）。参加の言葉に加えて「それでいこう」「決まり」など */
const AGREE = ["それでいい", "それで決ま", "それでお願い", "いこう", "決まり", "決定"];
/** ボタンを押したときにトークに出る文。提案への同意ではない（#18：M-29 の［参加］） */
const BUTTON_TEXTS = ["参加します", "不参加です"];

/** 質問（「3人で行く？」「それで、何時にする？」）は同意ではない（#15） */
function isQuestion(text: string): boolean {
  return /[？?]\s*$/.test(text.trim());
}

export function isAgreement(text: string): boolean {
  if (isQuestion(text) || BUTTON_TEXTS.includes(text.trim())) return false;
  const reply = readJoinReply(text);
  return reply === "join" || (reply === null && AGREE.some((w) => text.includes(w)));
}

export function readJoinReply(text: string): JoinReply {
  if (DECLINE.some((w) => text.includes(w))) return "decline";
  // 「いくら」「いくつ」の「いく」は参加の言葉ではない（#15）
  const t = text.replace(/いくら|いくつ/g, "");
  if (JOIN.some((w) => t.includes(w))) return "join";
  return null;
}
