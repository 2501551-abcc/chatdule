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
import { processRecords } from "./index.js";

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
