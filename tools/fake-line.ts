// LINE のなりきりツール。AWS・LINE・APIキーなしで、bot との1対1のトークを手元で試せる。
//   npm run fake
// 文を打つと bot が返事をする。ボタンが出たら、ボタンの文字（例：はい）を打つと押したことになる。
// 「今日」は 2026-11-18(水) に固定。11/21(土) 10:00〜13:00 に塾のシフトが入っている状態から始まる。
// 「画像」と打つと、シフト表の画像を送ったことになる（AI は見本の2件を返す）。
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createTestDeps } from "../src/adapters/test-deps.js";
import { handleDirectMessage } from "../src/core/direct.js";
import { handlePostback } from "../src/core/postback.js";
import { makeEvent } from "../src/core/test-helpers.js";

const USER = "U-test-a";
const t = createTestDeps({
  print: console.log,
  events: [
    makeEvent({
      eventId: "shift-1",
      userId: USER,
      title: "塾のシフト",
      kind: "shift",
      date: "2026-11-21",
      startTime: "10:00",
      endTime: "13:00",
    }),
  ],
});
await t.users.saveWorkplace({
  workplaceId: "wp-1",
  userId: USER,
  name: "カフェ",
  nameOnShiftTable: "山田",
  groupId: null,
});

console.log("LINE なりきりツール（終わるときは Ctrl + C）");
console.log(
  "試せる文の例：土曜11時に天神ね ／ 土曜15時から博多でご飯 ／ 来週空いてる時間は？ ／ 画像 ／ 使い方",
);
const rl = createInterface({ input: stdin, output: stdout, prompt: "\n🙂 あなた > " });
rl.prompt();
let n = 0;
for await (const line of rl) {
  const text = line.trim();
  if (text) {
    if (!stdin.isTTY) console.log(text);
    const button = t.messenger.last()?.quickReply?.find((q) => q.label === text);
    const messageId = `msg-${++n}`;
    if (button && "data" in button) {
      await handlePostback({ userId: USER, data: button.data, replyToken: "fake" }, t.deps);
    } else if (text === "画像") {
      await handleDirectMessage({ userId: USER, replyToken: "fake", messageId, type: "image" }, t.deps);
    } else {
      await handleDirectMessage({ userId: USER, replyToken: "fake", messageId, type: "text", text }, t.deps);
    }
  }
  rl.prompt();
}
