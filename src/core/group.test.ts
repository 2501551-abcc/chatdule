// グループの発言の流れのテスト（仕様書 F-03・F-05・F-19・F-22・F-23）
import { describe, expect, it } from "vitest";
import type { AiReadResult } from "../shared/index.js";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { handleGroupText, handleJoin, handleMemberLeft } from "./group.js";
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

  it("後から決まった場所は、その予定に書き足す（通知しない）", async () => {
    const t = await setup({
      土曜11時ね: readResult("planDecided", [{ title: "遊ぶ", date: "2026-11-21", startTime: "11:00" }]),
      場所は天神で: readResult("addDetail", [{ place: "天神" }], { targetRef: "m1" }),
    });
    await handleGroupText(say("U1", "土曜11時ね", "m1"), t.deps);
    const before = t.messenger.sent.length;
    await handleGroupText(say("U1", "場所は天神で", "m2"), t.deps);
    expect(t.events.all().map((e) => e.place)).toEqual(["天神", "天神"]);
    expect(t.messenger.sent.length).toBe(before);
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

describe("提案から決まるまで（Issue #5）", () => {
  const proposed = (startTime: string) =>
    readResult("planProposed", [{ title: "飲み会", date: "2026-11-21", startTime, place: "居酒屋" }]);
  const byUser = (t: Awaited<ReturnType<typeof setup>>) =>
    Object.fromEntries(t.events.all().map((e) => [e.userId, e.status]));

  it("提案のあとの「おけ」で、提案の日時で登録する。提案した人と「おけ」の人は確定、ほかは仮の予定", async () => {
    const t = await setup({ "土曜17時集合でいけそう？": proposed("17:00") });
    await handleGroupText(say("U1", "土曜17時集合でいけそう？", "m1"), t.deps);
    expect(t.events.all()).toHaveLength(0);
    await handleGroupText(say("U2", "おけ、それでいこう", "m2"), t.deps);
    expect(t.events.all().map((e) => [e.title, e.startTime, e.place])).toEqual([
      ["飲み会", "17:00", "居酒屋"],
      ["飲み会", "17:00", "居酒屋"],
    ]);
    expect(byUser(t)).toEqual({ U1: "confirmed", U2: "confirmed" });
    expect(t.messenger.sent.filter((s) => s.to === G)).toHaveLength(0);
  });

  it("登録したら提案は片づく（次の「おけ」では増えない）", async () => {
    const t = await setup({ "土曜17時集合でいけそう？": proposed("17:00") });
    await handleGroupText(say("U1", "土曜17時集合でいけそう？", "m1"), t.deps);
    await handleGroupText(say("U2", "おけ", "m2"), t.deps);
    await handleGroupText(say("U2", "おけ", "m3"), t.deps);
    expect(t.events.all()).toHaveLength(2);
  });

  it("雑談をはさんでも決まる（件数では切らない）", async () => {
    const t = await setup({ "土曜17時集合でいけそう？": proposed("17:00") });
    await handleGroupText(say("U1", "土曜17時集合でいけそう？", "m1"), t.deps);
    for (let i = 0; i < 12; i++) await handleGroupText(say("U1", "笑", `x${i}`), t.deps);
    await handleGroupText(say("U2", "おけ", "m2"), t.deps);
    expect(t.events.all()).toHaveLength(2);
  });

  it("新しい提案が出たら、そちらに決まる（居酒屋か → 17時集合）", async () => {
    const t = await setup({
      土曜16時くらいかな: proposed("16:00"),
      "やっぱ居酒屋か17時集合でいけそう？": proposed("17:00"),
    });
    await handleGroupText(say("U1", "土曜16時くらいかな", "m1"), t.deps);
    await handleGroupText(say("U1", "やっぱ居酒屋か17時集合でいけそう？", "m2"), t.deps);
    await handleGroupText(say("U2", "おけ、それでいこう", "m3"), t.deps);
    expect(t.events.all().map((e) => e.startTime)).toEqual(["17:00", "17:00"]);
  });

  it("提案がなければ「おけ」だけでは何も登録しない。「それでいい？」のような質問も決まりにしない", async () => {
    const t = await setup({ "土曜17時集合でいけそう？": proposed("17:00") });
    await handleGroupText(say("U2", "おけ", "m1"), t.deps);
    await handleGroupText(say("U1", "土曜17時集合でいけそう？", "m2"), t.deps);
    await handleGroupText(say("U2", "それでいい？", "m3"), t.deps);
    expect(t.events.all()).toHaveLength(0);
  });

  it("シフトの交代の依頼は、提案として覚えない", async () => {
    const t = await setup({
      土曜代われる人いる: readResult("swapRequest", [{ title: "シフト", kind: "shift", date: "2026-11-21" }]),
    });
    await handleGroupText(say("U1", "土曜代われる人いる", "m1"), t.deps);
    expect(await t.temp.get(`proposal-watch#${G}`)).toBeNull();
  });

  it("候補が2つあるときは「おけ」だけでは決めず、「16でいこう」のように書かれていれば AI に読んでもらう（案B）", async () => {
    const seen: unknown[] = [];
    const t = await setup({
      "15時か16時やね": readResult("planProposed", [
        { title: "飲み会", date: "2026-11-21", startTime: "15:00" },
        { title: "飲み会", date: "2026-11-21", startTime: "16:00" },
      ]),
      "おけ、16でいこう": readResult("planDecided", [
        { title: "飲み会", date: "2026-11-21", startTime: "16:00" },
      ]),
    });
    const read = t.deps.ai.readMessage;
    t.deps.ai.readMessage = async (input) => {
      seen.push(input.proposals);
      return read(input);
    };
    await handleGroupText(say("U1", "15時か16時やね", "m1"), t.deps);
    await handleGroupText(say("U2", "おけ", "m2"), t.deps); // 2つのうちどれか分からない（fake の AI は none）
    expect(t.events.all()).toHaveLength(0);
    await handleGroupText(say("U2", "おけ、16でいこう", "m3"), t.deps);
    expect(t.events.all().map((e) => e.startTime)).toEqual(["16:00", "16:00"]);
    expect((seen.at(-1) as unknown[]).length).toBe(2);
  });
});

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
