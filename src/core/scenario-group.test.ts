// グループの機能を、仕様書どおりの流れで通して試すテスト（2026/12/16 テストの日「2：グループの機能」）。
// AI は見本（読み取り結果をこちらで決める）。今日は 2026-11-18（水）09:00。土曜は 2026-11-21。
import { describe, expect, it } from "vitest";
import type { AiReadResult, Workplace } from "../shared/index.js";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import {
  handleGroupEdit,
  handleGroupPostback,
  handleGroupText,
  handleMemberLeft,
  handleUnsend,
} from "./group.js";
import { handlePostback } from "./postback.js";
import { makeEvent } from "./test-helpers.js";

const G = "G1";
const SAT = "2026-11-21";

interface Say {
  userId?: string;
  text: string;
  messageId: string;
  quotedMessageId?: string;
  mentionsBot?: boolean;
  replyToken?: string;
}

/** U1・U2・U3 が Bot の利用者で、グループのメンバー（3人とも一度発言している） */
async function setup(
  reads: Record<string, AiReadResult> = {},
  events = [] as ReturnType<typeof makeEvent>[],
) {
  const t = createTestDeps({ reads, events });
  for (const u of ["U1", "U2", "U3"]) {
    await t.addUser(u);
    t.messenger.members.add(`${G}#${u}`);
    await handleGroupText({ groupId: G, userId: u, text: "こんにちは", messageId: `hi-${u}` }, t.deps);
  }
  const calls: { text: string; proposal: unknown }[] = [];
  const read = t.deps.ai.readMessage.bind(t.deps.ai);
  t.deps.ai.readMessage = async (input) => {
    calls.push({ text: input.text, proposal: input.openProposal ?? null });
    return read(input);
  };
  const say = (s: Say) => handleGroupText({ groupId: G, ...s }, t.deps);
  const status = () =>
    Object.fromEntries(
      t.events
        .all()
        .slice()
        .sort((a, b) => a.userId.localeCompare(b.userId))
        .map((e) => [e.userId, e.status]),
    );
  const pushed = (u: string) => t.messenger.sent.filter((s) => s.to === u).map((s) => s.message.text);
  return { ...t, say, status, pushed, calls };
}

/** U1 がこのグループをバイト先のグループとして設定する（交代を見張るのはバイト先のグループだけ：#31-5） */
async function workplaceGroup(t: { users: { saveWorkplace(w: Workplace): Promise<void> } }) {
  await t.users.saveWorkplace({
    workplaceId: "w1",
    userId: "U1",
    name: "カフェ",
    nameOnShiftTable: "U1",
    groupId: G,
  });
}

const karaoke = readResult("planProposed", [{ title: "カラオケ", date: SAT, startTime: "18:00" }]);
const P = "土曜18時からカラオケどう？";

describe("提案への同意（Issue #5・v1.17）", () => {
  it("提案した人と同意した人は確定、ほかの利用者は仮の予定。M-28 はそれぞれの形で1通ずつ", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    expect(t.events.all()).toHaveLength(0);
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "confirmed", U3: "tentative" });
    expect(t.pushed("U1")).toEqual([
      expect.stringContaining("の話から、11/21(土) 18:00 カラオケを登録しました。"),
    ]);
    expect(t.pushed("U2")).toEqual([expect.stringContaining("を登録しました。")]);
    expect(t.pushed("U3")).toEqual([expect.stringContaining("仮の予定として入れています。参加しますか？")]);
  });

  // 直したリスク（#30-4）：期限を見本でも確かめる
  it("提案から12時間を過ぎた「おk」では登録しない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    t.setNow("2026-11-18", "21:00"); // ちょうど12時間後はまだ待つ
    expect(await t.temp.get(`proposal-watch#${G}`)).toBeTruthy();
    t.setNow("2026-11-18", "21:01");
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
  });

  it("提案した本人の「OK」では決めない。その後のほかの人の「いいよ」で決まる", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U1", text: "OK", messageId: "a0" });
    expect(t.events.all()).toHaveLength(0);
    await t.say({ userId: "U3", text: "いいよ", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative", U3: "confirmed" });
  });

  it("Bot を使っていない人の同意でも決まる（その人の予定は作らない）", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "X9", text: "賛成", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative", U3: "tentative" });
  });

  it("Bot を使っていない人の提案に利用者が同意すると、同意した人は確定、ほかは仮の予定", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "X9", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "いいね", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "tentative", U2: "confirmed", U3: "tentative" });
  });

  for (const word of ["それでいこう", "決まり！", "いこう", "了解", "オッケー", "りょ"]) {
    it(`同意の言葉「${word}」で決まる`, async () => {
      const t = await setup({ [P]: karaoke });
      await t.say({ userId: "U1", text: P, messageId: "p1" });
      await t.say({ userId: "U2", text: word, messageId: "a1" });
      expect(t.events.all()).toHaveLength(3);
    });
  }

  it("提案の発言へのリプライなら決まるが、別の発言へのリプライの「いいよ」では決めない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "いいよ", messageId: "a1", quotedMessageId: "other" });
    expect(t.events.all()).toHaveLength(0);
    await t.say({ userId: "U3", text: "いいよ", messageId: "a2", quotedMessageId: "p1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative", U3: "confirmed" });
  });

  it("決まった後の「いいよ」は参加の返事：仮の予定を確定して M-31 で知らせる", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    await t.say({ userId: "U3", text: "いいよ", messageId: "a2" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "confirmed", U3: "confirmed" });
    expect(t.pushed("U3").at(-1)).toContain("を予定に追加しました。");
    // 同じ予定が2つできていない
    expect(t.events.all()).toHaveLength(3);
  });

  it("新しい提案が出たら前の提案は忘れ、新しい提案の言い出した人が確定になる", async () => {
    const movie = readResult("planProposed", [{ title: "映画", date: "2026-11-22", startTime: "13:00" }]);
    const t = await setup({ [P]: karaoke, "日曜13時に映画どう？": movie });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "日曜13時に映画どう？", messageId: "p2" });
    await t.say({ userId: "U3", text: "おk", messageId: "a1" });
    expect(t.events.all().map((e) => e.title)).toEqual(["映画", "映画", "映画"]);
    expect(t.status()).toEqual({ U1: "tentative", U2: "confirmed", U3: "confirmed" });
  });

  it("同意を待つ時間は12時間（一時保存の期限）", async () => {
    const t = await setup({ [P]: karaoke });
    const ttl: number[] = [];
    const put = t.deps.temp.put.bind(t.deps.temp);
    t.deps.temp.put = async (key, value, sec) => {
      if (key.startsWith("proposal-watch#")) ttl.push(sec);
      return put(key, value, sec);
    };
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    expect(ttl).toEqual([12 * 60 * 60]);
  });

  // 直した不具合（#14）： 同意で決まった後、同じ予定をあらためて決める発言があると、仮の予定の人に同じ予定が2つでき、M-28 も2回届く
  it("同意で決まった後に「じゃあ土曜18時カラオケで決まり！」が来ても、同じ予定を二重に登録しない（#16）", async () => {
    const decided = readResult("planDecided", [{ title: "カラオケ", date: SAT, startTime: "18:00" }]);
    const t = await setup({ [P]: karaoke, "じゃあ土曜18時カラオケで決まり！": decided });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    await t.say({ userId: "U1", text: "じゃあ土曜18時カラオケで決まり！", messageId: "d1" });
    expect(t.events.all().filter((e) => e.userId === "U3")).toHaveLength(1);
    expect(t.pushed("U3").filter((x) => x?.includes("仮の予定として入れています"))).toHaveLength(1);
  });

  // 直した不具合（#15）： 「それで」だけで同意とみなすので、質問（「それで、何時にする？」）でも予定が決まってしまう
  it("「それで、何時にする？」は同意ではないので登録しない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "それで、何時にする？", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#15）： 「いく」が「いくら」の中にも見つかるので、値段の質問で予定が決まってしまう
  it("「いくらかかる？」は同意ではないので登録しない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "いくらかかる？", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#15）： 「行く？」という質問も同意とみなす（AI には渡さないが、同意として登録してしまう）
  it("「3人で行く？」は質問なので登録しない（AI にも渡さない）", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "3人で行く？", messageId: "a1" });
    expect(t.calls.map((c) => c.text)).toEqual([P]);
    expect(t.events.all()).toHaveLength(0);
  });

  // 直した不具合（#16）： 提案と関係のない「決まった予定」（本人のシフトなど）が出ると、待っている提案が消えてしまう
  it("提案の後に別の人のシフトの話が出ても、提案は待ち続け「おk」で決まる", async () => {
    const shift = readResult("planDecided", [
      { title: "バイト", kind: "shift", date: "2026-11-19", startTime: "18:00", endTime: "22:00" },
    ]);
    const t = await setup({ [P]: karaoke, 明日18時からバイト: shift });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U3", text: "明日18時からバイト", messageId: "s1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.events.all().filter((e) => e.title === "カラオケ")).toHaveLength(3);
  });

  it("候補が2つある提案（「15か16」）の「おけ」では登録しないが、提案は消さずに待つ", async () => {
    const sat = readResult("planProposed", [{ title: "遊ぶ", date: SAT, startTime: null }]);
    const two = readResult("planProposed", [
      { title: "遊ぶ", date: SAT, startTime: "15:00" },
      { title: "遊ぶ", date: SAT, startTime: "16:00" },
    ]);
    const t = await setup({ "土曜どう？": sat, "15か16やね": two });
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    await t.say({ userId: "U2", text: "15か16やね", messageId: "p2" });
    await t.say({ userId: "U1", text: "おけ", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
    expect(await t.temp.get(`proposal-watch#${G}`)).toMatchObject({ candidates: [{}, {}] });
  });

  it("ブロックした利用者には登録も通知もしない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.users.saveUser({ userId: "U3", displayName: "", calendarToken: "tok-U3", blocked: true });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "confirmed" });
    expect(t.pushed("U3")).toHaveLength(0);
  });

  it("ブロックした利用者の同意でも決まる（その人には登録しない）", async () => {
    const t = await setup({ [P]: karaoke });
    await t.users.saveUser({ userId: "U3", displayName: "", calendarToken: "tok-U3", blocked: true });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U3", text: "おk", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative" });
  });

  it("まだグループで発言していない利用者は、同意すると覚えられて確定になる", async () => {
    const t = await setup({ [P]: karaoke });
    await t.addUser("U4");
    t.messenger.members.add(`${G}#U4`);
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U4", text: "いいね", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative", U3: "tentative", U4: "confirmed" });
  });

  // #31-2 で決めた：提案の発言を送信取消したら、待っている提案も消す
  it("提案の発言を送信取消した後の「おk」では登録しない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await handleUnsend(t.deps, "p1");
    expect(await t.temp.get(`proposal-watch#${G}`)).toBeFalsy();
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
  });

  it("ほかの発言を送信取消しても、待っている提案は消えない", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await handleUnsend(t.deps, "hi-U2");
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    expect(t.events.all()).toHaveLength(3);
  });

  it("同意で決まった予定は、提案の発言を送信取消すると全員分消える（M-33）", async () => {
    const t = await setup({ [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    await handleUnsend(t.deps, "p1");
    expect(t.events.all()).toHaveLength(0);
    expect(t.pushed("U3").at(-1)).toContain("元の発言が送信取消された");
  });

  // 直した不具合（#17）： 同意で決まった後に提案の発言を編集すると、AI は「提案」と読むので、全員の予定が消えてしまう
  it("同意で決まった後に提案の発言を「土曜19時から」に編集したら、予定の時刻を直す（F-21）", async () => {
    const at19 = readResult("planProposed", [{ title: "カラオケ", date: SAT, startTime: "19:00" }]);
    const t = await setup({ [P]: karaoke, "土曜19時からカラオケどう？": at19 });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "おk", messageId: "a1" });
    await handleGroupEdit(
      { groupId: G, userId: "U1", text: "土曜19時からカラオケどう？", messageId: "p1" },
      t.deps,
    );
    expect(t.events.all().map((e) => e.startTime)).toEqual(["19:00", "19:00", "19:00"]);
  });
});

describe("提案が出ている間の「時」を書かない時刻（Issue #7・v1.18）", () => {
  const sat = readResult("planProposed", [{ title: "遊ぶ", date: SAT, startTime: null }]);
  const two = readResult("planProposed", [
    { title: "遊ぶ", date: SAT, startTime: "15:00" },
    { title: "遊ぶ", date: SAT, startTime: "16:00" },
  ]);
  const at16 = readResult("planDecided", [{ title: "遊ぶ", date: SAT, startTime: "16:00" }]);
  const reads = { "土曜どう？": sat, "15か16やね": two, "16でいこう": at16 };

  it("土曜どう？→15か16やね→おけ（登録しない）→16でいこう（16:00 で登録）", async () => {
    const t = await setup(reads);
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    await t.say({ userId: "U2", text: "15か16やね", messageId: "p2" });
    expect(t.calls[1]?.proposal).toEqual([
      { title: "遊ぶ", kind: "play", date: SAT, startTime: null, place: null },
    ]);
    await t.say({ userId: "U3", text: "おけ", messageId: "a1" });
    expect(t.events.all()).toHaveLength(0);
    await t.say({ userId: "U3", text: "16でいこう", messageId: "a2" });
    expect(t.calls.at(-1)?.proposal).toHaveLength(2);
    // #31-1：最初に提案した人（U1）と決めた人（U3）が確定。「15か16」と言った人（U2）は仮の予定
    expect(t.events.all().map((e) => [e.userId, e.startTime, e.status])).toEqual([
      ["U1", "16:00", "confirmed"],
      ["U2", "16:00", "tentative"],
      ["U3", "16:00", "confirmed"],
    ]);
    expect(await t.temp.get(`proposal-watch#${G}`)).toBeFalsy();
  });

  // #31-1：同じ日の言い直しのあと「おけ」で決まったら、最初に提案した人・言い直した人・同意した人が確定
  it("土曜どう？→土曜15時は？（言い直し）→おけ で、3人とも確定", async () => {
    const at15 = readResult("planProposed", [{ title: "遊ぶ", date: SAT, startTime: "15:00" }]);
    const t = await setup({ ...reads, "土曜15時は？": at15 });
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    await t.say({ userId: "U2", text: "土曜15時は？", messageId: "p2" });
    await t.say({ userId: "U3", text: "おけ", messageId: "a1" });
    expect(t.events.all().map((e) => [e.userId, e.startTime, e.status])).toEqual([
      ["U1", "15:00", "confirmed"],
      ["U2", "15:00", "confirmed"],
      ["U3", "15:00", "confirmed"],
    ]);
  });

  it("言い直した人以外なら、最初に提案した人の「おけ」でも決まる", async () => {
    const at15 = readResult("planProposed", [{ title: "遊ぶ", date: SAT, startTime: "15:00" }]);
    const t = await setup({ ...reads, "土曜15時は？": at15 });
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    await t.say({ userId: "U2", text: "土曜15時は？", messageId: "p2" });
    await t.say({ userId: "U1", text: "おけ", messageId: "a1" });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "confirmed", U3: "tentative" });
  });

  it("提案がないときの「16でいこう」「17でいい？」は AI に渡さない", async () => {
    const t = await setup(reads);
    await t.say({ userId: "U2", text: "16でいこう", messageId: "x1" });
    await t.say({ userId: "U2", text: "17でいい？", messageId: "x2" });
    expect(t.calls).toHaveLength(0);
    expect(t.events.all()).toHaveLength(0);
  });

  it("提案が出ていても、「1000円貸して」「2回目」「0.5」は AI に渡さない", async () => {
    const t = await setup(reads);
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    for (const [i, text] of ["1000円貸して", "2回目やね", "0.5倍", "30分くらい"].entries())
      await t.say({ userId: "U2", text, messageId: `n${i}` });
    expect(t.calls.map((c) => c.text)).toEqual(["土曜どう？"]);
  });

  it("「14〜18なら空いてる」は提案として F-23 のお知らせを出す（前後の予定がある人だけ）", async () => {
    const range = readResult("planProposed", [{ title: "遊ぶ", date: SAT, startTime: "14:00" }]);
    const busy = makeEvent({
      eventId: "b1",
      userId: "U3",
      title: "バイト",
      kind: "shift",
      date: SAT,
      startTime: "12:00",
      endTime: "13:30",
    });
    const t = await setup({ ...reads, "14〜18なら空いてる": range }, [busy]);
    await t.say({ userId: "U1", text: "土曜どう？", messageId: "p1" });
    await t.say({ userId: "U2", text: "14〜18なら空いてる", messageId: "p2" });
    expect(t.calls.at(-1)?.text).toBe("14〜18なら空いてる");
    expect(t.pushed("U3").at(-1)).toContain("「11/21(土) 14:00」が提案されています。");
    expect(t.pushed("U1").filter((x) => x?.includes("14:00"))).toHaveLength(0);
  });
});

describe("提案の段階のお知らせ（F-23・M-23）", () => {
  const busy = makeEvent({
    eventId: "b1",
    userId: "U2",
    title: "バイト",
    kind: "shift",
    date: SAT,
    startTime: "15:00",
    endTime: "17:00",
  });

  it("同じ提案（同じ日時）が続けて出ても、お知らせは1回だけ", async () => {
    const t = await setup({ [P]: karaoke, "土曜18時カラオケは？": karaoke }, [busy]);
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await t.say({ userId: "U3", text: "土曜18時カラオケは？", messageId: "p2" });
    expect(t.pushed("U2").filter((x) => x?.includes("が提案されています"))).toHaveLength(1);
    expect(t.pushed("U2")[0]).toContain("終わってから1時間あきます");
  });

  it("前後2時間を超える予定しかない人には送らない", async () => {
    const far = readResult("planProposed", [{ title: "カラオケ", date: SAT, startTime: "20:00" }]);
    const t = await setup({ 土曜20時カラオケ: far }, [busy]);
    await t.say({ userId: "U1", text: "土曜20時カラオケ", messageId: "p1" });
    expect(t.pushed("U2")).toHaveLength(0);
  });
});

describe("メンションでの参加確認（M-29〜M-31）", () => {
  const plan = readResult("planDecided", [
    { title: "天神に集合", date: "2026-11-19", startTime: "09:00", place: "天神" },
  ]);
  const M = "明日、天神に9時集合";
  const invite = async (t: Awaited<ReturnType<typeof setup>>, by = "U1") =>
    t.say({ userId: by, text: M, messageId: "inv1", mentionsBot: true, replyToken: "rt" });
  const inviteData = (t: Awaited<ReturnType<typeof setup>>, label: string, token = "rt") => {
    const card = [...t.messenger.sent].reverse().find((s) => s.to === token)?.message;
    const b = card?.quickReply?.find((q) => q.label === label);
    if (!b || !("data" in b)) throw new Error("ボタンがありません");
    return b.data;
  };

  it("グループに M-29、言い出した人は確定（M-31）、ほかは仮の予定と招待（M-30）", async () => {
    const t = await setup({ [M]: plan });
    await invite(t);
    expect(t.pushed("rt")[0]).toContain("参加しますか？");
    expect(t.status()).toEqual({ U1: "confirmed", U2: "tentative", U3: "tentative" });
    expect(t.pushed("U1")).toEqual(["11/19(木) 09:00 天神に集合を予定に追加しました。"]);
    expect(t.pushed("U2")[0]).toContain("の招待が来ています。参加しますか？");
  });

  it("［参加］で確定（M-31）、［不参加］で削除（M-33）。友だちでない人が押しても何もしない", async () => {
    const t = await setup({ [M]: plan });
    await invite(t);
    await handleGroupPostback(t.deps, { groupId: G, userId: "U2", data: inviteData(t, "参加") });
    await handleGroupPostback(t.deps, { groupId: G, userId: "U3", data: inviteData(t, "不参加") });
    await handleGroupPostback(t.deps, { groupId: G, userId: "X9", data: inviteData(t, "参加") });
    expect(t.status()).toEqual({ U1: "confirmed", U2: "confirmed" });
    expect(t.pushed("U2").at(-1)).toContain("を予定に追加しました。");
    expect(t.pushed("U3").at(-1)).toContain("［不参加］を押したので");
    expect(t.pushed("X9")).toHaveLength(0);
  });

  it("予定の言葉がないメンションは AI に渡さず M-29b を返す", async () => {
    const t = await setup({});
    await t.say({ userId: "U1", text: "こんにちは", messageId: "x1", mentionsBot: true, replyToken: "rt" });
    expect(t.calls).toHaveLength(0);
    expect(t.pushed("rt")[0]).toContain("日時が分かりませんでした");
  });

  it("Bot を使っていない人のメンションでも、利用者全員に仮の予定と招待を送る", async () => {
    const t = await setup({ [M]: plan });
    await invite(t, "X9");
    expect(t.status()).toEqual({ U1: "tentative", U2: "tentative", U3: "tentative" });
  });

  it("グループで「行けない」と返事したら仮の予定を消して知らせる（M-33）", async () => {
    const t = await setup({ [M]: plan });
    await invite(t);
    await t.say({ userId: "U2", text: "ごめん行けない", messageId: "r1" });
    expect(t.status()).toEqual({ U1: "confirmed", U3: "tentative" });
    expect(t.pushed("U2").at(-1)).toContain("参加しないと返事した");
  });

  // 直した不具合（#18）： ［参加］を押すとグループに出る「参加します」が、別に待っている提案への同意として扱われ、提案の予定が登録されてしまう
  it("別の提案を待っている間に M-29 の［参加］を押しても（「参加します」が出ても）、提案は登録しない", async () => {
    const t = await setup({ [M]: plan, [P]: karaoke });
    await t.say({ userId: "U1", text: P, messageId: "p1" });
    await invite(t, "U3");
    // ボタンを押すと、押した人の名前で「参加します」がグループに出る
    await t.say({ userId: "U2", text: "参加します", messageId: "r1" });
    await handleGroupPostback(t.deps, { groupId: G, userId: "U2", data: inviteData(t, "参加") });
    expect(t.events.all().filter((e) => e.title === "カラオケ")).toHaveLength(0);
    expect(t.events.all().find((e) => e.userId === "U2" && e.title === "天神に集合")?.status).toBe(
      "confirmed",
    );
  });

  // 仕様があいまい：仮の予定が2つあるときに［参加］を押すと、グループに出た「参加します」で M-26（どれに参加？）も届く
  it("（あいまい）仮の予定が2つある人が［参加］を押すと、今は M-26 も届く", async () => {
    const plan2 = readResult("planDecided", [{ title: "映画", date: "2026-11-22", startTime: "13:00" }]);
    const t = await setup({ [M]: plan, 日曜13時映画: plan2 });
    await t.say({ userId: "U1", text: "日曜13時映画", messageId: "d1" });
    await invite(t);
    await t.say({ userId: "U2", text: "参加します", messageId: "r1" });
    await handleGroupPostback(t.deps, { groupId: G, userId: "U2", data: inviteData(t, "参加") });
    expect(
      t.pushed("U2").some((x) => x?.includes("どの予定に参加しますか？") || x?.includes("と送りましたね")),
    ).toBe(true);
  });
});

describe("交代（F-05・F-24）と提案の重なり", () => {
  const shiftU1 = makeEvent({
    eventId: "s1",
    userId: "U1",
    kind: "shift",
    title: "カフェのシフト",
    date: SAT,
    startTime: "10:00",
    endTime: "13:00",
  });
  const request = readResult("swapRequest", [{ title: "シフト", kind: "shift", date: SAT }]);
  const R = "土曜代われる人いる？";

  it("「入れます」で引き受けた人にシフトを登録し、依頼した人に M-19。2人目は M-17 で確認", async () => {
    const t = await setup({ [R]: request }, [shiftU1]);
    await workplaceGroup(t);
    await t.say({ userId: "U1", text: R, messageId: "r1" });
    await t.say({ userId: "U2", text: "入れます！", messageId: "a1" });
    await t.say({ userId: "U3", text: "私も入れる", messageId: "a2" });
    expect(t.events.all().find((e) => e.userId === "U2")).toMatchObject({
      kind: "shift",
      startTime: "10:00",
    });
    expect(t.events.all().filter((e) => e.userId === "U3")).toHaveLength(0);
    expect(t.pushed("U1").filter((x) => x?.includes("このシフトを外しますか？"))).toHaveLength(1);
    expect(t.pushed("U3").at(-1)).toContain("で合っていますか？");
  });

  it("依頼した本人の「入れます」は引き受けにしない", async () => {
    const t = await setup({ [R]: request }, [shiftU1]);
    await t.say({ userId: "U1", text: R, messageId: "r1" });
    await t.say({ userId: "U1", text: "誰か入れる？", messageId: "a1" });
    expect(t.events.all()).toHaveLength(1);
  });

  it("交代の依頼と提案が同時に出ていても、「入れます」は交代だけ、「おk」は提案だけに使う", async () => {
    const t = await setup({ [R]: request, [P]: karaoke }, [shiftU1]);
    await workplaceGroup(t);
    await t.say({ userId: "U1", text: R, messageId: "r1" });
    await t.say({ userId: "U3", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "入れます", messageId: "a1" });
    expect(t.events.all().filter((e) => e.title === "カラオケ")).toHaveLength(0);
    expect(t.events.all().filter((e) => e.userId === "U2" && e.kind === "shift")).toHaveLength(1);
    await t.say({ userId: "U1", text: "おk", messageId: "a2" });
    expect(t.events.all().filter((e) => e.title === "カラオケ")).toHaveLength(3);
    expect(t.events.all().filter((e) => e.kind === "shift")).toHaveLength(2);
  });

  // #31-4 で決めた：交代の引き受けに使った発言は、提案への同意には使わない
  it("交代と提案が出ているときの「OK、入れます」は、交代の引き受けだけに使う", async () => {
    const t = await setup({ [R]: request, [P]: karaoke }, [shiftU1]);
    await workplaceGroup(t);
    await t.say({ userId: "U1", text: R, messageId: "r1" });
    await t.say({ userId: "U3", text: P, messageId: "p1" });
    await t.say({ userId: "U2", text: "OK、入れます", messageId: "a1" });
    expect(t.events.all().filter((e) => e.userId === "U2" && e.kind === "shift")).toHaveLength(1);
    expect(t.events.all().filter((e) => e.title === "カラオケ")).toHaveLength(0);
  });

  // #31-5 で決めた：交代を見張るのは、バイト先のグループとして設定したグループだけ
  it("バイト先のグループでないグループの「代われる？」→「入れます」では登録しない（お知らせは出す）", async () => {
    const shiftU2 = makeEvent({ eventId: "s2", userId: "U2", title: "塾", date: SAT, startTime: "11:00" });
    const t = await setup({ [R]: request }, [shiftU1, shiftU2]);
    await t.say({ userId: "U1", text: R, messageId: "r1" });
    expect(t.pushed("U2").at(-1)).toContain("交代");
    await t.say({ userId: "U2", text: "入れます！", messageId: "a1" });
    expect(t.events.all().filter((e) => e.userId === "U2" && e.kind === "shift")).toHaveLength(0);
    expect(t.pushed("U1").filter((x) => x?.includes("このシフトを外しますか？"))).toHaveLength(0);
  });
});

describe("変更・書き足し・中止・取消・退出（M-32・M-33）", () => {
  const decided = readResult("planDecided", [
    { title: "カラオケ", date: SAT, startTime: "18:00", endTime: "21:00" },
  ]);
  const D = "土曜18時から21時カラオケね";

  it("「やっぱり19時で」で全員分の時刻を直し、M-32 で知らせる", async () => {
    const change = readResult("change", [{ title: "カラオケ", date: null, startTime: "19:00" }], {
      targetRef: "d1",
    });
    const t = await setup({ [D]: decided, やっぱり19時で: change });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await t.say({ userId: "U2", text: "やっぱり19時で", messageId: "c1" });
    expect(t.events.all().map((e) => e.startTime)).toEqual(["19:00", "19:00", "19:00"]);
    expect(t.pushed("U3").at(-1)).toContain("で予定が変わったので");
  });

  // 直した不具合（#27）： 日付だけを変える（「やっぱり日曜で」）と、開始時刻は消えるのに終了時刻（21:00）だけ残る
  it("「やっぱり日曜で」（日付だけの変更）で、開始時刻なし・終了時刻ありのおかしな予定にしない", async () => {
    const change = readResult("change", [{ title: "カラオケ", date: "2026-11-22", startTime: null }], {
      targetRef: "d1",
    });
    const t = await setup({ [D]: decided, やっぱり日曜で: change });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await t.say({ userId: "U2", text: "やっぱり日曜で", messageId: "c1" });
    for (const e of t.events.all()) {
      expect(e.date).toBe("2026-11-22");
      expect(e.startTime === null && e.endTime !== null).toBe(false);
    }
  });

  it("「場所は天神で」で場所を書き足す。同じ内容の書き足しでは知らせない", async () => {
    const add = readResult("addDetail", [{ title: "カラオケ", place: "天神" }], { targetRef: "d1" });
    const t = await setup({ [D]: decided, 場所は天神で: add, "場所は天神で！": add });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await t.say({ userId: "U2", text: "場所は天神で", messageId: "c1" });
    expect(t.events.all().map((e) => e.place)).toEqual(["天神", "天神", "天神"]);
    const before = t.messenger.sent.length;
    await t.say({ userId: "U2", text: "場所は天神で！", messageId: "c2" });
    expect(t.messenger.sent.length).toBe(before);
  });

  it("「土曜は中止で」で全員分を消し、M-33 で知らせる", async () => {
    const cancel = readResult("cancel", [], { targetRef: "d1" });
    const t = await setup({ [D]: decided, 土曜は中止で: cancel });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await t.say({ userId: "U3", text: "土曜は中止で", messageId: "c1" });
    expect(t.events.all()).toHaveLength(0);
    expect(t.pushed("U1").at(-1)).toContain("で中止になったので");
  });

  it("発言の送信取消で、その発言から登録した予定を全員分消す", async () => {
    const t = await setup({ [D]: decided });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await handleUnsend(t.deps, "d1");
    expect(t.events.all()).toHaveLength(0);
    expect(t.pushed("U2").at(-1)).toContain("元の発言が送信取消された");
  });

  it("編集で予定でなくなったら全員分を消す", async () => {
    const t = await setup({ [D]: decided });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await handleGroupEdit({ groupId: G, userId: "U1", text: "なんでもない", messageId: "d1" }, t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  it("メンバーが退出したら、その人の仮の予定だけ消して知らせる。確定の予定は残す", async () => {
    const t = await setup({ [D]: decided });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await handleMemberLeft(t.deps, G, ["U1", "U2"]);
    expect(t.status()).toEqual({ U1: "confirmed", U3: "tentative" });
    expect(t.pushed("U2").at(-1)).toContain("を抜けたので");
  });

  it("M-28 の［参加しない］で仮の予定を消す", async () => {
    const t = await setup({ [D]: decided });
    await t.say({ userId: "U1", text: D, messageId: "d1" });
    await handlePostback({ userId: "U2", data: t.button("参加しない", "U2") }, t.deps);
    expect(t.status()).toEqual({ U1: "confirmed", U3: "tentative" });
  });

  it("過ぎた日の仮の予定は、次に読み込んだときに消える（F-19）", async () => {
    const past = makeEvent({
      eventId: "old",
      userId: "U2",
      status: "tentative",
      date: "2026-11-17",
      source: { type: "group", groupId: G, messageId: "old" },
    });
    const t = await setup({}, [past]);
    await t.say({ userId: "U2", text: "行く", messageId: "r1" });
    expect(t.events.all()).toHaveLength(0);
  });
});
