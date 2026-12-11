// Bot をメンションしたときの参加確認（M-29〜M-31。v1.13）のテスト
import { describe, expect, it } from "vitest";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { stripBotMention } from "../functions/processor/index.js";
import { handleGroupPostback, handleGroupText } from "./group.js";
import { handlePostback } from "./postback.js";
import { makeEvent } from "./test-helpers.js";

const G = "G1";
const plan = readResult("planDecided", [
  { title: "天神に集合", date: "2026-11-19", startTime: "09:00", place: "天神" },
]);

/** A・B・C・D が Bot の利用者で、グループのメンバー */
async function setup(events = [] as ReturnType<typeof makeEvent>[]) {
  const t = createTestDeps({ reads: { "明日、天神に9時集合": plan }, events });
  for (const u of ["A", "B", "C", "D"]) {
    await t.addUser(u);
    t.messenger.members.add(`${G}#${u}`);
    await handleGroupText({ groupId: G, userId: u, text: "こんにちは", messageId: `hi-${u}` }, t.deps);
  }
  await handleGroupText(
    {
      groupId: G,
      userId: "A",
      text: "明日、天神に9時集合",
      messageId: "m1",
      mentionsBot: true,
      replyToken: "rt",
    },
    t.deps,
  );
  const inviteData = (label: string) => {
    const card = t.messenger.sent.find((s) => s.to === "rt")?.message;
    const b = card?.quickReply?.find((q) => q.label === label);
    if (!b || !("data" in b)) throw new Error("ボタンがありません");
    return b.data;
  };
  const statusOf = (u: string) => t.events.all().find((e) => e.userId === u)?.status ?? "なし";
  const pushedTo = (u: string) => t.messenger.sent.filter((s) => s.to === u).map((s) => s.message.text);
  return { ...t, inviteData, statusOf, pushedTo };
}

describe("メンションでの参加確認（M-29）", () => {
  it("メンションを取った文を読む", () => {
    expect(stripBotMention("@chatdule 明日、天神に9時集合", [{ index: 0, length: 9, isSelf: true }])).toEqual(
      {
        text: "明日、天神に9時集合",
        mentionsBot: true,
      },
    );
    expect(stripBotMention("@B 明日", [{ index: 0, length: 2, isSelf: false }]).mentionsBot).toBe(false);
  });

  it("グループに参加確認を返し、言い出した人は確定（M-31で知らせる）・ほかの人は仮の予定と招待（M-30）", async () => {
    const t = await setup();
    const card = t.messenger.sent.find((s) => s.to === "rt")?.message;
    expect(card?.quickReply).toEqual([
      expect.objectContaining({ label: "参加", displayText: "参加します" }),
      expect.objectContaining({ label: "不参加", displayText: "不参加です" }),
    ]);
    expect(["A", "B", "C", "D"].map(t.statusOf)).toEqual([
      "confirmed",
      "tentative",
      "tentative",
      "tentative",
    ]);
    expect(t.pushedTo("A")).toEqual(["11/19(木) 09:00 天神に集合を予定に追加しました。"]);
    expect(t.pushedTo("D")[0]).toContain("の招待が来ています。参加しますか？");
  });

  it("［参加］で確定して1対1で知らせ、［不参加］で消して知らせる。押さない人は仮の予定のまま", async () => {
    const t = await setup();
    await handleGroupPostback(t.deps, { groupId: G, userId: "B", data: t.inviteData("参加") });
    await handleGroupPostback(t.deps, { groupId: G, userId: "C", data: t.inviteData("不参加") });
    expect([t.statusOf("B"), t.statusOf("C"), t.statusOf("D")]).toEqual(["confirmed", "なし", "tentative"]);
    expect(t.pushedTo("B").at(-1)).toContain("を予定に追加しました。");
    expect(t.pushedTo("C").at(-1)).toContain("［不参加］を押したので、");
  });

  it("招待（M-30）の［参加する］でも確定できる", async () => {
    const t = await setup();
    await handlePostback({ userId: "D", data: t.button("参加する", "D") }, t.deps);
    expect(t.statusOf("D")).toBe("confirmed");
  });

  it("同じ人が2回［参加］を押しても、追加は1回。2回目は「もう予定に入っています」", async () => {
    const t = await setup();
    await handleGroupPostback(t.deps, { groupId: G, userId: "B", data: t.inviteData("参加") });
    await handleGroupPostback(t.deps, { groupId: G, userId: "B", data: t.inviteData("参加") });
    expect(t.pushedTo("B").filter((x) => x?.includes("追加しました"))).toHaveLength(1);
    expect(t.pushedTo("B").at(-1)).toContain("は、もう予定に入っています。");
  });

  it("言い出した人が［参加］を押しても、押したことが分かるように知らせる", async () => {
    const t = await setup();
    await handleGroupPostback(t.deps, { groupId: G, userId: "A", data: t.inviteData("参加") });
    expect(t.pushedTo("A").at(-1)).toContain("は、もう予定に入っています。");
  });

  it("ボタンで出た「参加します」の発言を先に処理しても、［参加］の知らせは届く", async () => {
    const t = await setup();
    await handleGroupText({ groupId: G, userId: "B", text: "参加します", messageId: "m2" }, t.deps);
    await handleGroupPostback(t.deps, { groupId: G, userId: "B", data: t.inviteData("参加") });
    expect(t.statusOf("B")).toBe("confirmed");
    expect(t.pushedTo("B").at(-1)).toMatch(/予定に(追加しました|入っています)/);
  });

  it("Bot を友だち追加していない人が押しても、何もしない", async () => {
    const t = await setup();
    const before = t.events.all().length;
    await handleGroupPostback(t.deps, { groupId: G, userId: "Z", data: t.inviteData("参加") });
    expect(t.events.all()).toHaveLength(before);
  });

  it("日時が分からなければ、グループにそう返す（M-29b）", async () => {
    const t = createTestDeps({ reads: { 天神行こう: readResult("none") } });
    await handleGroupText(
      { groupId: G, userId: "A", text: "天神行こう", messageId: "m1", mentionsBot: true, replyToken: "rt" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toContain("日時が分かりませんでした");
  });
});
