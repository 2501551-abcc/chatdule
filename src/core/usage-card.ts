// 「使い方」のカード（Flex Message のカルーセル）。横にスライドして一通りの使い方を見せる。担当：E
// 仕様書の M-02 は文章だけだが、見やすくするためカードにする（2026/12/11 リーダー確認済み）。
import type { FlexContainer, MessageAction } from "./ports.js";

const GREEN = "#06C755";

interface UsageCard {
  title: string;
  lines: string[];
  examples: string[];
  button: MessageAction | null;
}

/** LIFF の画面の URL（LIFF がないときは null。そのときは画面を開くボタンを出さない） */
export interface UsageLinks {
  events: string;
  settings: string;
}

export function usageCards(links: UsageLinks | null): UsageCard[] {
  return [
    {
      title: "予定を登録する",
      lines: [
        "このトークに予定を送るだけ。日時を読み取って、登録してよいか確認します。",
        "かぶっている予定があれば、すぐにお知らせします。",
      ],
      examples: ["明日18時から22時バイト", "土曜11時に天神でランチ"],
      button: { label: "試しに送ってみる", text: "明日18時から22時バイト" },
    },
    {
      title: "シフト表を送る",
      lines: [
        "シフト表の写真・スクショ・PDF を送ると、自分のシフトだけを読み取って登録します。",
        "先に［設定］で、シフト表での自分の名前とバイト先を登録してください。",
      ],
      examples: ["店長から届いたシフト表の画像を、そのまま転送"],
      button: links ? { label: "設定を開く", uri: links.settings } : null,
    },
    {
      title: "グループで使う",
      lines: [
        "友だちやバイトのグループにこのアカウントを招待すると、決まった予定を自動で集めます。",
        "誘いが自分の予定とかぶっていたら、あなたにだけお知らせします。",
        "「参加する」と返すと、仮の予定として登録します。",
      ],
      examples: ["土曜18時からカラオケどう？", "参加する！"],
      button: null,
    },
    {
      title: "シフトを交代する",
      lines: [
        "バイトのグループで交代をお願いして、だれかが引き受けると、引き受けた人にシフトを登録します。",
        "お願いした人には、そのシフトを外すか確認します。",
      ],
      examples: ["12/17のシフト代わってほしい", "入れます！"],
      button: null,
    },
    {
      title: "空き時間を調べる",
      lines: ["登録した予定から、空いている時間をお答えします。遊びの予定を決めるときに便利です。"],
      examples: ["来週空いてる時間は？", "今週末ひま？"],
      button: { label: "来週の空き時間", text: "来週空いてる時間は？" },
    },
    {
      title: "予定を見る・直す",
      lines: [
        "［予定一覧］で、カレンダーやリストで予定を確認・編集できます。",
        "［設定］のカレンダー URL を登録すると、iPhone や Google のカレンダーにも予定が出ます。",
      ],
      examples: ["下のメニューの［予定一覧］からも開けます"],
      button: links ? { label: "予定一覧を開く", uri: links.events } : null,
    },
  ];
}

function bubble(card: UsageCard, index: number, total: number): FlexContainer {
  const text = (t: string, extra: Record<string, unknown> = {}) => ({
    type: "text",
    text: t,
    wrap: true,
    ...extra,
  });
  const footer = card.button
    ? {
        footer: {
          type: "box",
          layout: "vertical",
          contents: [
            {
              type: "button",
              style: "primary",
              color: GREEN,
              height: "sm",
              action: toAction(card.button),
            },
          ],
        },
      }
    : {};
  return {
    type: "bubble",
    size: "kilo",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: GREEN,
      paddingAll: "14px",
      contents: [
        text(`${index + 1} / ${total}`, { size: "xs", color: "#E6FAEE" }),
        text(card.title, { size: "lg", weight: "bold", color: "#FFFFFF" }),
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      spacing: "md",
      contents: [
        ...card.lines.map((l) => text(l, { size: "sm", color: "#333333" })),
        {
          type: "box",
          layout: "vertical",
          backgroundColor: "#F3F4F6",
          cornerRadius: "8px",
          paddingAll: "10px",
          spacing: "xs",
          contents: [
            text("例", { size: "xxs", color: "#888888" }),
            ...card.examples.map((e) => text(e, { size: "sm", weight: "bold", color: "#222222" })),
          ],
        },
      ],
    },
    ...footer,
  };
}

/** Flex Message のボタンの形（ラベルは20文字まで） */
function toAction(q: MessageAction): Record<string, unknown> {
  const label = q.label.slice(0, 20);
  if ("uri" in q) return { type: "uri", label, uri: q.uri };
  if ("text" in q) return { type: "message", label, text: q.text };
  return { type: "postback", label, data: q.data, displayText: label };
}

export function usageCarousel(links: UsageLinks | null): FlexContainer {
  const cards = usageCards(links);
  return { type: "carousel", contents: cards.map((c, i) => bubble(c, i, cards.length)) };
}
