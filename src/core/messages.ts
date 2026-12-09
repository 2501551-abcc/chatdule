// 返信の文（仕様書 4-2 応答メッセージ一覧）。担当：E
// 文を変えるときは、先に仕様書の 4-2 を直してから、ここを直す。
// TODO（担当E）: M-01〜M-26 の残りを足す。ボタンは quickReply の data に「操作名:ID」を入れる。
import { formatJp, type ScheduleEvent } from "../shared/index.js";
import type { OutgoingMessage } from "./ports.js";

const when = (e: Pick<ScheduleEvent, "date" | "startTime">) => formatJp(e.date, e.startTime);

export const messages = {
  /** M-02 使い方 */
  m02Usage: (): OutgoingMessage => ({
    text:
      "【使い方】①バイトや友だちのグループにこのアカウントを追加する　" +
      "②追加できないトークの予定やシフト表の画像は、ここに転送する　" +
      "③「来週空いてる時間は？」と聞くと、空き時間をお答えします",
  }),
  /** M-03 予定の確認 */
  m03Confirm: (
    e: Pick<ScheduleEvent, "date" | "startTime" | "place">,
    pendingId: string,
  ): OutgoingMessage => ({
    text: e.place ? `${when(e)} ${e.place}で合ってる？` : `${when(e)}で合ってる？`,
    quickReply: [
      { label: "はい", data: `confirm:${pendingId}` },
      { label: "いいえ", data: `reject:${pendingId}` },
    ],
  }),
  /** M-04 登録完了 */
  m04Saved: (e: ScheduleEvent): OutgoingMessage => ({ text: `${when(e)} ${e.title}を登録しました。` }),
  /** M-06 かぶり通知（調整案は TODO：F-08） */
  m06Clash: (a: ScheduleEvent, b: ScheduleEvent): OutgoingMessage => ({
    text: `${when(a)}の${a.title}と、${b.title}（${b.startTime ?? ""}〜${b.endTime ?? ""}）がかぶってます。`,
  }),
  /** M-07 予定が見つからない */
  m07NotFound: (): OutgoingMessage => ({
    text: "予定が見つかりませんでした。日時が書かれた発言を送ってください。",
  }),
  /** M-10 未対応の操作 */
  m10Unsupported: (): OutgoingMessage => ({
    text: "予定が書かれた発言を転送するか、「使い方」と送ってください。",
  }),
  /** M-13 予定一覧 */
  m13List: (): OutgoingMessage => ({
    text: "登録されている予定は、こちらから確認・修正できます。",
    quickReply: [{ label: "予定一覧を開く", data: "openList" }],
  }),
  /** M-20 送り直しの案内 */
  m20Retry: (): OutgoingMessage => ({
    text: "登録しませんでした。日付がずれていた場合は「11/21 11時 天神」のように日付を入れて送ってください。",
  }),
};
