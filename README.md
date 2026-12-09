# LINE予定かぶり防止bot（チーム Chatdule）

バイトを掛け持ちする学生のための、予定のかぶりを防ぐ LINE bot。
仕様はシステム仕様書、作業の分担は WBS を見る。**コードを書く前に `AGENTS.md` を読む。**

## はじめての準備（Windows・1回だけ）

1. **Node.js 22** を入れる：https://nodejs.org/ から「LTS」をダウンロードしてインストール
2. **Git** を入れる：https://git-scm.com/ からインストール（設定はそのままで OK）
3. **VS Code** でこのリポジトリを開く
   - VS Code の左の「ソース管理」→「リポジトリのクローン」→ このリポジトリの URL を貼る
4. VS Code の上のメニュー「ターミナル」→「新しいターミナル」を開いて、次を打つ

```
npm install
```

（`npm install`＝このプロジェクトに必要な部品をまとめてダウンロードする）

## よく使うコマンド

| コマンド         | 意味                                                                   |
| ---------------- | ---------------------------------------------------------------------- |
| `npm run fake`   | **LINE のなりきりツール**。AWS・LINE・APIキーなしで bot と会話を試せる |
| `npm test`       | テストを動かす                                                         |
| `npm run check`  | PR の前にこれ。型・書き方・見た目・テストを全部チェック（CI と同じ）   |
| `npm run format` | 見た目（スペースや改行）を自動でそろえる                               |

## 作業の流れ

1. WBS で自分の作業を確認し、GitHub の Issue を作る（テンプレート「作業（機能ID）」を使う）
2. ブランチを作る（名前は機能IDから：`f-07-clash`）
3. 作る → `npm run check` が通るまで直す
4. PR を出す（テンプレートのチェック欄を埋める）→ 1人に見てもらう → main に入れる

AI を使うときは：VS Code の AI や Claude Code・Cursor は `AGENTS.md` を自動で読む。
ChatGPT などのサイトを使うときは `docs/AI_PROMPT.md` の文を最初に貼る。

## 見本で動く仕組み

本物の LINE・Claude API・DB がなくても開発できるように、見本が用意してある。

- `fixtures/ai/` … AI の返事の見本。新しい文を試したいときはここに足す
- `fixtures/line/` … LINE から届くデータの見本
- `src/adapters/fake-ai.ts`・`memory.ts` … AI と DB の代わり

本物を使うのは本番（チームの AWS アカウント）だけ。手順は `docs/DEPLOY.md`。

## 秘密情報

LINE のトークンや Claude API のキーは **絶対にコードやコミットに書かない**。
手元で本物を使うときは `.env.example` をコピーして `.env` を作り、そこに書く（GitHub には上がらない）。
