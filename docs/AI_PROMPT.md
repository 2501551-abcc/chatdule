# チャットのAIを使うときのお約束文

ChatGPT・Claude などのサイトでコードを書かせるときは、**最初にこの文をまるごと貼り付けてから**頼む。
（VS Code の AI や Claude Code・Cursor などは `AGENTS.md` を自動で読むので不要）

---

これから TypeScript のコードを書いてもらいます。次のルールを必ず守ってください。

- データの形は、下に貼る `schemas.ts` の型だけを使う。新しい型を勝手に作らない。足りない項目があれば、コードを書く前に教えて。
- 日時は、下に貼る `time.ts` の関数だけで扱う。`new Date()` を直接使わない。
- `any` は使わない。分からない形は `unknown` で受けて zod で検査する。
- 名前は次の対応にそろえる：予定＝`ScheduleEvent`、仮の予定＝`status: "tentative"`、シフト＝`kind: "shift"`、終わり未定＝`endTime: null`。
- ロジックには vitest のテストを一緒に書く。テストの説明は日本語。
- APIキーなどの秘密情報をコードに書かない。
- 頼んだ機能以外のファイルを変えない。

（ここに `src/shared/schemas.ts` と `src/shared/time.ts` の中身を貼る）

頼みたいこと：（例：仕様書 F-09 の空き時間を出す関数を `src/core/free-time.ts` に作って）

---

AI が書いたコードは、貼り付けたあと必ず `npm run check` を通してから PR を出す。
