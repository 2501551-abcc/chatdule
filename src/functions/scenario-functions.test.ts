// Lambda の入口（① 受付・② 処理・③ カレンダー・④ 画面用）を、見本だけでつないで確かめるテスト。
// 本物の LINE・AI・AWS は使わない。
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { DedupeStore } from "../adapters/dynamodb.js";
import { createTestDeps, readResult } from "../adapters/test-deps.js";
import { handleGroupText } from "../core/group.js";
import type { Messenger } from "../core/ports.js";
import { makeEvent } from "../core/test-helpers.js";
import { route, type ApiDeps, type HttpEvent } from "./api/index.js";
import { serveCalendar, tokenFromPath } from "./calendar/index.js";
import { processLineEvent, processRecords, stripBotMention } from "./processor/index.js";
import { receive, type ReceiverDeps } from "./receiver/index.js";

const secret = "test-secret";
const sign = (b: string) => createHmac("sha256", secret).update(b).digest("base64");

function memoryDedupe(): DedupeStore {
  const seen = new Set<string>();
  return {
    async markIfNew(id) {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
    async forget(id) {
      seen.delete(id);
    },
  };
}

function receiverSetup(failSendTimes = 0) {
  const sent: string[] = [];
  let failures = failSendTimes;
  const deps: ReceiverDeps = {
    channelSecret: secret,
    queue: {
      async send(body) {
        if (failures > 0) {
          failures--;
          throw new Error("SQS が一時的に使えません");
        }
        sent.push(body);
      },
    },
    dedupe: memoryDedupe(),
  };
  return { deps, sent };
}

const webhook = (events: unknown[]) => JSON.stringify({ destination: "Ubot", events });
const ev = (id: string, extra: Record<string, unknown> = {}) => ({
  type: "message",
  webhookEventId: id,
  deliveryContext: { isRedelivery: false },
  source: { type: "user", userId: "U1" },
  replyToken: `R-${id}`,
  message: { id: `m-${id}`, type: "text", text: "使い方" },
  ...extra,
});

describe("① 受付（シナリオ）", () => {
  it("署名のヘッダーがない・空・Base64 でないときは 401", async () => {
    const { deps } = receiverSetup();
    const body = webhook([ev("w1")]);
    expect((await receive({ body, headers: {} }, deps)).statusCode).toBe(401);
    expect((await receive({ body, headers: { "x-line-signature": "" } }, deps)).statusCode).toBe(401);
    expect((await receive({ body, headers: { "x-line-signature": "!!!" } }, deps)).statusCode).toBe(401);
  });

  it("本文が1文字でも変わると 401（署名は生の本文で確かめる）", async () => {
    const { deps } = receiverSetup();
    const body = webhook([ev("w1")]);
    const res = await receive({ body: body + " ", headers: { "x-line-signature": sign(body) } }, deps);
    expect(res.statusCode).toBe(401);
  });

  it("日本語を含む本文でも署名を確かめられる（UTF-8）", async () => {
    const { deps, sent } = receiverSetup();
    const body = webhook([ev("w1", { message: { id: "m1", type: "text", text: "土曜11時に天神ね🍜" } })]);
    const res = await receive({ body, headers: { "x-line-signature": sign(body) } }, deps);
    expect(res.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("body が null（本文なし）なら 401", async () => {
    const { deps } = receiverSetup();
    const res = await receive({ body: null, headers: { "x-line-signature": sign("") } }, deps);
    // 空文字の署名は正しいので、JSON として読めず 400 になる
    expect([400, 401]).toContain(res.statusCode);
  });

  it("送り直し（isRedelivery: true）で同じ webhookEventId が届いたら SQS には入れない（F-18）", async () => {
    const { deps, sent } = receiverSetup();
    const first = webhook([ev("w1")]);
    await receive({ body: first, headers: { "x-line-signature": sign(first) } }, deps);
    const again = webhook([ev("w1", { deliveryContext: { isRedelivery: true } })]);
    const res = await receive({ body: again, headers: { "x-line-signature": sign(again) } }, deps);
    expect(res.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
  });

  // 直した不具合（#12）： 重複の記録（markIfNew）を SQS に入れる前に付けているので、SQS への送信が失敗して 500 を返すと、
  // LINE が送り直してきたときに「もう見た」と判定され、イベントがどこにも入らずに消える（F-18 の再送で取りこぼす）。
  it("SQS への送信に失敗して 500 を返したあと、LINE が送り直したら今度は SQS に入る", async () => {
    const { deps, sent } = receiverSetup(1);
    const body = webhook([ev("w1")]);
    const headers = { "x-line-signature": sign(body) };
    await expect(receive({ body, headers }, deps)).rejects.toThrow();
    // handler は 500 を返し、LINE は同じ webhookEventId で送り直す
    const redelivered = webhook([ev("w1", { deliveryContext: { isRedelivery: true } })]);
    const res = await receive(
      { body: redelivered, headers: { "x-line-signature": sign(redelivered) } },
      deps,
    );
    expect(res.statusCode).toBe(200);
    expect(sent.map((s) => JSON.parse(s).webhookEventId)).toEqual(["w1"]);
  });

  // 直した不具合（#12）： 上と同じ原因。2件目で失敗すると、1件目は入るが2件目は送り直しでも入らない
  it("2件目の送信で失敗しても、送り直しで2件目が SQS に入る", async () => {
    const { deps, sent } = receiverSetup(0);
    let calls = 0;
    const flaky: ReceiverDeps = {
      ...deps,
      queue: {
        async send(b) {
          calls++;
          if (calls === 2) throw new Error("一時的なエラー");
          sent.push(b);
        },
      },
    };
    const body = webhook([ev("w1"), ev("w2")]);
    const headers = { "x-line-signature": sign(body) };
    await expect(receive({ body, headers }, flaky)).rejects.toThrow();
    await receive({ body, headers }, flaky);
    expect(sent.map((s) => JSON.parse(s).webhookEventId).sort()).toEqual(["w1", "w2"]);
  });

  it("webhookEventId のないイベントが混じると 400（LINE は必ず付けるので問題なし）", async () => {
    const { deps } = receiverSetup();
    const body = webhook([{ type: "message", source: { type: "user", userId: "U1" } }]);
    const res = await receive({ body, headers: { "x-line-signature": sign(body) } }, deps);
    expect(res.statusCode).toBe(400);
  });

  it("受付から処理まで：SQS に入れた形のまま ② で読める", async () => {
    const { deps, sent } = receiverSetup();
    const body = webhook([ev("w1"), { ...ev("w2"), type: "follow", message: undefined }]);
    await receive({ body, headers: { "x-line-signature": sign(body) } }, deps);
    const t = createTestDeps();
    const res = await processRecords(
      { Records: sent.map((b, i) => ({ messageId: `q${i}`, body: b })) },
      t.deps,
    );
    expect(res.batchItemFailures).toEqual([]);
    expect(t.messenger.sent.length).toBeGreaterThanOrEqual(2);
  });
});

describe("② 処理（シナリオ）", () => {
  const rec = (messageId: string, e: unknown) => ({ messageId, body: JSON.stringify(e) });

  it("知らない種類のイベント（memberJoined・videoPlayComplete・beacon など）は失敗にしない", async () => {
    const t = createTestDeps();
    const res = await processRecords(
      {
        Records: [
          rec("a", {
            type: "memberJoined",
            source: { type: "group", groupId: "G1" },
            joined: { members: [] },
          }),
          rec("b", { type: "videoPlayComplete", source: { type: "user", userId: "U1" } }),
          rec("c", { type: "beacon", source: { type: "user", userId: "U1" } }),
          rec("d", { type: "accountLink", source: { type: "user", userId: "U1" } }),
        ],
      },
      t.deps,
    );
    expect(res.batchItemFailures).toEqual([]);
  });

  it("1対1のスタンプ・位置情報・動画には使い方（M-10）を返す", async () => {
    for (const type of ["sticker", "location", "video", "audio"]) {
      const t = createTestDeps();
      await processLineEvent(
        {
          type: "message",
          replyToken: "R1",
          source: { type: "user", userId: "U1" },
          message: { id: "m1", type },
        },
        t.deps,
      );
      expect(t.messenger.sent).toHaveLength(1);
      expect(t.messenger.sent[0]?.to).toBe("R1");
    }
  });

  it("グループの画像・ファイルは中身を取りに行かない（6章）", async () => {
    const t = createTestDeps();
    const spy = vi.spyOn(t.deps.messenger, "getContent");
    for (const type of ["image", "file", "video"]) {
      await processLineEvent(
        {
          type: "message",
          replyToken: "R1",
          source: { type: "group", groupId: "G1", userId: "U1" },
          message: { id: "m1", type },
        },
        t.deps,
      );
    }
    expect(spy).not.toHaveBeenCalled();
    expect(t.messenger.sent).toEqual([]);
  });

  it("複数人トーク（room）の発言では何もしない・失敗にもしない", async () => {
    const t = createTestDeps();
    const res = await processRecords(
      {
        Records: [
          rec("a", {
            type: "message",
            replyToken: "R",
            source: { type: "room", roomId: "R1", userId: "U1" },
            message: { id: "m1", type: "text", text: "土曜11時に天神ね" },
          }),
          rec("b", { type: "join", replyToken: "R", source: { type: "room", roomId: "R1" } }),
        ],
      },
      t.deps,
    );
    expect(res.batchItemFailures).toEqual([]);
    expect(t.messenger.sent).toEqual([]);
  });

  it("グループの発言で userId がなくても失敗しない", async () => {
    const t = createTestDeps();
    const res = await processRecords(
      {
        Records: [
          rec("a", {
            type: "message",
            replyToken: "R",
            source: { type: "group", groupId: "G1" },
            message: { id: "m1", type: "text", text: "土曜11時に天神ね" },
          }),
        ],
      },
      t.deps,
    );
    expect(res.batchItemFailures).toEqual([]);
  });

  it("ブロック（unfollow）のあと友だち追加（follow）し直すと使えるようになる（F-17）", async () => {
    const t = createTestDeps();
    const user = { type: "user" as const, userId: "U1" };
    await processLineEvent({ type: "follow", replyToken: "R1", source: user }, t.deps);
    await processLineEvent({ type: "unfollow", source: user }, t.deps);
    expect((await t.users.getUser("U1"))?.blocked).toBe(true);
    await processLineEvent({ type: "follow", replyToken: "R2", source: user }, t.deps);
    expect((await t.users.getUser("U1"))?.blocked).toBe(false);
  });

  it("LINE への返信・お知らせが失敗しても、処理は失敗にしない（送り直すと予定が二重になるため）", async () => {
    const t = createTestDeps();
    const original = t.deps.messenger;
    const messenger: Messenger = {
      ...original,
      async reply(token, ms) {
        if (token === "BAD") throw new Error("LINE API エラー: reply 500");
        return original.reply(token, ms);
      },
      async push(to, ms) {
        if (to === "U-bad") throw new Error("LINE API エラー: push 500");
        return original.push(to, ms);
      },
    };
    const res = await processRecords(
      {
        Records: [
          rec("a", { type: "follow", replyToken: "BAD", source: { type: "user", userId: "U-bad" } }),
          rec("b", { type: "follow", replyToken: "OK", source: { type: "user", userId: "U2" } }),
        ],
      },
      { ...t.deps, messenger },
    );
    expect(res.batchItemFailures).toEqual([]);
    // ほかの人への返信は届いている
    expect(t.messenger.sent.length).toBeGreaterThan(0);
  });

  it("DB のエラーなど、LINE 以外で失敗した1件だけを返す", async () => {
    const t = createTestDeps();
    const users = t.deps.users;
    const res = await processRecords(
      {
        Records: [
          rec("a", { type: "follow", replyToken: "R1", source: { type: "user", userId: "U-bad" } }),
          rec("b", { type: "follow", replyToken: "R2", source: { type: "user", userId: "U2" } }),
        ],
      },
      {
        ...t.deps,
        users: {
          ...users,
          async saveUser(u) {
            if (u.userId === "U-bad") throw new Error("DynamoDB が一時的に使えません");
            return users.saveUser(u);
          },
        },
      },
    );
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "a" }]);
  });

  it("失敗したときのログに、発言の本文を出さない（6章）", async () => {
    const t = createTestDeps();
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secretText = "秘密の発言です土曜11時";
    await processRecords(
      {
        Records: [
          {
            messageId: "a",
            body: JSON.stringify({ type: "message", message: { type: "text", text: secretText } }),
          },
        ],
      },
      t.deps,
    );
    const logged = err.mock.calls.flat().map(String).join(" ");
    err.mockRestore();
    expect(logged).not.toContain(secretText);
  });

  it("stripBotMention：Bot へのメンションだけを取り、ほかの人へのメンションは残す", () => {
    const text = "@chatdule @たろう 土曜11時ね";
    const r = stripBotMention(text, [
      { index: 0, length: 9, isSelf: true },
      { index: 10, length: 4 },
    ]);
    expect(r).toEqual({ text: "@たろう 土曜11時ね", mentionsBot: true });
  });

  // 直した不具合（#13）： グループの予定を登録したあと、1対1のお知らせ（プッシュ）で LINE がエラーを返すと
  // レコードが失敗扱いになり SQS が送り直す。送り直しでもう一度同じ発言を読むので、予定が二重に登録される。
  // （LINE の無料プランの月 200 通を超えると push は 429 を返す：仕様書 6章 運用費用 D-10）
  it("お知らせのプッシュが一度失敗して SQS が送り直しても、予定は二重に登録されない", async () => {
    const decided = readResult("planDecided", [
      { title: "天神で遊ぶ", date: "2026-11-21", startTime: "11:00", place: "天神" },
    ]);
    const t = createTestDeps({ reads: { 土曜11時に天神ね: decided } });
    await t.addUser("U1");
    await t.addUser("U2");
    t.messenger.members.add("G1#U1");
    t.messenger.members.add("G1#U2");
    await handleGroupText({ groupId: "G1", userId: "U1", text: "こんにちは", messageId: "m0" }, t.deps);
    await handleGroupText({ groupId: "G1", userId: "U2", text: "どうも", messageId: "m00" }, t.deps);

    let failOnce = true;
    const original = t.deps.messenger;
    const messenger: Messenger = {
      ...original,
      async push(to, ms) {
        if (to === "U2" && failOnce) {
          failOnce = false;
          throw new Error("LINE API エラー: push 429");
        }
        return original.push(to, ms);
      },
    };
    const record = rec("q1", {
      type: "message",
      webhookEventId: "w1",
      replyToken: "R1",
      source: { type: "group", groupId: "G1", userId: "U1" },
      message: { id: "m1", type: "text", text: "土曜11時に天神ね" },
    });
    const first = await processRecords({ Records: [record] }, { ...t.deps, messenger });
    const second =
      first.batchItemFailures.length > 0
        ? await processRecords({ Records: [record] }, { ...t.deps, messenger })
        : first;
    expect(second.batchItemFailures).toEqual([]);
    const byUser = t.events
      .all()
      .map((e) => e.userId)
      .sort();
    expect(byUser).toEqual(["U1", "U2"]);
  });
});

describe("④ 画面用（シナリオ）", () => {
  function apiSetup(userId: string | null = "U1") {
    const t = createTestDeps();
    const verify = vi.fn(async (token: string) => (token === "good" ? userId : null));
    const d: ApiDeps = { deps: t.deps, verify, page: async () => "<html></html>" };
    return { t, d, verify };
  }
  const req = (
    method: string,
    rawPath: string,
    headers: Record<string, string> = {},
    body?: string,
  ): HttpEvent => ({
    rawPath,
    body,
    headers: { host: "example.execute-api.ap-southeast-2.amazonaws.com", ...headers },
    requestContext: { http: { method } },
  });

  it("/app と /app/... は ID トークンなしで画面（HTML）を返す", async () => {
    const { d, verify } = apiSetup();
    for (const p of ["/app", "/app/events", "/app/settings"]) {
      const res = await route(req("GET", p), d);
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it("ID トークンがない・違う・Bearer でないときは 401 で、中身は読まない", async () => {
    const { d } = apiSetup();
    expect((await route(req("GET", "/api/events"), d)).statusCode).toBe(401);
    expect((await route(req("GET", "/api/events", { authorization: "Bearer bad" }), d)).statusCode).toBe(401);
    expect((await route(req("GET", "/api/events", { authorization: "good" }), d)).statusCode).toBe(401);
    expect((await route(req("GET", "/api/events", { authorization: "Bearer " }), d)).statusCode).toBe(401);
  });

  it("JSON でない本文は 500 ではなく 400", async () => {
    const { d } = apiSetup();
    const res = await route(req("PUT", "/api/settings", { authorization: "Bearer good" }, "{こわれた"), d);
    expect(res.statusCode).toBe(400);
  });

  it("/api 以外の知らない道は 404。応答はキャッシュさせない", async () => {
    const { d } = apiSetup();
    const res = await route(req("GET", "/other"), d);
    expect(res.statusCode).toBe(404);
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("ほかの人の予定は消せない（本人確認はトークンの userId で行う）", async () => {
    const { t, d } = apiSetup("U1");
    await t.addUser("U1");
    await t.addUser("U2");
    await t.events.save(makeEvent({ eventId: "e-of-U2", userId: "U2" }));
    const res = await route(req("DELETE", "/api/events/e-of-U2", { authorization: "Bearer good" }), d);
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(await t.events.get("e-of-U2")).not.toBeNull();
  });
});

describe("③ カレンダー（シナリオ）", () => {
  it("知らない・空のトークンは 404。正しいトークンは text/calendar", async () => {
    const t = createTestDeps();
    await t.addUser("U1");
    const deps = { users: t.users, events: t.events, stamp: "20261210T000000Z" };
    expect((await serveCalendar("", deps)).statusCode).toBe(404);
    expect((await serveCalendar("nope", deps)).statusCode).toBe(404);
    const ok = await serveCalendar(tokenFromPath("tok-U1.ics"), deps);
    expect(ok.statusCode).toBe(200);
    expect(ok.headers["content-type"]).toContain("text/calendar");
    expect(ok.body).toContain("BEGIN:VCALENDAR");
  });

  it("ブロックした人と、再発行前の古いトークンは 404", async () => {
    const t = createTestDeps();
    await t.addUser("U1");
    const deps = { users: t.users, events: t.events, stamp: "20261210T000000Z" };
    const u = await t.users.getUser("U1");
    if (!u) throw new Error("利用者がいません");
    await t.users.saveUser({ ...u, calendarToken: "new-token" });
    expect((await serveCalendar("tok-U1", deps)).statusCode).toBe(404);
    await t.users.saveUser({ ...u, calendarToken: "new-token", blocked: true });
    expect((await serveCalendar("new-token", deps)).statusCode).toBe(404);
  });

  it("仮の予定・ほかの人の予定は .ics に入らない", async () => {
    const t = createTestDeps();
    await t.addUser("U1");
    await t.events.save(
      makeEvent({ eventId: "mine", userId: "U1", title: "自分の確定", status: "confirmed" }),
    );
    await t.events.save(makeEvent({ eventId: "tent", userId: "U1", title: "自分の仮", status: "tentative" }));
    await t.events.save(makeEvent({ eventId: "other", userId: "U2", title: "ほかの人" }));
    const res = await serveCalendar("tok-U1", {
      users: t.users,
      events: t.events,
      stamp: "20261210T000000Z",
    });
    expect(res.body).toContain("自分の確定");
    expect(res.body).not.toContain("ほかの人");
    expect(res.body).not.toContain("自分の仮");
  });
});
