// 開発しながら調整する値（仕様書 D-12・3章「かぶりの判定ルール」「空き時間の出し方」）。
// 値を変えるときはここだけ直す。テストでは別の値を渡して試せる。

export interface ScheduleConfig {
  /** 提案の段階のお知らせ（F-23・M-23）で見る前後の時間（分） */
  proposalWindowMinutes: number;
  /** 終わり未定の予定の開始から、この時間（分）未満に始まる予定は「かぶるかも」（M-22。v1.14） */
  openEndMaybeMinutes: number;
  /** 予定の間が短いと知らせる（M-22）しきい値（分）。これ未満なら知らせる */
  shortGapMinutes: number;
  /** あいまいな時刻の範囲（0時からの分）。朝 6:00〜10:00 など */
  vagueRanges: Record<"morning" | "noon" | "afternoon" | "evening" | "night", { start: number; end: number }>;
  /** 空き時間を判定する単位（分）。15・30・60 など */
  slotMinutes: number;
  /** 空き時間を数える1日の時間帯（0時からの分）。仕様書では未定。決まるまでは 8:00〜23:00 */
  freeDayStart: number;
  freeDayEnd: number;
  /** 日時の提案に同意を待つ時間（時間。Issue #5・v1.17） */
  proposalWatchHours: number;
  /** 交代の依頼の後に見る発言の数（F-05） */
  swapWatchCount: number;
  /** 交代の転送を待つ時間（秒。F-24） */
  swapForwardSeconds: number;
  /** ボタンが押されるのを待つ時間（秒）。仕様書では未定なので 1日 */
  pendingSeconds: number;
  /** 発言の ID を一時保存する期間（秒）。仕様書では未定なので 7日 */
  messageLogSeconds: number;
}

export const defaultConfig: ScheduleConfig = {
  proposalWindowMinutes: 120,
  openEndMaybeMinutes: 3 * 60,
  shortGapMinutes: 30,
  vagueRanges: {
    morning: { start: 6 * 60, end: 10 * 60 },
    noon: { start: 11 * 60, end: 14 * 60 },
    afternoon: { start: 12 * 60, end: 18 * 60 },
    evening: { start: 16 * 60, end: 19 * 60 },
    night: { start: 18 * 60, end: 23 * 60 },
  },
  slotMinutes: 15,
  proposalWatchHours: 12,
  freeDayStart: 8 * 60,
  freeDayEnd: 23 * 60,
  swapWatchCount: 5,
  swapForwardSeconds: 10 * 60,
  pendingSeconds: 24 * 60 * 60,
  messageLogSeconds: 7 * 24 * 60 * 60,
};
