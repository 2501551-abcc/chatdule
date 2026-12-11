// かぶりのお知らせのカード（Flex Message）。担当：E（判定は C の clash.ts）
// 縦の時間割を左右2列に分け、左に新規の予定、右に既存の予定を時刻の位置に並べる。
// 重なり（かぶってる）・すき間（間が短い）・かぶるかもしれない範囲（わからない）を横の帯で示す。
// 仕様書の M-06・M-22 は文章だけだが、図で見せるためカードにする（2026/12/11 リーダー確認済み）。
import { diffDays, formatJp, fromMinutes, toMinutes, type ScheduleEvent } from "../shared/index.js";
import { defaultConfig } from "./config.js";
import { flexFooter } from "./cards.js";
import type { FlexContainer, MessageAction } from "./ports.js";

export type ClashTone = "certain" | "shortGap" | "maybe";

const TONE = {
  certain: { head: "#E5484D", band: "#E5484D33", line: "#E5484D", noteBg: "#FDECEC", noteText: "#C62828" },
  shortGap: { head: "#F5A524", band: "#F5A5244D", line: "#F5A524", noteBg: "#FFF4E0", noteText: "#A15C00" },
  maybe: { head: "#7C8592", band: "#7C85922E", line: "#7C8592", noteBg: "#EEF0F3", noteText: "#4B5563" },
} as const;

const KIND_COLOR = { shift: "#3B82F6", play: "#F59E0B", other: "#8B5CF6" } as const;
/** 時刻が分からない予定（終日・あいまい・終わり未定の続き）は薄い色で出す */
const KIND_PALE = { shift: "#BFDBFE", play: "#FDE68A", other: "#DDD6FE" } as const;
const KIND_PALE_TEXT = { shift: "#1E40AF", play: "#92400E", other: "#5B21B6" } as const;

const DAY = 24 * 60;
/** 時間割の高さ（px） */
const HEIGHT = 190;
/** 予定の帯の中の文字（予定名と時刻の2行）の高さ（px） */
const TEXT_PX = 30;
/** 横の位置（%）：時刻の列・左の列・区切りの線・右の列 */
const X = { labelW: 15, leftStart: 16, laneW: 40.5, divider: 57.2, rightStart: 58.5 } as const;

/** 時間軸の上での予定の形（基準の日の 0時からの分） */
interface Placed {
  start: number;
  end: number;
  /** 時刻がはっきりしない（終日・あいまい・終わり未定） */
  pale: boolean;
  /** 終わり未定のとき、はっきりしているのは start だけ */
  openEnd: boolean;
}

/** 予定を基準の日の時間軸にのせる。時刻がない予定は null（あとで表示する範囲いっぱいに広げる） */
function place(e: ScheduleEvent, base: string): Placed | null {
  const offset = diffDays(base, e.date) * DAY;
  if (e.startTime) {
    const start = offset + toMinutes(e.startTime);
    if (!e.endTime) return { start, end: start + 3 * 60, pale: true, openEnd: true };
    let end = offset + toMinutes(e.endTime);
    if (e.endDate && e.endDate !== e.date) end = diffDays(base, e.endDate) * DAY + toMinutes(e.endTime);
    else if (end <= start) end += DAY;
    return { start, end, pale: false, openEnd: false };
  }
  if (e.vagueTime) {
    const r = defaultConfig.vagueRanges[e.vagueTime];
    return { start: offset + r.start, end: offset + r.end, pale: true, openEnd: false };
  }
  return null;
}

/** "24:00" や "翌02:00" も出せる時刻 */
function hhmm(m: number): string {
  if (m === DAY) return "24:00";
  if (m > DAY) return `翌${fromMinutes(m - DAY)}`;
  if (m < 0) return `前日${fromMinutes(m + DAY)}`;
  return fromMinutes(m);
}

function timeLabel(e: ScheduleEvent): string {
  if (e.startTime) {
    if (!e.endTime) return `${e.startTime}〜 終わり未定`;
    return `${e.startTime}〜${e.endTime === "00:00" ? "24:00" : e.endTime}`;
  }
  if (e.vagueTime)
    return { morning: "朝", noon: "昼", afternoon: "午後", evening: "夕方", night: "夜" }[e.vagueTime];
  return "時刻なし";
}

export interface ClashCardInput {
  tone: ClashTone;
  title: string;
  newEvent: ScheduleEvent;
  existing: ScheduleEvent[];
  /** 帯で示す時間（基準の日の 0時からの分）。null なら帯を出さない */
  band: { from: number; to: number } | null;
  note: string;
  /** 調整案など、下に足す文 */
  extra?: string | null;
  /** カードの下に置くボタン */
  buttons?: MessageAction[];
}

/** 帯で示す時間を、2つの予定から決める */
export function clashBand(
  tone: ClashTone,
  a: ScheduleEvent,
  b: ScheduleEvent,
): { from: number; to: number } | null {
  const base = a.date;
  const pa = place(a, base);
  const pb = place(b, base);
  if (tone === "shortGap") {
    if (!pa || !pb) return null;
    const [first, second] = pa.start <= pb.start ? [pa, pb] : [pb, pa];
    return { from: first.end, to: second.start };
  }
  // 時刻がない方は、もう片方の時間ぜんぶが「かぶるかも」
  if (!pa && pb) return { from: pb.start, to: pb.end };
  if (pa && !pb) return { from: pa.start, to: pa.end };
  if (!pa || !pb) return null;
  const from = Math.max(pa.start, pb.start);
  // 終わり未定の予定は、もう片方が終わるまでかぶるかもしれない
  const to =
    pa.openEnd && !pb.openEnd ? pb.end : pb.openEnd && !pa.openEnd ? pa.end : Math.min(pa.end, pb.end);
  return to > from ? { from, to } : null;
}

/** 重なる時間を「19:00〜21:00」の形で出す */
export function bandText(band: { from: number; to: number }): string {
  return `${hhmm(band.from)}〜${hhmm(band.to)}`;
}

export function clashCard(input: ClashCardInput): FlexContainer {
  const footer = flexFooter(input.buttons ?? []);
  const tone = TONE[input.tone];
  const base = input.newEvent.date;
  const all = [input.newEvent, ...input.existing];
  const placed = all.map((e) => place(e, base));

  // 表示する時間の範囲：予定と帯が収まるように、前後に1時間ずつ足して、時間の区切りにそろえる
  const points = placed.flatMap((p) => (p ? [p.start, p.end] : []));
  if (input.band) points.push(input.band.from, input.band.to);
  let from = points.length ? Math.floor((Math.min(...points) - 60) / 60) * 60 : 9 * 60;
  let to = points.length ? Math.ceil((Math.max(...points) + 60) / 60) * 60 : DAY;
  if (to - from < 4 * 60) to = from + 4 * 60;
  if (to - from > 24 * 60) from = to - 24 * 60;
  const pct = (m: number) => Math.max(0, Math.min(100, ((m - from) / (to - from)) * 100));
  const pctStr = (n: number) => `${Math.round(n * 10) / 10}%`;

  const contents: Record<string, unknown>[] = [];
  const abs = (style: Record<string, unknown>, inner: Record<string, unknown>[] = []) => ({
    type: "box",
    layout: "vertical",
    position: "absolute",
    contents: inner,
    ...style,
  });

  // 時刻の目もりと横の薄い線
  const span = to - from;
  const step = span <= 6 * 60 ? 60 : span <= 12 * 60 ? 120 : 180;
  for (let m = from; m <= to; m += step) {
    const top = pct(m);
    contents.push(
      abs({
        offsetTop: pctStr(top),
        offsetStart: pctStr(X.leftStart),
        width: pctStr(100 - X.leftStart),
        height: "1px",
        backgroundColor: "#EEEEEE",
      }),
      abs({ offsetTop: pctStr(Math.max(0, top - 3.5)), offsetStart: "0%", width: pctStr(X.labelW) }, [
        { type: "text", text: hhmm(m), size: "xxs", color: "#999999", align: "end" },
      ]),
    );
  }

  // 帯（予定の下に敷く）
  if (input.band) {
    const top = pct(input.band.from);
    const h = Math.max(pct(input.band.to) - top, 2);
    contents.push(
      abs({
        offsetTop: pctStr(top),
        offsetStart: pctStr(X.leftStart),
        width: pctStr(100 - X.leftStart),
        height: pctStr(h),
        backgroundColor: tone.band,
      }),
    );
  }

  // 予定の帯。帯のふち（赤い線）が文字にかからないように、文字を線の下にずらす。
  // ずらす場所がない（予定が短い）ときは、その予定の上には線を引かない。
  const edges = input.band ? [input.band.from, input.band.to].map((m) => (pct(m) / 100) * HEIGHT) : [];
  const textZones: { left: boolean; from: number; to: number }[] = [];
  const block = (e: ScheduleEvent, p: Placed | null, left: boolean) => {
    const top = p ? pct(p.start) : 0;
    // 終わり未定は、時間割のいちばん下まで伸ばす
    const bottom = p && !p.openEnd ? pct(p.end) : 100;
    const height = Math.max(bottom - top, 22);
    const topPx = (top / 100) * HEIGHT;
    const heightPx = (height / 100) * HEIGHT;
    const hits = edges.filter((y) => y > topPx && y < topPx + TEXT_PX);
    let pad = 0;
    if (hits.length > 0) {
      const below = Math.max(...hits) - topPx + 3;
      if (below + TEXT_PX <= heightPx) pad = below;
    }
    textZones.push({ left, from: topPx + pad, to: topPx + pad + TEXT_PX });
    const pale = !p || p.pale;
    const color = pale ? KIND_PALE[e.kind] : KIND_COLOR[e.kind];
    const text = pale ? KIND_PALE_TEXT[e.kind] : "#FFFFFF";
    return abs(
      {
        offsetTop: pctStr(top),
        offsetStart: pctStr(left ? X.leftStart : X.rightStart),
        width: pctStr(X.laneW),
        height: pctStr(height),
        backgroundColor: color,
        cornerRadius: "6px",
        paddingAll: "4px",
        ...(pad > 0 ? { paddingTop: `${Math.round(pad + 4)}px` } : {}),
      },
      [
        { type: "text", text: e.title, size: "xxs", weight: "bold", color: text },
        { type: "text", text: timeLabel(e), size: "xxs", color: text },
      ],
    );
  };
  contents.push(block(input.newEvent, placed[0] ?? null, true));
  input.existing.forEach((e, i) => contents.push(block(e, placed[i + 1] ?? null, false)));

  // 帯のふち（予定の上に引く）。左右のレーンごとに引き、文字がある所はよける
  for (const y of edges) {
    for (const left of [true, false]) {
      if (textZones.some((z) => z.left === left && y >= z.from - 2 && y <= z.to)) continue;
      const start = left ? X.leftStart : X.divider;
      const end = left ? X.divider : 100;
      contents.push(
        abs({
          offsetTop: pctStr((y / HEIGHT) * 100),
          offsetStart: pctStr(start),
          width: pctStr(end - start),
          height: "2px",
          backgroundColor: tone.line,
        }),
      );
    }
  }

  // 左右を分ける緑の線
  contents.push(
    abs({
      offsetTop: "0%",
      offsetStart: pctStr(X.divider),
      width: "2px",
      height: "100%",
      backgroundColor: "#06C755",
    }),
  );

  const laneHead = {
    type: "box",
    layout: "horizontal",
    contents: [
      { type: "box", layout: "vertical", contents: [], flex: 16 },
      { type: "text", text: "新規の予定", size: "xxs", color: "#888888", align: "center", flex: 41 },
      { type: "text", text: "既存の予定", size: "xxs", color: "#888888", align: "center", flex: 42 },
    ],
  };
  const timeline = {
    type: "box",
    layout: "vertical",
    height: `${HEIGHT}px`,
    contents: [{ type: "filler" }, ...contents],
  };
  const note = {
    type: "box",
    layout: "vertical",
    backgroundColor: tone.noteBg,
    cornerRadius: "8px",
    paddingAll: "10px",
    contents: [
      { type: "text", text: input.note, size: "sm", weight: "bold", color: tone.noteText, wrap: true },
    ],
  };
  const extra = input.extra
    ? [{ type: "text", text: input.extra, size: "sm", color: "#333333", wrap: true }]
    : [];

  return {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: tone.head,
      paddingAll: "14px",
      contents: [
        { type: "text", text: formatJp(base), size: "xs", color: "#FFFFFF" },
        { type: "text", text: input.title, size: "lg", weight: "bold", color: "#FFFFFF", wrap: true },
      ],
    },
    body: { type: "box", layout: "vertical", spacing: "md", contents: [laneHead, timeline, note, ...extra] },
    ...(footer ? { footer } : {}),
  };
}
