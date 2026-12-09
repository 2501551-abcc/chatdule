// LINE のなりきりツール。AWS・LINE・APIキーなしで、bot との1対1のトークを手元で試せる。
//   npm run fake
// 文を打つと bot が返事をする。ボタンが出たら、ボタンの文字（例：はい）を打つと押したことになる。
// 「今日」は 2026-11-18(水) に固定。11/21(土) 10:00〜13:00 に塾のシフトが入っている状態から始まる。
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { createConsoleMessenger } from "../src/adapters/console-messenger.js";
import { createFakeAi } from "../src/adapters/fake-ai.js";
import { createMemoryEventStore, createMemoryPendingStore } from "../src/adapters/memory.js";
import { handleConfirm, handleDirectText } from "../src/core/direct.js";
import type { Deps } from "../src/core/ports.js";
import { makeEvent } from "../src/core/test-helpers.js";

const USER = "U-test-a";
let n = 0;
const messenger = createConsoleMessenger();
const events = createMemoryEventStore([
  makeEvent({
    eventId: "shift-1",
    userId: USER,
    title: "塾のシフト",
    kind: "shift",
    date: "2026-11-21",
    startTime: "10:00",
    endTime: "13:00",
  }),
]);
const deps: Deps = {
  ai: createFakeAi(),
  events,
  pending: createMemoryPendingStore(),
  messenger,
  today: () => "2026-11-18",
  newId: () => `id-${++n}`,
};

console.log("LINE なりきりツール（終わるときは Ctrl + C）");
console.log("試せる文の例：土曜11時に天神ね ／ 土曜15時から博多でご飯 ／ 使い方 ／ おはよう");
const rl = createInterface({ input: stdin, output: stdout, prompt: "\n🙂 あなた > " });
rl.prompt();
for await (const line of rl) {
  const text = line.trim();
  if (text) {
    if (!stdin.isTTY) console.log(text);
    const button = messenger.last()?.quickReply?.find((q) => q.label === text);
    if (button) await handleConfirm({ userId: USER, data: button.data, replyToken: "fake" }, deps);
    else await handleDirectText({ userId: USER, text, replyToken: "fake" }, deps);
  }
  rl.prompt();
}
