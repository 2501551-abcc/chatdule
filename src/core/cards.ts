// ボタンつきの確認カードと、空き時間のカード（Flex Message）。担当：E
// quickReply のボタンは次に何か送ると消えて押せなくなるので、確認のボタンはカードの中に置く
// （2026/12/11 リーダー確認済み。仕様書の M-03・M-16 などは文章とボタンだけ）。
import { formatJp, type ScheduleEvent } from "../shared/index.js";
import type { FreeTimeResult } from "./free-time.js";
import type { FlexContainer, MessageAction, OutgoingMessage } from "./ports.js";

const GREEN = "#06C755";

/**
 * 文字を max 文字までに切る。絵文字（「👨‍👩‍👧」のように何文字かでできているものも）を途中で切らない（#30-5）。
 * 長さは見た目の1文字ではなく、JavaScript の文字数（絵文字は2以上）で数える（LINE の上限を超えない、厳しいほうの数え方）
 */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  let used = 0;
  for (const { segment } of new Intl.Segmenter("ja", { granularity: "grapheme" }).segment(text)) {
    const size = segment.length;
    if (used + size > max) break;
    out += segment;
    used += size;
  }
  return out;
}

/** Flex Message のボタンの形（ラベルは20文字まで） */
export function flexAction(q: MessageAction): Record<string, unknown> {
  const label = cutText(q.label, 20);
  if ("uri" in q) return { type: "uri", label, uri: q.uri };
  if ("text" in q) return { type: "message", label, text: q.text };
  return { type: "postback", label, data: q.data, displayText: q.displayText ?? label };
}

/** カードの下に並べるボタン。最初のボタンを緑にする */
export function flexFooter(buttons: MessageAction[]): Record<string, unknown> | undefined {
  if (buttons.length === 0) return undefined;
  return {
    type: "box",
    layout: "vertical",
    spacing: "sm",
    contents: buttons.map((b, i) => ({
      type: "button",
      style: i === 0 ? "primary" : "secondary",
      color: i === 0 ? GREEN : undefined,
      height: "sm",
      action: flexAction(b),
    })),
  };
}

/** 見出しと本文の行と、ボタンのカード */
export function buttonCard(title: string, lines: string[], buttons: MessageAction[]): FlexContainer {
  const footer = flexFooter(buttons);
  return {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: GREEN,
      paddingAll: "14px",
      contents: [{ type: "text", text: title, size: "md", weight: "bold", color: "#FFFFFF", wrap: true }],
    },
    body: {
      type: "box",
      layout: "vertical",
      spacing: "sm",
      contents: lines.map((l) => ({ type: "text", text: l, size: "sm", color: "#333333", wrap: true })),
    },
    ...(footer ? { footer } : {}),
  };
}

/**
 * 文章とボタンのメッセージを、ボタンつきのカードにする。
 * text は通知の文として残し、カードが LINE に断られたときは quickReply のボタンで送り直せるようにする。
 */
export function withCard(m: OutgoingMessage, title: string, lines: string[] = [m.text]): OutgoingMessage {
  return { ...m, flex: buttonCard(title, lines, m.quickReply ?? []), buttonsInCard: true };
}

/** M-08 空き時間を、日ごとに区切ったカードにする */
export function freeTimeCard(label: string, result: FreeTimeResult, notes: string[]): FlexContainer {
  const rows = result.days
    .filter((d) => d.slots.length > 0 || d.openEndFrom)
    .map((d) => ({
      type: "box",
      layout: "horizontal",
      spacing: "md",
      paddingTop: "6px",
      paddingBottom: "6px",
      contents: [
        { type: "text", text: formatJp(d.date), size: "sm", weight: "bold", color: "#222222", flex: 3 },
        {
          type: "box",
          layout: "vertical",
          flex: 6,
          contents: [
            ...d.slots.map((s) => ({
              type: "text",
              text: `${s.start}〜${s.end}`,
              size: "sm",
              color: GREEN,
              weight: "bold",
            })),
            ...(d.openEndFrom
              ? [
                  {
                    type: "text",
                    text: `${d.openEndFrom}から終わり未定の予定あり`,
                    size: "xxs",
                    color: "#888888",
                    wrap: true,
                  },
                ]
              : []),
          ],
        },
      ],
    }));
  const withLines = rows.flatMap((r, i) => (i === 0 ? [r] : [{ type: "separator", color: "#EEEEEE" }, r]));
  return {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: GREEN,
      paddingAll: "14px",
      contents: [
        { type: "text", text: "空いている時間", size: "xs", color: "#FFFFFF" },
        { type: "text", text: label, size: "lg", weight: "bold", color: "#FFFFFF", wrap: true },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      contents: [
        ...withLines,
        ...(notes.length > 0
          ? [
              {
                type: "text",
                text: notes.join("。"),
                size: "xxs",
                color: "#888888",
                wrap: true,
                margin: "md",
              },
            ]
          : []),
      ],
    },
  };
}

const KIND_COLOR = { shift: "#3B82F6", play: "#F59E0B", other: "#8B5CF6" } as const;

/** 予定の時刻の短い書き方（「18:00〜22:00」「19:00〜」「夕方」「終日」） */
function shortSpan(e: ScheduleEvent): string {
  if (e.startTime)
    return e.endTime ? `${e.startTime}〜${e.endTime === "00:00" ? "24:00" : e.endTime}` : `${e.startTime}〜`;
  if (e.vagueTime)
    return { morning: "朝", noon: "昼", afternoon: "午後", evening: "夕方", night: "夜" }[e.vagueTime];
  return "終日";
}

/** M-27 予定を聞かれたときのカード。日ごとに、時刻・種類の色・予定名を並べる */
export function scheduleCard(
  label: string,
  days: { date: string; events: ScheduleEvent[] }[],
  buttons: MessageAction[],
): FlexContainer {
  const shown = days.filter((d) => d.events.length > 0 || days.length === 1);
  const rows = shown.map((d) => ({
    type: "box",
    layout: "vertical",
    spacing: "xs",
    paddingTop: "6px",
    paddingBottom: "6px",
    contents: [
      { type: "text", text: formatJp(d.date), size: "sm", weight: "bold", color: "#222222" },
      ...(d.events.length === 0
        ? [{ type: "text", text: "予定はありません", size: "sm", color: "#888888" }]
        : d.events.map((e) => ({
            type: "box",
            layout: "horizontal",
            spacing: "sm",
            contents: [
              {
                type: "box",
                layout: "vertical",
                width: "4px",
                backgroundColor: KIND_COLOR[e.kind],
                cornerRadius: "2px",
                contents: [],
              },
              { type: "text", text: shortSpan(e), size: "sm", color: "#555555", flex: 4 },
              {
                type: "text",
                text: e.status === "tentative" ? `${e.title}（仮）` : e.title,
                size: "sm",
                weight: "bold",
                color: "#222222",
                flex: 6,
                wrap: true,
              },
            ],
          }))),
    ],
  }));
  const body =
    rows.length > 0
      ? rows.flatMap((r, i) => (i === 0 ? [r] : [{ type: "separator", color: "#EEEEEE" }, r]))
      : [{ type: "text", text: "予定はありません", size: "sm", color: "#888888" }];
  const footer = flexFooter(buttons);
  return {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: GREEN,
      paddingAll: "14px",
      contents: [
        { type: "text", text: "登録している予定", size: "xs", color: "#FFFFFF" },
        { type: "text", text: label, size: "lg", weight: "bold", color: "#FFFFFF", wrap: true },
      ],
    },
    body: { type: "box", layout: "vertical", contents: body },
    ...(footer ? { footer } : {}),
  };
}
