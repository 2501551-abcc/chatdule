// グループの発言の流れのテスト（仕様書 F-03・F-05・F-19・F-22・F-23）
import { describe, expect, it } from "vitest";
import type { AiReadResult, Workplace } from "../shared/index.js";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { handleGroupEdit, handleGroupText, handleJoin, handleMemberLeft, handleUnsend } from "./group.js";
import { handlePostback } from "./postback.js";
import { makeEvent } from "./test-helpers.js";

const G = "G1";
const say = (userId: string | undefined, text: string, messageId: string, quotedMessageId?: string) => ({
  groupId: G,
  userId,
  text,
  messageId,
  quotedMessageId,
});

/** U1・U2 が Bot の利用者で、グループのメンバー */
async function setup(
  reads: Record<string, AiReadResult> = {},
  events = [] as ReturnType<typeof makeEvent>[],
) {
  const t = createTestDeps({ reads, events });
  await t.addUser("U1");
  await t.addUser("U2");
  t.messenger.members.add(`${G}#U1`);
  t.messenger.members.add(`${G}#U2`);
  // 2人とも一度発言して、このグループの利用者として覚えられている
  await handleGroupText(say("U1", "こんにちは", "m0"), t.deps);
  await handleGroupText(say("U2", "どうも", "m00"), t.deps);
  return t;
}

const decided = readResult("planDecided", [
  { title: "天神で遊ぶ", date: "2026-11-21", startTime: "11:00", place: "天神" },
]);

describe("グループの予定の自動収集（F-03）", () => {
  it("言い出した人は確定、ほかの利用者は仮の予定で登録する。グループには返信しない", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    const byUser = Object.fromEntries(t.events.all().map((e) => [e.userId, e.status]));
    expect(byUser).toEqual({ U1: "confirmed", U2: "tentative" });
    expect(t.messenger.sent.filter((s) => s.to === G)).toHaveLength(0);
  });

  it("かぶりがなければ、登録したことを1対1で知らせる（M-28）", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    const to = (u: string) => t.messenger.sent.filter((s) => s.to === u).map((s) => s.message);
    expect(to("U1")[0]?.text).toContain("の話から、11/21(土) 11:00 天神で遊ぶを登録しました。");
    expect(to("U1")[0]?.quickReply?.map((b) => b.label)).toContain("取り消す");
    expect(to("U2")[0]?.text).toContain("仮の予定として入れています。参加しますか？");
    expect(to("U2")[0]?.quickReply?.map((b) => b.label)).toEqual(["参加する", "参加しない"]);
  });

  it("M-28 の［取り消す］で予定を消し、［参加する］で仮の予定を確定する", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handlePostback({ userId: "U1", data: t.button("取り消す", "U1") }, t.deps);
    expect(t.messenger.last()?.text).toContain("を取り消しました。");
    await handlePostback({ userId: "U2", data: t.button("参加する", "U2") }, t.deps);
    expect(t.events.all().map((e) => [e.userId, e.status])).toEqual([["U2", "confirmed"]]);
  });

  it("メンバーでなくなった利用者には登録しない（F-13）", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    t.messenger.members.delete(`${G}#U2`);
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    expect(t.events.all().map((e) => e.userId)).toEqual(["U1"]);
  });

  it("予定に関する言葉がない発言は AI に渡さない", async () => {
    const t = await setup();
    let called = 0;
    t.deps.ai.readMessage = async () => {
      called++;
      return readResult("none");
    };
    await handleGroupText(say("U1", "ありがとう！", "m1"), t.deps);
    expect(called).toBe(0);
  });

  it("シフトは発言した本人だけに登録する", async () => {
    const t = await setup({
      明日のシフト10時からです: readResult("planDecided", [
        { title: "カフェのシフト", kind: "shift", date: "2026-11-19", startTime: "10:00", endTime: "15:00" },
      ]),
    });
    await handleGroupText(say("U2", "明日のシフト10時からです", "m1"), t.deps);
    expect(t.events.all().map((e) => e.userId)).toEqual(["U2"]);
  });

  it("仮の予定が確定した予定とかぶったら、参加するか聞く（M-14）", async () => {
    const shift = makeEvent({
      eventId: "s1",
      userId: "U2",
      kind: "shift",
      title: "塾のシフト",
      date: "2026-11-21",
      startTime: "10:00",
      endTime: "13:00",
    });
    const t = await setup({ 土曜11時に天神ね: decided }, [shift]);
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    const toU2 = t.messenger.sent.filter((s) => s.to === "U2").at(-1)?.message.text;
    expect(toU2).toContain("が話されています。参加する場合、塾のシフト（10:00〜13:00）とかぶります。");
    await handlePostback({ userId: "U2", data: t.button("参加しない", "U2") }, t.deps);
    expect(
      t.events
        .all()
        .filter((e) => e.userId === "U2")
        .map((e) => e.eventId),
    ).toEqual(["s1"]);
  });
});

describe("参加の返事（F-19）", () => {
  it("「行く」で仮の予定を確定し、「行けない」で削除する", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U2", "行く！", "m2"), t.deps);
    expect(t.events.all().find((e) => e.userId === "U2")?.status).toBe("confirmed");
  });

  it("「行けない」で仮の予定を削除する", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U2", "ごめん行けない", "m2"), t.deps);
    expect(t.events.all().filter((e) => e.userId === "U2")).toHaveLength(0);
  });

  it("仮の予定が2つあって決められなければボタンで選んでもらう（M-26）。リプライなら引用元の予定", async () => {
    const t = await setup({
      土曜11時に天神ね: decided,
      日曜は15時に博多で: readResult("planDecided", [
        { title: "博多", date: "2026-11-22", startTime: "15:00" },
      ]),
    });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U1", "日曜は15時に博多で", "m2"), t.deps);
    await handleGroupText(say("U2", "OK", "m3"), t.deps);
    expect(t.messenger.last()?.text).toContain("どの予定に参加しますか？");
    await handleGroupText(say("U2", "行く", "m4", "m2"), t.deps);
    const u2 = t.events.all().filter((e) => e.userId === "U2");
    expect(u2.find((e) => e.title === "博多")?.status).toBe("confirmed");
    expect(u2.find((e) => e.title === "天神で遊ぶ")?.status).toBe("tentative");
  });

  it("発言者が分からない返事は使わない", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say(undefined, "行く", "m2"), t.deps);
    expect(t.events.all().find((e) => e.userId === "U2")?.status).toBe("tentative");
  });
});

describe("変更・中止・書き足し", () => {
  it("「中止で」で、その発言から登録した予定を全員分削除する", async () => {
    const t = await setup({
      土曜11時に天神ね: decided,
      土曜の中止で: readResult("cancel", [], { targetRef: "m1" }),
    });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U1", "土曜の中止で", "m2"), t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  it("「やっぱり12時で」で時刻を直す", async () => {
    const t = await setup({
      土曜11時に天神ね: decided,
      やっぱり12時で: readResult("change", [{ startTime: "12:00" }], { targetRef: "m1" }),
    });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U1", "やっぱり12時で", "m2"), t.deps);
    expect(t.events.all().map((e) => e.startTime)).toEqual(["12:00", "12:00"]);
  });

  it("後から決まった場所は、その予定に書き足し、何を変えたかを1対1で知らせる（M-32。v1.15）", async () => {
    const t = await setup({
      土曜11時ね: readResult("planDecided", [{ title: "遊ぶ", date: "2026-11-21", startTime: "11:00" }]),
      場所は天神で: readResult("addDetail", [{ place: "天神" }], { targetRef: "m1" }),
    });
    await handleGroupText(say("U1", "土曜11時ね", "m1"), t.deps);
    const before = t.messenger.sent.length;
    await handleGroupText(say("U1", "場所は天神で", "m2"), t.deps);
    expect(t.events.all().map((e) => e.place)).toEqual(["天神", "天神"]);
    const notes = t.messenger.sent.slice(before).map((x) => [x.to, x.message.text]);
    expect(notes).toHaveLength(2);
    expect(notes[0]?.[1]).toContain("「11/21(土) 11:00」から「11/21(土) 11:00 天神」に変更しました。");
  });
});

describe("提案の段階のお知らせ（F-23）", () => {
  const proposal = readResult("planProposed", [{ title: "遊ぶ", date: "2026-11-21", startTime: "14:00" }]);

  it("前後2時間以内に予定がある利用者にだけ知らせる。登録はしない。同じ提案は1回だけ", async () => {
    const shift = makeEvent({
      eventId: "s1",
      userId: "U2",
      kind: "shift",
      title: "塾のシフト",
      date: "2026-11-21",
      startTime: "10:00",
      endTime: "13:00",
    });
    const t = await setup({ "土曜14時どう？": proposal }, [shift]);
    await handleGroupText(say("U1", "土曜14時どう？", "m1"), t.deps);
    await handleGroupText(say("U1", "土曜14時どう？", "m2"), t.deps);
    const toU2 = t.messenger.sent.filter((s) => s.to === "U2");
    expect(toU2).toHaveLength(1);
    expect(toU2[0]?.message.text).toContain("10:00〜13:00に塾のシフトがあり、終わってから1時間あきます。");
    expect(t.messenger.sent.filter((s) => s.to === "U1")).toHaveLength(0);
    expect(t.events.all()).toHaveLength(1);
  });
});

describe("提案への同意で予定が決まる（v1.17）", () => {
  const proposal = readResult("planProposed", [
    { title: "カラオケ", date: "2026-11-21", startTime: "18:00" },
  ]);
  const status = (t: Awaited<ReturnType<typeof setup>>) =>
    Object.fromEntries(t.events.all().map((e) => [e.userId, e.status]));

  it("提案した人以外が「おk」と返したら、提案した人と返した人は確定、ほかの利用者は仮の予定", async () => {
    const t = await setup({ "土曜18時からカラオケどう？": proposal });
    await t.addUser("U3");
    t.messenger.members.add(`${G}#U3`);
    await handleGroupText(say("U3", "やあ", "m01"), t.deps);
    await handleGroupText(say("U1", "土曜18時からカラオケどう？", "m1"), t.deps);
    expect(t.events.all()).toHaveLength(0);
    await handleGroupText(say("U2", "おk", "m2"), t.deps);
    expect(status(t)).toEqual({ U1: "confirmed", U2: "confirmed", U3: "tentative" });
    expect(t.events.all()[0]?.source.messageId).toBe("m1");
    // その後の「いいよ」は参加の返事として、仮の予定を確定する
    await handleGroupText(say("U3", "いいよ", "m3"), t.deps);
    expect(status(t)).toEqual({ U1: "confirmed", U2: "confirmed", U3: "confirmed" });
  });

  it("Bot を使っていない人の同意でも決まる（提案した人は確定、ほかの利用者は仮の予定）", async () => {
    const t = await setup({ "土曜18時からカラオケどう？": proposal });
    await handleGroupText(say("U1", "土曜18時からカラオケどう？", "m1"), t.deps);
    await handleGroupText(say("X9", "いいね", "m2"), t.deps);
    expect(status(t)).toEqual({ U1: "confirmed", U2: "tentative" });
  });

  it("提案した本人の「OK」では決めない。12時間を過ぎた同意では決めない", async () => {
    const t = await setup({ "土曜18時からカラオケどう？": proposal });
    await handleGroupText(say("U1", "土曜18時からカラオケどう？", "m1"), t.deps);
    await handleGroupText(say("U1", "OK?", "m2"), t.deps);
    expect(t.events.all()).toHaveLength(0);
    // 12時間で消えるように一時保存している（期限が過ぎると読めなくなる）
    const ttl: number[] = [];
    const put = t.deps.temp.put.bind(t.deps.temp);
    t.deps.temp.put = async (key, value, sec) => {
      if (key.startsWith("proposal-watch#")) ttl.push(sec);
      return put(key, value, sec);
    };
    await handleGroupText(say("U1", "土曜18時からカラオケどう？", "m3"), t.deps);
    expect(ttl).toEqual([12 * 60 * 60]);
    await t.temp.remove(`proposal-watch#${G}`);
    await handleGroupText(say("U2", "おk", "m4"), t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  it("雑談が続いても、時間内なら「それでいこう」で決まる", async () => {
    const t = await setup({ "土曜18時からカラオケどう？": proposal });
    await handleGroupText(say("U1", "土曜18時からカラオケどう？", "m1"), t.deps);
    for (const n of [2, 3, 4, 5, 6, 7]) await handleGroupText(say("U2", "へー", `m${n}`), t.deps);
    await handleGroupText(say("U2", "それでいこう", "m8"), t.deps);
    expect(status(t)).toEqual({ U1: "confirmed", U2: "confirmed" });
  });

  it("候補が2つ（「15か16」）の提案のあとの「おけ」では登録しない", async () => {
    const two = readResult("planProposed", [
      { title: "飲み会", date: "2026-11-15", startTime: null },
      { title: "飲み会", date: "2026-11-16", startTime: null },
    ]);
    const t = await setup({ "15か16やね": two });
    await handleGroupText(say("U1", "15か16やね", "m1"), t.deps);
    await handleGroupText(say("U2", "おけ", "m2"), t.deps);
    expect(t.events.all()).toHaveLength(0);
  });
});

describe("提案が出ている間は、数字だけの時刻も AI に渡す（Issue #7）", () => {
  const sat = readResult("planProposed", [{ title: "遊ぶ", date: "2026-11-21", startTime: null }]);
  const twoTimes = readResult("planProposed", [
    { title: "遊ぶ", date: "2026-11-21", startTime: "15:00" },
    { title: "遊ぶ", date: "2026-11-21", startTime: "16:00" },
  ]);
  const at16 = readResult("planDecided", [{ title: "遊ぶ", date: "2026-11-21", startTime: "16:00" }]);

  /** AI に渡した発言と、一緒に渡した提案を記録する */
  async function watch(reads: Record<string, AiReadResult>) {
    const t = await setup(reads);
    const calls: { text: string; proposal: unknown }[] = [];
    const read = t.deps.ai.readMessage.bind(t.deps.ai);
    t.deps.ai.readMessage = async (input) => {
      calls.push({ text: input.text, proposal: input.openProposal ?? null });
      return read(input);
    };
    return { t, calls };
  }

  it("提案が出ているとき、「15か16やね」は提案の日付と一緒に AI に渡す", async () => {
    const { t, calls } = await watch({ 土曜どう: sat });
    await handleGroupText(say("U1", "土曜どう", "m1"), t.deps);
    await handleGroupText(say("U2", "15か16やね", "m2"), t.deps);
    expect(calls.map((c) => c.text)).toEqual(["土曜どう", "15か16やね"]);
    expect(calls[1]?.proposal).toEqual([
      { title: "遊ぶ", kind: "play", date: "2026-11-21", startTime: null, place: null },
    ]);
  });

  it("提案がないとき、「15か16やね」は捨てる（今までどおり）", async () => {
    const { t, calls } = await watch({});
    await handleGroupText(say("U2", "15か16やね", "m2"), t.deps);
    expect(calls).toHaveLength(0);
  });

  it("提案が出ていても、「3人で行く？」「1000円貸して」は捨てる", async () => {
    const { t, calls } = await watch({ 土曜どう: sat });
    await handleGroupText(say("U1", "土曜どう", "m1"), t.deps);
    await handleGroupText(say("U2", "3人で行く？", "m2"), t.deps);
    await handleGroupText(say("U2", "1000円貸して", "m3"), t.deps);
    expect(calls.map((c) => c.text)).toEqual(["土曜どう"]);
  });

  it("提案の有効時間（12時間）を過ぎたら、数字だけの発言は捨てる", async () => {
    const { t, calls } = await watch({ 土曜どう: sat });
    await handleGroupText(say("U1", "土曜どう", "m1"), t.deps);
    await t.temp.remove(`proposal-watch#${G}`); // 12時間が過ぎて消えた
    await handleGroupText(say("U2", "17でいい？", "m2"), t.deps);
    expect(calls.map((c) => c.text)).toEqual(["土曜どう"]);
  });

  it("「15か16やね」→「16でいこう」で、16時の予定として決まる（「おけ」で前の候補を登録しない）", async () => {
    const { t, calls } = await watch({ 土曜どう: sat, "15か16やね": twoTimes, "16でいこう": at16 });
    await handleGroupText(say("U1", "土曜どう", "m1"), t.deps);
    await handleGroupText(say("U2", "15か16やね", "m2"), t.deps);
    // 候補が2つなので「おけ」では決めない
    await handleGroupText(say("U1", "おけ", "m3"), t.deps);
    expect(t.events.all()).toHaveLength(0);
    await handleGroupText(say("U1", "16でいこう", "m4"), t.deps);
    expect(calls.at(-1)?.text).toBe("16でいこう");
    expect(t.events.all().map((e) => [e.userId, e.startTime, e.status])).toEqual([
      ["U1", "16:00", "confirmed"],
      ["U2", "16:00", "tentative"],
    ]);
    // 決まったので、もう同意は待たない
    expect(await t.temp.get(`proposal-watch#${G}`)).toBeFalsy();
  });
});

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

describe("交代（F-05・F-24）", () => {
  const shiftU1 = makeEvent({
    eventId: "s1",
    userId: "U1",
    kind: "shift",
    title: "カフェのシフト",
    date: "2026-11-21",
    startTime: "10:00",
    endTime: "13:00",
  });
  const request = readResult("swapRequest", [{ title: "シフト", kind: "shift", date: "2026-11-21" }]);

  it("「入れます」で引き受けた人に、依頼した人のシフトの時刻で登録し、依頼した人に外すか聞く（M-19）", async () => {
    const t = await setup({ "土曜代われる人いる？": request }, [shiftU1]);
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    await handleGroupText(say("U2", "入れます！", "m2"), t.deps);
    const u2 = t.events.all().find((e) => e.userId === "U2");
    expect(u2).toMatchObject({ kind: "shift", startTime: "10:00", endTime: "13:00" });
    expect(t.messenger.sent.filter((s) => s.to === "U1").at(-1)?.message.text).toContain(
      "このシフトを外しますか？",
    );
    await handlePostback({ userId: "U1", data: t.button("外す", "U1") }, t.deps);
    expect(t.events.all().filter((e) => e.userId === "U1")).toHaveLength(0);
  });

  it("依頼の後の5件を過ぎた「入れます」は使わない", async () => {
    const t = await setup({ "土曜代われる人いる？": request }, [shiftU1]);
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    for (let i = 0; i < 5; i++) await handleGroupText(say("U1", "うーん", `x${i}`), t.deps);
    await handleGroupText(say("U2", "入れます", "m9"), t.deps);
    expect(t.events.all().filter((e) => e.userId === "U2")).toHaveLength(0);
  });

  it("時刻が分からなければ転送を頼み（M-25）、10分以内の発言を交代の内容として読む（M-17）", async () => {
    const { handleDirectMessage } = await import("./direct.js");
    const t = await setup({
      "土曜代われる人いる？": request,
      土曜は17時から21時です: readResult("planDecided", [
        { title: "シフト", kind: "shift", date: "2026-11-21", startTime: "17:00", endTime: "21:00" },
      ]),
    });
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    await handleGroupText(say("U2", "いけます", "m2"), t.deps);
    expect(t.messenger.last()?.text).toContain("10分以内にここに転送してください");
    await handleDirectMessage(
      { userId: "U2", replyToken: "r", messageId: "d1", type: "text", text: "土曜は17時から21時です" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toContain("あなたが11/21(土)17:00〜21:00に入る、で合っていますか？");
    await handlePostback({ userId: "U2", data: t.button("はい", "r"), replyToken: "r" }, t.deps);
    expect(t.events.all().find((e) => e.userId === "U2")).toMatchObject({
      kind: "shift",
      startTime: "17:00",
    });
  });
});

describe("交代の転送の期限（F-24：10分）", () => {
  // 直したリスク（#30-4）：期限を見本でも確かめる
  it("10分を過ぎて転送された発言は、交代の内容として読まない", async () => {
    const { handleDirectMessage } = await import("./direct.js");
    const request = readResult("swapRequest", [{ title: "シフト", kind: "shift", date: "2026-11-21" }]);
    const t = await setup({
      "土曜代われる人いる？": request,
      土曜は17時から21時です: readResult("planDecided", [
        { title: "シフト", kind: "shift", date: "2026-11-21", startTime: "17:00", endTime: "21:00" },
      ]),
    });
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    await handleGroupText(say("U2", "いけます", "m2"), t.deps);
    expect(t.messenger.last()?.text).toContain("10分以内にここに転送してください");
    t.setNow("2026-11-18", "09:11");
    await handleDirectMessage(
      { userId: "U2", replyToken: "r", messageId: "d1", type: "text", text: "土曜は17時から21時です" },
      t.deps,
    );
    expect(t.messenger.last()?.text).not.toContain("に入る、で合っていますか？");
  });
});

describe("交代の転送に時刻がないとき（M-25b）", () => {
  const request = readResult("swapRequest", [{ title: "シフト", kind: "shift", date: "2026-11-21" }]);

  it("日付だけの発言なら時刻を聞き、次に時刻だけ送れば、その日付で登録の確認（M-17）が出る", async () => {
    const { handleDirectMessage } = await import("./direct.js");
    const t = await setup({
      "土曜代われる人いる？": request,
      土曜シフト変わってほしい: readResult("swapRequest", [
        { title: "シフト", kind: "shift", date: "2026-11-21" },
      ]),
      "18時〜22時": readResult("planDecided", [
        { title: "シフト", kind: "shift", date: null, startTime: "18:00", endTime: "22:00" },
      ]),
    });
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    await handleGroupText(say("U2", "いけます", "m2"), t.deps);
    const dm = (text: string, id: string) =>
      handleDirectMessage({ userId: "U2", replyToken: "r", messageId: id, type: "text", text }, t.deps);
    await dm("土曜シフト変わってほしい", "d1");
    expect(t.messenger.last()?.text).toBe(
      "11/21(土)のシフトの時刻が分かりませんでした。「18時〜22時」のように時刻を送るか、［時間を自分で入れる］から追加してください。",
    );
    await dm("18時〜22時", "d2");
    expect(t.messenger.last()?.text).toContain("あなたが11/21(土)18:00〜22:00に入る、で合っていますか？");
  });

  it("依頼の発言に日付があれば、転送がなくても時刻だけ送れば登録の確認が出る", async () => {
    const { handleDirectMessage } = await import("./direct.js");
    const t = await setup({
      "土曜代われる人いる？": request,
      "18時〜22時": readResult("planDecided", [
        { title: "シフト", kind: "shift", date: null, startTime: "18:00", endTime: "22:00" },
      ]),
    });
    await workplaceGroup(t);
    await handleGroupText(say("U1", "土曜代われる人いる？", "m1"), t.deps);
    await handleGroupText(say("U2", "いけます", "m2"), t.deps);
    await handleDirectMessage(
      { userId: "U2", replyToken: "r", messageId: "d1", type: "text", text: "18時〜22時" },
      t.deps,
    );
    expect(t.messenger.last()?.text).toContain("あなたが11/21(土)18:00〜22:00に入る、で合っていますか？");
  });
});

describe("グループの出入り", () => {
  it("追加されたら案内（M-12）をグループに送る", async () => {
    const t = createTestDeps();
    await handleJoin(t.deps, G, "rt");
    expect(t.messenger.last()?.text).toContain("「予定かぶり防止bot」が追加されました。");
  });

  it("メンバーが退出したら、そのグループの仮の予定を削除する（F-22）", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleMemberLeft(t.deps, G, ["U2"]);
    expect(t.events.all().map((e) => e.userId)).toEqual(["U1"]);
    expect((await t.users.getGroup(G))?.userIds).toEqual(["U1"]);
  });
});

describe("グループの発言の編集（F-21）", () => {
  const edited = readResult("planDecided", [
    { title: "天神で遊ぶ", date: "2026-11-21", startTime: "13:00", place: "天神" },
  ]);

  it("編集されたら読み直して、その発言から登録した予定（全員分）を直す", async () => {
    const t = await setup({ 土曜11時に天神ね: decided, 土曜13時に天神ね: edited });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupEdit(say("U1", "土曜13時に天神ね", "m1"), t.deps);
    const all = t.events.all();
    expect(all).toHaveLength(2);
    expect(all.map((e) => [e.userId, e.startTime, e.status])).toEqual([
      ["U1", "13:00", "confirmed"],
      ["U2", "13:00", "tentative"],
    ]);
  });

  it("読み直して予定でなくなったら、その発言から登録した予定を消す", async () => {
    const t = await setup({ 土曜11時に天神ね: decided, 土曜どうする: readResult("planProposed") });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupEdit(say("U1", "土曜どうする", "m1"), t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  it("予定を登録していない発言が編集されたら、新しい発言として読む", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupEdit(say("U1", "土曜11時に天神ね", "m9"), t.deps);
    expect(t.events.all()).toHaveLength(2);
  });
});

describe("予定を直した・消したときのお知らせ（M-32・M-33。v1.15）", () => {
  it("グループで中止になったら、消したことを1対1で知らせる", async () => {
    const t = await setup({
      土曜11時に天神ね: decided,
      土曜の中止で: readResult("cancel", [], { targetRef: "m1" }),
    });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleGroupText(say("U1", "土曜の中止で", "m2"), t.deps);
    expect(t.events.all()).toHaveLength(0);
    expect(t.messenger.last()?.text).toContain(
      "で中止になったので、11/21(土) 11:00 天神で遊ぶを予定から外しました。",
    );
  });

  it("送信取消で消したときも知らせる", async () => {
    const t = await setup({ 土曜11時に天神ね: decided });
    await handleGroupText(say("U1", "土曜11時に天神ね", "m1"), t.deps);
    await handleUnsend(t.deps, "m1");
    expect(t.messenger.last()?.text).toContain("元の発言が送信取消されたので");
  });
});
