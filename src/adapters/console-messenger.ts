// LINE の代わり。送るはずのメッセージを画面に出す。
import type { Messenger, OutgoingMessage } from "../core/ports.js";

export function createConsoleMessenger(print: (line: string) => void = console.log): Messenger & {
  last(): OutgoingMessage | undefined;
} {
  let lastMessage: OutgoingMessage | undefined;
  const show = (kind: string, to: string, ms: OutgoingMessage[]) => {
    for (const m of ms) {
      lastMessage = m;
      print(`\n🤖 Bot（${kind} → ${to}）\n${m.text}`);
      if (m.quickReply) print(m.quickReply.map((q) => `［${q.label}］`).join(" "));
    }
  };
  return {
    async reply(token, ms) {
      show("応答", token, ms);
    },
    async push(userId, ms) {
      show("プッシュ", userId, ms);
    },
    last: () => lastMessage,
  };
}
