// 返信の文（仕様書 4-2 応答メッセージ一覧）。担当：E
// 文を変えるときは、先に仕様書の 4-2 を直してから、ここを直す。
// ボタンの data は「pendingId:何番目のボタンか」（postback.ts で読む）。
import { formatJp, weekdayJp, type ScheduleEvent } from "../shared/index.js";
import type { FreeTimeResult } from "./free-time.js";
import { cutText, freeTimeCard, scheduleCard, withCard } from "./cards.js";
import { bandText, clashBand, clashCard } from "./clash-card.js";
import type { OutgoingMessage } from "./ports.js";

/** M-27 の文の長さの上限（LINE は5000字。「ほか◯件」の分を残す） */
const M27_MAX_CHARS = 4800;
import { usageCarousel, type UsageLinks } from "./usage-card.js";

const VAGUE_JP = { morning: "朝", noon: "昼", afternoon: "午後", evening: "夕方", night: "夜" } as const;

type When = Pick<ScheduleEvent, "date" | "startTime" | "vagueTime" | "endDate">;
type Span = Pick<ScheduleEvent, "startTime" | "endTime" | "vagueTime">;

type Saved = When & Pick<ScheduleEvent, "title" | "endTime">;

/** 登録した予定の短い説明。「12/12(土) 18:00〜22:00 バイト」。何日もある予定や時刻なしは whenText のまま */
/** カードの日時の行（時刻があれば終わりまで） */
function cardWhen(e: Saved): string {
  return e.startTime && e.endTime && !(e.endDate && e.endDate !== e.date)
    ? `${formatJp(e.date)} ${e.startTime}〜${e.endTime}`
    : whenText(e);
}

function savedText(e: Saved): string {
  const multiDay = e.endDate !== null && e.endDate !== e.date;
  const when =
    e.startTime && e.endTime && !multiDay ? `${formatJp(e.date)} ${e.startTime}〜${e.endTime}` : whenText(e);
  return `${when} ${e.title}`;
}

/** 「11/21(土) 11:00」「11/21(土) 夕方」「11/21(土)〜11/23(月)」 */
export function whenText(e: When): string {
  if (e.startTime) return formatJp(e.date, e.startTime);
  if (e.vagueTime) return `${formatJp(e.date)} ${VAGUE_JP[e.vagueTime]}`;
  if (e.endDate && e.endDate !== e.date) return `${formatJp(e.date)}〜${formatJp(e.endDate)}`;
  return formatJp(e.date);
}

/** 「10:00〜13:00」「11:00〜（終わり未定）」「夕方」「終日」 */
export function spanText(e: Span): string {
  if (e.startTime) return e.endTime ? `${e.startTime}〜${e.endTime}` : `${e.startTime}〜（終わり未定）`;
  if (e.vagueTime) return VAGUE_JP[e.vagueTime];
  return "終日";
}

/** 「かぶるかも」になった理由（時刻なし・あいまい・終わり未定）。分からなければ null */
function maybeReason(a: ScheduleEvent, b: ScheduleEvent): string | null {
  // 前の予定の終わりが未定で、後の予定がその後に始まるとき
  if (a.date === b.date && a.startTime && b.startTime && a.startTime !== b.startTime) {
    const [first, second] = a.startTime < b.startTime ? [a, b] : [b, a];
    if (!first.endTime && second.startTime) {
      return `「${first.title}」（${first.startTime}〜）の終わりが未定のため、${second.startTime}より前に終わるか分かりません`;
    }
  }
  for (const e of [b, a]) {
    if (!e.startTime && !e.vagueTime) return `「${e.title}」の時刻が分からないため、かぶるか判断できません`;
    if (!e.startTime && e.vagueTime)
      return `「${e.title}」が「${VAGUE_JP[e.vagueTime]}」で時刻がはっきりしないため、かぶるか判断できません`;
    if (e.startTime && !e.endTime) return `「${e.title}」の終わりが未定のため、かぶるか判断できません`;
  }
  return null;
}

/** 2つ（はい・いいえ など）のボタン */
const buttons = (pendingId: string, labels: string[]) =>
  labels.map((label, i) => ({ label: cutText(label, 20), data: `${pendingId}:${i}` }));

/** 時間（分）を「1時間30分」「45分」に */
export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}分`;
  return m === 0 ? `${h}時間` : `${h}時間${m}分`;
}

export const messages = {
  /** M-01 友だち追加時 */
  m01Welcome: (settingsUri: string | null): OutgoingMessage => ({
    text:
      "友だち追加ありがとうございます！バイトや友だちのグループにこのアカウントを追加すると、" +
      "シフトや予定を自動で集めて、かぶったときにお知らせします。最初に、シフト表での自分の名前を設定してください。",
    // ［使い方を見る］は「使い方」と発言したことになり、M-02 のカードが返る
    quickReply: [
      ...(settingsUri ? [{ label: "設定する", uri: settingsUri }] : []),
      { label: "使い方を見る", text: "使い方" },
    ],
  }),
  /** M-02 使い方。カード（横にスライド）で一通りの使い方を見せる。text は通知に出る短い文 */
  m02Usage: (links: UsageLinks | null): OutgoingMessage => ({
    text:
      "【使い方】①バイトや友だちのグループにこのアカウントを追加する　" +
      "②追加できないトークの予定やシフト表の画像は、ここに転送する　" +
      "③「来週空いてる時間は？」と聞くと、空き時間をお答えします",
    flex: usageCarousel(links),
  }),
  /** M-03 予定の確認 */
  m03Confirm: (
    e: When & Pick<ScheduleEvent, "place" | "title" | "endTime">,
    pendingId: string,
    hint?: string,
  ): OutgoingMessage =>
    withCard(
      {
        text: e.place ? `${whenText(e)} ${e.place}で合ってる？` : `${whenText(e)}で合ってる？`,
        quickReply: buttons(pendingId, ["はい", "いいえ"]),
      },
      "この予定で合ってる？",
      // カードには予定の名前と、終わりの時刻まで出す（文章は仕様書の M-03 のまま）
      [
        e.title,
        e.startTime && !(e.endDate && e.endDate !== e.date)
          ? `${formatJp(e.date)} ${spanText(e)}`
          : whenText(e),
        ...(e.place ? [`場所：${e.place}`] : []),
        ...(hint ? [hint] : []),
      ],
    ),
  /**
   * M-03c どのバイト先のシフトか（仕様書にない。2026/12/11 リーダー確認済み）。
   * ボタンは［{バイト先}で登録］…［バイト先なしで登録］［登録しない］。押すとそのまま登録する。
   */
  m03ChooseShiftPlace: (
    e: When & Pick<ScheduleEvent, "endTime">,
    names: string[],
    pendingId: string,
  ): OutgoingMessage => {
    const when =
      e.startTime && !(e.endDate && e.endDate !== e.date)
        ? `${formatJp(e.date)} ${spanText(e)}`
        : whenText(e);
    return withCard(
      {
        text: `${when}のシフトは、どのバイト先ですか？`,
        quickReply: buttons(pendingId, [
          ...names.map((n) => `${n}で登録`),
          "バイト先なしで登録",
          "登録しない",
        ]),
      },
      "どのバイト先のシフト？",
      [when],
    );
  },
  /**
   * M-27 予定を聞かれたときの答え（「明日の予定」など。仕様書にない。2026/12/11 リーダー確認済み）。
   * days はその期間の日付と、その日の予定。
   */
  m27Schedule: (
    label: string,
    days: { date: string; events: ScheduleEvent[] }[],
    listUri: string | null,
  ): OutgoingMessage => {
    const lines = days.flatMap((d) =>
      d.events.length === 0 ? [] : d.events.map((e) => `${formatJp(d.date)} ${spanText(e)} ${e.title}`),
    );
    // LINE の文は5000字まで。超えるときは途中で切って、残りは予定一覧で見てもらう（#25）
    const head = `【${label}】`;
    const shown: string[] = [];
    let size = head.length;
    for (const line of lines) {
      if (size + 1 + line.length > M27_MAX_CHARS) break;
      shown.push(line);
      size += 1 + line.length;
    }
    const rest = lines.length - shown.length;
    const more = rest > 0 ? `\nほか${rest}件は予定一覧で見られます。` : "";
    const text = lines.length > 0 ? `${head}\n${shown.join("\n")}${more}` : `${label}はありません。`;
    const quickReply = listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined;
    return { text, quickReply, flex: scheduleCard(label, days, quickReply ?? []), buttonsInCard: true };
  },
  /** M-04 登録完了。終わりの時刻まで出す（「12/12(土) 18:00〜22:00 バイト」） */
  m04Saved: (e: Saved): OutgoingMessage => ({
    text: `${savedText(e)}を登録しました。`,
  }),
  /**
   * M-04 をまとめて（シフト表など、何件も登録したとき）。
   * already は、まったく同じシフトがもう登録されていたもの（登録し直さない）
   */
  m04SavedMany: (events: Saved[], already: Saved[] = []): OutgoingMessage => {
    const lines = events.map((e) => `${savedText(e)}を登録しました。`);
    if (already.length > 0) {
      lines.push(`次の${already.length}件は、もう登録されていたのでそのままにしました。`);
      lines.push(...already.map((e) => `・${savedText(e)}`));
    }
    return { text: lines.join("\n") };
  },
  /**
   * M-04b まったく同じシフトがもう登録されていた（仕様書では、だまって1つにまとめる。
   * 何も起きなかったように見えるので、登録済みだと知らせる。2026/12/11 リーダー確認済み）
   */
  m04Already: (e: Saved, listUri: string | null): OutgoingMessage => ({
    text: `${savedText(e)}は、もう登録されています。同じ予定なので、新しくは登録しませんでした。`,
    quickReply: listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined,
  }),
  /** M-05 登録の取りやめ */
  m05Cancelled: (): OutgoingMessage => ({ text: "登録しませんでした。" }),
  /**
   * M-06 かぶり通知。others が2つ以上なら1通にまとめる。
   * draftsButton は［文面を見る］（LIFF の URL か、トークに文面を出す postback）
   */
  m06Clash: (
    a: ScheduleEvent,
    others: ScheduleEvent[],
    proposal: string | null,
    draftsButton: { label: string; data: string } | { label: string; uri: string } | null,
  ): OutgoingMessage => {
    const list = others.map((b) => `${b.title}（${spanText(b)}）`).join("、");
    const head = `${whenText(a)}の${a.title}と、${list}がかぶってます。`;
    const first = others[0];
    const band = first ? clashBand("certain", a, first) : null;
    return {
      text: proposal ? `${head}\n\n調整案：${proposal}` : head,
      quickReply: draftsButton ? [draftsButton] : undefined,
      // 図のカード。左に新規の予定、右に既存の予定を並べ、重なる時間を赤い帯で示す
      flex: clashCard({
        tone: "certain",
        title: "予定がかぶってます",
        newEvent: a,
        existing: others,
        band,
        note: band && first ? `${bandText(band)} に${first.title}と重なっています` : head,
        extra: proposal ? `調整案：${proposal}` : null,
        buttons: draftsButton ? [draftsButton] : [],
      }),
      buttonsInCard: true,
    };
  },
  /** M-07 予定が見つからない */
  m07NotFound: (): OutgoingMessage => ({
    text: "予定が見つかりませんでした。日時が書かれた発言を送ってください。",
  }),
  /** M-08 空き時間／M-09 空き時間なし */
  m08FreeTime: (label: string, result: FreeTimeResult): OutgoingMessage => {
    const parts: string[] = [];
    const notes: string[] = [];
    for (const day of result.days) {
      const head = `${formatJp(day.date)}`;
      for (const s of day.slots) parts.push(`${head} ${s.start}〜${s.end}`);
      if (day.openEndFrom) notes.push(`${head}は${day.openEndFrom}から終わり未定の予定あり`);
    }
    if (parts.length === 0) return messages.m09NoFreeTime(label);
    if (result.tentativeCount > 0) notes.push(`仮の予定${result.tentativeCount}件あり`);
    const text = `【${label}の空き時間】${parts.join("、")}`;
    return {
      text: notes.length > 0 ? `${text}\n（${notes.join("。")}）` : text,
      // 終わり未定の予定は日ごとの行に出すので、下の注意には仮の予定の件数だけ出す
      flex: freeTimeCard(
        label,
        result,
        result.tentativeCount > 0 ? [`仮の予定${result.tentativeCount}件あり`] : [],
      ),
    };
  },
  /** M-09 空き時間なし */
  m09NoFreeTime: (label: string): OutgoingMessage => ({ text: `${label}に空いている時間はありません。` }),
  /** M-10 未対応の操作 */
  m10Unsupported: (): OutgoingMessage => ({
    text: "予定が書かれた発言を転送するか、「使い方」と送ってください。",
  }),
  /** M-11 システムエラー */
  m11Error: (): OutgoingMessage => ({
    text: "ただいま処理できません。時間をおいてもう一度お試しください。",
  }),
  /** M-12 グループ追加時 */
  m12GroupJoined: (): OutgoingMessage => ({
    text:
      "「予定かぶり防止bot」が追加されました。このbotはグループの発言を受け取りますが、" +
      "AI（Anthropic社のClaude）で読み取るのは日時や「シフト」などの言葉を含む、予定に関する発言だけです。" +
      "読み取った予定は、このグループでbotを使っている人それぞれの予定に登録します。" +
      "グループには、この案内以外は送信しません。" +
      "「入れます」「行く」などの返事は、AIを使わずに決まった言葉だけを確認します。" +
      "グループの画像・PDFは読み取りません。Botを使っていない人の発言も読み取りの対象になります。" +
      "不要な場合は、このアカウントをグループから退会させてください。",
  }),
  /** M-13 予定一覧 */
  m13List: (listUri: string | null): OutgoingMessage => ({
    text: listUri
      ? "登録されている予定は、こちらから確認・修正できます。"
      : "登録されている予定は、こちらから確認・修正できます。（予定一覧の画面は準備中です）",
    quickReply: listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined,
  }),
  /**
   * M-15 みんなの空き時間のグループ選択（F-20。v1.12）。
   * groupCount は Bot がいるグループの数（画面がまだなくてボタンが出せないときと区別する）
   */
  m15ChooseGroup: (groups: { name: string; uri: string }[], groupCount: number): OutgoingMessage => {
    if (groupCount === 0) {
      return { text: "Botを追加したグループがまだありません。グループにこのアカウントを追加してください。" };
    }
    if (groups.length === 0) return { text: "みんなの空き時間の画面は準備中です。" };
    return withCard(
      {
        text: "どのグループのみんなの空き時間を出しますか？",
        quickReply: groups.map((g) => ({ label: cutText(g.name, 20), uri: g.uri })),
      },
      "みんなの空き時間",
      [
        "どのグループのみんなの空き時間を出しますか？",
        "予定の中身は出さず、全員が空いている時間だけを出します。",
      ],
    );
  },
  /** M-14 仮の予定のかぶり */
  m14Tentative: (
    groupName: string,
    a: ScheduleEvent,
    b: ScheduleEvent,
    pendingId: string,
  ): OutgoingMessage => {
    const quickReply = buttons(pendingId, ["参加する", "参加しない"]);
    const band = clashBand("certain", a, b);
    return {
      text: `${groupName}で${whenText(a)}の${a.title}が話されています。参加する場合、${b.title}（${spanText(b)}）とかぶります。`,
      quickReply,
      flex: clashCard({
        tone: "certain",
        title: `${groupName}の誘いとかぶります`,
        newEvent: a,
        existing: [b],
        band,
        note: band
          ? `参加すると ${bandText(band)} に${b.title}と重なります`
          : `参加すると${b.title}とかぶります`,
        buttons: quickReply,
      }),
      buttonsInCard: true,
    };
  },
  /** M-16 シフト表の確認 */
  m16Shifts: (events: ScheduleEvent[], pendingId: string): OutgoingMessage => {
    const lines = events.map((e) => `${formatJp(e.date)} ${spanText(e)}`);
    return withCard(
      {
        text: `シフト表から${events.length}件のシフトを読み取りました。\n` + lines.join("\n"),
        quickReply: buttons(pendingId, ["登録する", "やめる"]),
      },
      `シフトを${events.length}件読み取りました`,
      lines,
    );
  },
  /** M-16（見つからない場合） */
  m16NotFound: (name: string, settingsUri: string | null): OutgoingMessage => ({
    text: `シフト表から${name}さんのシフトが見つかりませんでした。設定した名前を確認してください。`,
    quickReply: settingsUri ? [{ label: "設定を開く", uri: settingsUri }] : undefined,
  }),
  /** M-17 交代の確認（引き受け） */
  m17SwapConfirm: (groupName: string, e: ScheduleEvent, pendingId: string): OutgoingMessage =>
    withCard(
      {
        text: `${groupName}で${formatJp(e.date)}のシフト交代が話されています。あなたが${formatJp(e.date)}${spanText(e)}に入る、で合っていますか？`,
        quickReply: buttons(pendingId, ["はい", "いいえ"]),
      },
      "シフト交代の確認",
    ),
  /**
   * M-28 グループの話から予定を登録したお知らせ（仕様書にない。2026/12/11 リーダー確認済み）。
   * 確定の予定は［取り消す］、仮の予定は［参加する］［参加しない］。かぶりの通知が出るときは送らない。
   */
  m28GroupSaved: (
    groupName: string,
    e: Saved & Pick<ScheduleEvent, "status" | "place">,
    pendingId: string,
    listUri: string | null,
  ): OutgoingMessage => {
    const tentative = e.status === "tentative";
    return withCard(
      {
        text: tentative
          ? `${groupName}で${savedText(e)}が決まりました。仮の予定として入れています。参加しますか？`
          : `${groupName}の話から、${savedText(e)}を登録しました。`,
        quickReply: [
          ...buttons(pendingId, tentative ? ["参加する", "参加しない"] : ["取り消す"]),
          ...(listUri ? [{ label: "予定一覧を開く", uri: listUri }] : []),
        ],
      },
      // グループ名は長いことがある（名前のないグループはメンバーの名前が並ぶ）ので、見出しには入れない
      tentative ? "グループの予定（仮）" : "グループの予定を登録しました",
      [
        `${cutText(groupName, 20) === groupName ? groupName : `${cutText(groupName, 20)}…`}から`,
        e.title,
        e.startTime && e.endTime && !(e.endDate && e.endDate !== e.date)
          ? `${formatJp(e.date)} ${e.startTime}〜${e.endTime}`
          : whenText(e),
        ...(e.place ? [`場所：${e.place}`] : []),
        ...(tentative ? ["参加するか、グループで返事しても大丈夫です"] : []),
      ],
    );
  },
  /** M-28 の［取り消す］を押したとき */
  m28Undone: (e: Saved): OutgoingMessage => ({ text: `${savedText(e)}を取り消しました。` }),
  /**
   * M-29 グループの参加確認（v1.13）。Bot をメンションして予定を送ったとき、グループに返す。
   * ボタンを押すと、押した人の名前で「参加します」「不参加です」とグループに出る。
   */
  m29Invite: (e: Saved & Pick<ScheduleEvent, "place">, inviteId: string): OutgoingMessage => {
    const when = cardWhen(e);
    return withCard(
      {
        text: `${when} ${e.title}${e.place ? `（${e.place}）` : ""} 参加しますか？`,
        quickReply: [
          { label: "参加", data: `inv:${inviteId}:0`, displayText: "参加します" },
          { label: "不参加", data: `inv:${inviteId}:1`, displayText: "不参加です" },
        ],
      },
      "参加しますか？",
      [
        e.title,
        when,
        ...(e.place ? [`場所：${e.place}`] : []),
        "Botを友だち追加している人は、押すと予定に入ります",
      ],
    );
  },
  /** M-29b メンションされたが、日時が分からない */
  m29NoDate: (): OutgoingMessage => ({
    text: "日時が分かりませんでした。「@chatdule 明日9時に天神集合」のように、日付と時刻を入れて送ってください。",
  }),
  /** M-30 招待のお知らせ（グループで返事をしていない人へ。仮の予定として入れている） */
  m30Invited: (
    groupName: string,
    e: Saved & Pick<ScheduleEvent, "place">,
    pendingId: string,
    listUri: string | null,
  ): OutgoingMessage =>
    withCard(
      {
        text: `${groupName}で${savedText(e)}の招待が来ています。参加しますか？`,
        quickReply: [
          ...buttons(pendingId, ["参加する", "参加しない"]),
          ...(listUri ? [{ label: "予定一覧を開く", uri: listUri }] : []),
        ],
      },
      "招待が来ています",
      [
        `${cutText(groupName, 20) === groupName ? groupName : `${cutText(groupName, 20)}…`}から`,
        e.title,
        cardWhen(e),
        ...(e.place ? [`場所：${e.place}`] : []),
        "仮の予定として入れています",
      ],
    ),
  /** M-31 グループの［参加］を押した人へ */
  m31Joined: (e: Saved, listUri: string | null, already = false): OutgoingMessage =>
    withCard(
      {
        text: already
          ? `${savedText(e)}は、もう予定に入っています。`
          : `${savedText(e)}を予定に追加しました。`,
        quickReply: listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined,
      },
      already ? "予定に入っています" : "予定を追加しました",
      [e.title, cardWhen(e)],
    ),
  /** M-32 予定を変更したお知らせ（v1.15）。reason は「〇〇で予定が変わった」など */
  m32Changed: (
    before: Saved & Pick<ScheduleEvent, "place">,
    after: Saved & Pick<ScheduleEvent, "place">,
    reason: string,
    listUri: string | null,
  ): OutgoingMessage => {
    const show = (e: Saved & Pick<ScheduleEvent, "place">) => `${cardWhen(e)}${e.place ? ` ${e.place}` : ""}`;
    return withCard(
      {
        text: `${reason}ので、${after.title}を「${show(before)}」から「${show(after)}」に変更しました。`,
        quickReply: listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined,
      },
      "予定を変更しました",
      [after.title, `変更前：${show(before)}`, `変更後：${show(after)}`, `理由：${reason}`],
    );
  },
  /** M-33 予定を外したお知らせ（v1.15） */
  m33Removed: (e: Saved, reason: string, listUri: string | null): OutgoingMessage =>
    withCard(
      {
        text: `${reason}ので、${savedText(e)}を予定から外しました。`,
        quickReply: listUri ? [{ label: "予定一覧を開く", uri: listUri }] : undefined,
      },
      "予定を外しました",
      [e.title, cardWhen(e), `理由：${reason}`],
    ),
  /** M-18 バイト先の選択 */
  m18ChooseWorkplace: (names: string[], pendingId: string): OutgoingMessage =>
    withCard(
      {
        text: "どのバイト先のシフト表ですか？",
        quickReply: buttons(pendingId, names),
      },
      "バイト先の選択",
    ),
  /** M-19 交代の確認（依頼側） */
  m19RemoveShift: (groupName: string, e: ScheduleEvent, pendingId: string): OutgoingMessage =>
    withCard(
      {
        text: `${groupName}で、あなたの${formatJp(e.date)}${spanText(e)}のシフトの交代が決まったようです。このシフトを外しますか？`,
        quickReply: buttons(pendingId, ["外す", "外さない"]),
      },
      "シフトを外しますか？",
    ),
  /** M-20 送り直しの案内 */
  m20Retry: (): OutgoingMessage => ({
    text: "登録しませんでした。日付がずれていた場合は「11/21 11時 天神」のように日付を入れて送ってください。",
  }),
  /** M-21 バイト先の設定 */
  m21SetWorkplace: (groupName: string, settingsUri: string | null): OutgoingMessage => ({
    text: `${groupName}にBotを追加しました。このグループをバイト先に設定しますか？`,
    quickReply: settingsUri ? [{ label: "設定する", uri: settingsUri }] : undefined,
  }),
  /** M-22 かぶるかも */
  /** M-22 かぶるかも。相手が何件あっても1通にまとめる（3章。#21） */
  m22Maybe: (a: ScheduleEvent, ...others: ScheduleEvent[]): OutgoingMessage => {
    const [b] = others;
    if (!b) throw new Error("m22Maybe には相手の予定が要ります");
    const names = others.map((o) => `${o.title}（${spanText(o)}）`).join("、");
    const text = `${formatJp(a.date)}の${a.title}（${spanText(a)}）は、${names}とかぶるかもしれません。`;
    return {
      text,
      flex: clashCard({
        tone: "maybe",
        title: "かぶるかもしれません",
        newEvent: a,
        existing: others,
        band: clashBand("maybe", a, b),
        note: others.length === 1 ? (maybeReason(a, b) ?? text) : text,
      }),
    };
  },
  /** M-22 間が短い。first が終わってから second まで。newIsFirst は first が新規の予定か */
  m22ShortGap: (
    first: ScheduleEvent,
    second: ScheduleEvent,
    minutes: number,
    newIsFirst = true,
  ): OutgoingMessage => {
    // 間が0分（終わってすぐ次の予定）は「0分しかありません」と言わない（#31-8）
    const text =
      minutes === 0
        ? `${first.title}が終わってすぐ${second.title}です。`
        : `${first.title}が終わってから${second.title}まで${minutes}分しかありません。`;
    const [a, b] = newIsFirst ? [first, second] : [second, first];
    return {
      text,
      flex: clashCard({
        tone: "shortGap",
        title: minutes === 0 ? "間がありません" : `間が${minutes}分しかありません`,
        newEvent: a,
        existing: [b],
        band: clashBand("shortGap", a, b),
        note: text,
      }),
    };
  },
  /** M-23 提案の段階のお知らせ。lines は「その日は…」などの文（notify.ts で作る） */
  m23Proposal: (
    groupName: string,
    candidates: { label: string; swap: boolean; lines: string[] }[],
  ): OutgoingMessage => ({
    text: candidates
      .map((c) => {
        const head = c.swap
          ? `${groupName}で${c.label}のシフトの交代が依頼されています。`
          : `${groupName}で「${c.label}」が提案されています。`;
        return [head, ...c.lines].join("\n");
      })
      .join("\n\n"),
  }),
  /** M-24 同じ予定の確認 */
  m24Same: (a: ScheduleEvent, b: ScheduleEvent, pendingId: string): OutgoingMessage =>
    withCard(
      {
        text: `${whenText(a)}の${a.title}と${b.title}は同じ予定ですか？`,
        quickReply: buttons(pendingId, ["同じ", "別の予定"]),
      },
      "同じ予定の確認",
    ),
  /** M-25 交代の転送のお願い */
  m25SwapForward: (groupName: string, manualUri: string | null): OutgoingMessage => ({
    text:
      `${groupName}で、あなたがシフトの交代を引き受けたようです。交代するシフトの日時が分からなかったので、` +
      "日時が分かる発言（依頼の発言や、店長からの連絡など）を10分以内にここに転送してください。",
    quickReply: manualUri ? [{ label: "時間を自分で入れる", uri: manualUri }] : undefined,
  }),
  /**
   * M-25b 交代の転送に時刻がなかった（仕様書にない。2026/12/11 リーダー確認済み）。
   * 日付は分かっているので、時刻だけ送ってもらう。
   */
  m25bSwapNeedTime: (date: string, manualUri: string | null): OutgoingMessage => ({
    text:
      `${formatJp(date)}のシフトの時刻が分かりませんでした。` +
      "「18時〜22時」のように時刻を送るか、［時間を自分で入れる］から追加してください。",
    quickReply: manualUri ? [{ label: "時間を自分で入れる", uri: manualUri }] : undefined,
  }),
  /** M-26 参加する予定の選択 */
  m26ChooseJoin: (
    groupName: string,
    replyText: string,
    events: ScheduleEvent[],
    pendingId: string,
  ): OutgoingMessage =>
    withCard(
      {
        text: `${groupName}で「${replyText}」と送りましたね。どの予定に参加しますか？`,
        quickReply: buttons(pendingId, [
          ...events.map((e) => `${formatJp(e.date)} ${e.title}`),
          "どれでもない",
        ]),
      },
      "どの予定に参加しますか？",
    ),
  /** ［文面を見る］を LIFF なしで押したとき：文面をそのまま出す（長押しでコピーして送ってもらう） */
  draftsAsText: (drafts: string[]): OutgoingMessage[] => drafts.slice(0, 5).map((d) => ({ text: d })),
};

/** 曜日つきの短い日付（M-08 などで使う） */
export const dayLabel = (date: string) => `${weekdayJp(date)}曜`;
