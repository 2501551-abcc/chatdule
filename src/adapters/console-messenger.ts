// LINE の代わり。送るはずのメッセージを画面に出す（npm run fake とテスト用）。
// Lambda の上（USE_FAKES=true）では hideBody にして、本文をログに出さない（仕様書 6章・#30-8）。
import type { Messenger, OutgoingMessage } from "../core/ports.js";

export function createConsoleMessenger(
  print: (line: string) => void = console.log,
  opts: { hideBody?: boolean } = {},
): Messenger & {
  last(): OutgoingMessage | undefined;
  /** 送ったメッセージ（宛先つき） */
  sent: { to: string; kind: "reply" | "push"; message: OutgoingMessage }[];
  /** グループのメンバー（isGroupMember の答え）。テストで足す */
  members: Set<string>;
  /** グループの人数（getGroupMemberCount の答え）。テストで足す */
  memberCounts: Map<string, number>;
} {
  const sent: { to: string; kind: "reply" | "push"; message: OutgoingMessage }[] = [];
  const members = new Set<string>();
  const memberCounts = new Map<string, number>();
  const show = (kind: "reply" | "push", to: string, ms: OutgoingMessage[]) => {
    for (const m of ms) {
      sent.push({ to, kind, message: m });
      if (opts.hideBody) {
        // 宛先（LINE のユーザーID）も本文も出さない。送ったことと長さだけ
        print(
          `Bot（${kind === "reply" ? "応答" : "プッシュ"}）${m.text.length}文字${m.flex ? "・カード" : ""}`,
        );
        continue;
      }
      print(`\n🤖 Bot（${kind === "reply" ? "応答" : "プッシュ"} → ${to}）\n${m.text}`);
      if (m.flex) print("（カードの形で表示されます）");
      if (m.quickReply) print(m.quickReply.map((q) => `［${q.label}］`).join(" "));
    }
  };
  return {
    async reply(token, ms) {
      show("reply", token, ms);
    },
    async push(userId, ms) {
      show("push", userId, ms);
    },
    async getContent() {
      return { data: new Uint8Array(), mediaType: "image/png" };
    },
    async isGroupMember(groupId, userId) {
      return members.has(`${groupId}#${userId}`) || members.has(`*#${userId}`);
    },
    async getGroupName() {
      return "テストのグループ";
    },
    async getGroupMemberCount(groupId) {
      return memberCounts.get(groupId) ?? null;
    },
    last: () => sent.at(-1)?.message,
    sent,
    members,
    memberCounts,
  };
}
