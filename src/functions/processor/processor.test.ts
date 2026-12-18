import { describe, expect, it } from "vitest";
import { createConsoleMessenger } from "../../adapters/console-messenger.js";
import { createFakeAi } from "../../adapters/fake-ai.js";
import {
  createMemoryEventStore,
  createMemoryTempStore,
  createMemoryUserStore,
} from "../../adapters/memory.js";
import { defaultConfig } from "../../core/config.js";
import type { Deps } from "../../core/ports.js";
import { processRecords, uuidFrom, withRetryKeys } from "./index.js";
import type { Messenger } from "../../core/ports.js";

function deps(): Deps {
  return {
    ai: createFakeAi(),
    events: createMemoryEventStore(),
    users: createMemoryUserStore(),
    temp: createMemoryTempStore(),
    config: defaultConfig,
    liffId: null,
    messenger: createConsoleMessenger(() => undefined),
    now: () => ({ date: "2026-12-09", time: "09:00" }),
    newId: () => "id1",
  };
}

describe("② 処理（SQS から受け取る）", () => {
  it("形がおかしいものだけを失敗として返し、ほかは処理を続ける", async () => {
    const ok = JSON.stringify({ type: "follow", source: { type: "user", userId: "U1" } });
    const res = await processRecords(
      {
        Records: [
          { messageId: "m1", body: "これはJSONではない" },
          { messageId: "m2", body: ok },
          { messageId: "m3", body: JSON.stringify({ type: "message" }) },
        ],
      },
      deps(),
    );
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m1" }, { itemIdentifier: "m3" }]);
  });
});

// 直したリスク（#30-1）：処理をやり直しても、同じお知らせに同じ再送キーが付く
describe("お知らせの再送キー", () => {
  function recording(): { messenger: Messenger; keys: (string | undefined)[] } {
    const keys: (string | undefined)[] = [];
    const base = createConsoleMessenger(() => undefined);
    return {
      keys,
      messenger: {
        ...base,
        async push(_to, _ms, opts) {
          keys.push(opts?.retryKey);
        },
      },
    };
  }

  it("同じイベントの何通目かで決まる UUID を付ける（やり直しても同じ）", async () => {
    const first = recording();
    const m1 = withRetryKeys(first.messenger, "evt-1");
    await m1.push("U1", [{ text: "a" }]);
    await m1.push("U2", [{ text: "b" }]);
    const again = recording();
    const m2 = withRetryKeys(again.messenger, "evt-1");
    await m2.push("U1", [{ text: "a" }]);
    await m2.push("U2", [{ text: "b" }]);
    expect(again.keys).toEqual(first.keys);
    expect(first.keys[0]).not.toBe(first.keys[1]);
    expect(first.keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("別のイベントなら別のキー。イベントの ID がなければ付けない", async () => {
    expect(uuidFrom("evt-1:1")).not.toBe(uuidFrom("evt-2:1"));
    const r = recording();
    await withRetryKeys(r.messenger, undefined).push("U1", [{ text: "a" }]);
    expect(r.keys).toEqual([undefined]);
  });
});
