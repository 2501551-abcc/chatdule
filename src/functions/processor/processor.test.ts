import { describe, expect, it } from "vitest";
import { createConsoleMessenger } from "../../adapters/console-messenger.js";
import { createFakeAi } from "../../adapters/fake-ai.js";
import { createMemoryEventStore, createMemoryPendingStore } from "../../adapters/memory.js";
import type { Deps } from "../../core/ports.js";
import { processRecords } from "./index.js";

function deps(): Deps {
  return {
    ai: createFakeAi(),
    events: createMemoryEventStore(),
    pending: createMemoryPendingStore(),
    messenger: createConsoleMessenger(() => undefined),
    today: () => "2026-12-09",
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
