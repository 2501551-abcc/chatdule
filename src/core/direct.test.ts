// 1対1トークの流れのテスト。本物の LINE・AI・DB の代わりに見本を差し込んでいる。
import { describe, expect, it } from "vitest";
import { createConsoleMessenger } from "../adapters/console-messenger.js";
import { createFakeAi } from "../adapters/fake-ai.js";
import { createMemoryEventStore, createMemoryPendingStore } from "../adapters/memory.js";
import { handleConfirm, handleDirectText } from "./direct.js";
import type { Deps } from "./ports.js";
import { makeEvent } from "./test-helpers.js";

function setup() {
  let n = 0;
  const messenger = createConsoleMessenger(() => {});
  const events = createMemoryEventStore([
    makeEvent({
      eventId: "s1",
      userId: "U1",
      kind: "shift",
      title: "塾のシフト",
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
  return { deps, messenger, events };
}

describe("1対1トーク", () => {
  it("予定を送ると確認（M-03）が返り、［はい］でかぶり通知（M-06）が届く", async () => {
    const { deps, messenger, events } = setup();
    await handleDirectText({ userId: "U1", text: "土曜11時に天神ね", replyToken: "r" }, deps);
    expect(messenger.last()?.text).toBe("11/21(土) 11:00 天神で合ってる？");

    const yes = messenger.last()?.quickReply?.find((q) => q.label === "はい");
    await handleConfirm({ userId: "U1", data: yes?.data ?? "", replyToken: "r" }, deps);
    expect(messenger.last()?.text).toContain("かぶってます");
    expect(events.all()).toHaveLength(2);
  });

  it("予定の言葉がない発言は AI に渡さず使い方を案内する（M-10）", async () => {
    const { deps, messenger } = setup();
    await handleDirectText({ userId: "U1", text: "おはよう", replyToken: "r" }, deps);
    expect(messenger.last()?.text).toContain("「使い方」と送ってください");
  });

  it("［いいえ］なら登録しない（M-20）", async () => {
    const { deps, messenger, events } = setup();
    await handleDirectText({ userId: "U1", text: "土曜15時から博多でご飯", replyToken: "r" }, deps);
    const no = messenger.last()?.quickReply?.find((q) => q.label === "いいえ");
    await handleConfirm({ userId: "U1", data: no?.data ?? "", replyToken: "r" }, deps);
    expect(messenger.last()?.text).toContain("登録しませんでした");
    expect(events.all()).toHaveLength(1);
  });
});
