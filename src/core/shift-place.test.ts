// トークでシフトを登録するとき、どのバイト先のシフトかを決めるテスト（2026/12/11 リーダー確認済み）
import { describe, expect, it } from "vitest";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { handleDirectMessage } from "./direct.js";
import { handlePostback } from "./postback.js";

const say = "明日18時から22時バイト";
const reads = {
  [say]: readResult("planDecided", [
    { title: "バイト", kind: "shift", date: "2026-11-19", startTime: "18:00", endTime: "22:00" },
  ]),
  明日18時から22時カフェ: readResult("planDecided", [
    { title: "カフェ", kind: "shift", date: "2026-11-19", startTime: "18:00", endTime: "22:00" },
  ]),
};
const msg = (text: string) => ({
  userId: "U1",
  replyToken: "r",
  messageId: `m-${text}`,
  type: "text" as const,
  text,
});

async function withPlaces(names: string[]) {
  const t = createTestDeps({ reads });
  for (const [i, name] of names.entries()) {
    await t.users.saveWorkplace({
      workplaceId: `w${i + 1}`,
      userId: "U1",
      name,
      nameOnShiftTable: "山田",
      groupId: null,
    });
  }
  return t;
}

describe("トークでのシフト登録とバイト先", () => {
  it("バイト先がないときは、いつもの確認（M-03）に設定の案内を添える", async () => {
    const t = await withPlaces([]);
    await handleDirectMessage(msg(say), t.deps);
    expect(JSON.stringify(t.messenger.last()?.flex)).toContain("バイト先を登録すると");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]).toMatchObject({ title: "バイト", workplaceId: null });
  });

  it("バイト先が1つなら、そのバイト先のシフトとして確認する", async () => {
    const t = await withPlaces(["カフェ"]);
    await handleDirectMessage(msg(say), t.deps);
    expect(JSON.stringify(t.messenger.last()?.flex)).toContain("カフェのシフト");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]).toMatchObject({ title: "カフェのシフト", workplaceId: "w1" });
  });

  it("バイト先が2つ以上なら、どのバイト先か聞き、押したバイト先でそのまま登録する", async () => {
    const t = await withPlaces(["カフェ", "塾"]);
    await handleDirectMessage(msg(say), t.deps);
    expect(t.messenger.last()?.text).toBe("11/19(木) 18:00〜22:00のシフトは、どのバイト先ですか？");
    expect(t.messenger.last()?.quickReply?.map((b) => b.label)).toEqual([
      "カフェで登録",
      "塾で登録",
      "バイト先なしで登録",
      "登録しない",
    ]);
    await handlePostback({ userId: "U1", data: t.button("塾で登録"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]).toMatchObject({ title: "塾のシフト", workplaceId: "w2" });
    expect(t.messenger.last()?.text).toContain("を登録しました。");
  });

  it("［バイト先なしで登録］ならそのまま、［登録しない］なら登録しない", async () => {
    const t = await withPlaces(["カフェ", "塾"]);
    await handleDirectMessage(msg(say), t.deps);
    await handlePostback({ userId: "U1", data: t.button("バイト先なしで登録"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]).toMatchObject({ title: "バイト", workplaceId: null });

    const t2 = await withPlaces(["カフェ", "塾"]);
    await handleDirectMessage(msg(say), t2.deps);
    await handlePostback({ userId: "U1", data: t2.button("登録しない"), replyToken: "r" }, t2.deps);
    expect(t2.events.all()).toHaveLength(0);
  });

  it("発言にバイト先の名前があれば、聞かずにそのバイト先にする", async () => {
    const t = await withPlaces(["カフェ", "塾"]);
    await handleDirectMessage(msg("明日18時から22時カフェ"), t.deps);
    expect(t.messenger.last()?.text).toContain("で合ってる？");
    await handlePostback({ userId: "U1", data: t.button("はい"), replyToken: "r" }, t.deps);
    expect(t.events.all()[0]).toMatchObject({ title: "カフェのシフト", workplaceId: "w1" });
  });
});
