# AGENTS.md — このリポジトリで作業する AI とメンバーへのルール

チーム Chatdule の「LINE予定かぶり防止bot」。仕様は `docs/` の仕様書（システム仕様書）が正しい。
コードを書く前に、このファイルを最後まで読むこと。

## 一番大事なルール

1. **データの形は `src/shared/schemas.ts` だけで決める。** 同じ形の型をほかの場所で作り直さない。形を変えたいときは、そのファイルを直す PR を先に出す（リーダーの確認が必要）。
2. **日時は `src/shared/time.ts` の関数だけで扱う。** `new Date()` を直接使わない（日本時間のずれを防ぐため。ESLint で止まる）。
3. **`any` は使わない。** 分からない形は `unknown` で受けて、スキーマ（zod）で検査する。
4. **AI の返事は必ずスキーマで検査してから使う。**
5. **秘密情報（LINE のトークン、Claude API のキー、AWS の鍵）をコードやコミットに書かない。** `.env` に書く（GitHub には上がらない）。
6. **1つの PR は機能ID 1つ分まで。** 例：「F-07 かぶり判定」だけ。大きく作らない。
7. **PR の前に `npm run check` が通ること。** 通らないものは main に入らない。
8. **仕様書にないことを勝手に足さない。** 分からないところは Issue に質問を書く。

## 用語の対応表（日本語 → コードの名前）

| 仕様書の言葉                                   | コードの名前                                           |
| ---------------------------------------------- | ------------------------------------------------------ |
| 予定                                           | `ScheduleEvent`（変数は `event`）                      |
| シフト                                         | `kind: "shift"` の予定                                 |
| 遊び／その他                                   | `kind: "play"` ／ `kind: "other"`                      |
| 確定の予定／仮の予定                           | `status: "confirmed"` ／ `status: "tentative"`         |
| 利用者                                         | `BotUser`（`userId` は LINE のユーザーID）             |
| バイト先                                       | `Workplace`                                            |
| シフト表での自分の名前                         | `nameOnShiftTable`                                     |
| 終わり未定                                     | `endTime: null`                                        |
| 日付だけ・終日                                 | `startTime: null`                                      |
| あいまいな時刻（朝・夕方など）                 | `vagueTime`                                            |
| かぶり（確実／かぶるかも／間が短い／同じ予定） | `ClashKind`：`certain` / `maybe` / `shortGap` / `same` |
| 返信メッセージ M-xx                            | `messages.mxxName()`（`src/core/messages.ts`）         |

新しい言葉が出てきたら、この表に足してから使う。

## フォルダの役割

```
src/
  shared/     データの形（schemas.ts）と日時（time.ts）。一番下の層。ほかのフォルダを読み込まない
  core/       ロジック（判定・流れ・返信の文）。外の世界（LINE・AI・DB）に直接さわらない
    ports.ts  外の世界との差し込み口の型。core はこの型だけを使う
  adapters/   外の世界との接続（Claude API・LINE・DB）と、その見本（fake・memory）
  functions/  Lambda の入口（① 受付・② 処理・③ カレンダー・④ 画面用）
apps/liff/    LIFF の画面（Next.js）
fixtures/     見本のデータ（LINE から届く形、AI の返事）
tools/        手元で試すための道具（npm run fake）
infra/        AWS の構成（template.yaml）。Learner Lab にデプロイするときに使う
scripts/      Lambda に上げる形にまとめる道具（npm run build:lambda）
```

core から adapters を読み込むと ESLint で止まる（テストは除く）。

## テスト

- ロジック（`src/core`）には必ずテストを書く。名前は `〇〇.test.ts`、説明は日本語。
- 仕様書のルール1つにテスト1つ以上。例：「終了と開始が同じならかぶらない」。
- 本物の LINE・AI・DB は使わない。`adapters/fake-ai.ts`・`adapters/memory.ts` の見本を差し込む。

## 担当（WBS より）

| 記号 | 担当               | 主なファイル                                                 |
| ---- | ------------------ | ------------------------------------------------------------ |
| A    | リーダー・土台・AI | `src/shared/`、`src/adapters/claude-ai.ts`、`src/functions/` |
| B    | 言葉の処理と交代   | `src/core/prefilter.ts`、`src/core/direct.ts`、交代まわり    |
| C    | 判定のロジック     | `src/core/clash.ts`、空き時間、仮の予定                      |
| D    | LIFF の画面        | `apps/liff/`、④ 画面用 Lambda                                |
| E    | メッセージ・テスト | `src/core/messages.ts`、カレンダー、CI                       |

自分の担当外のファイルを大きく変えるときは、その担当に PR で確認してもらう。
