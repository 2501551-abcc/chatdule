// 本物と見本の切り替え。USE_FAKES=true なら全部見本で動く。
// USE_FAKES=false のときは、Claude API・LINE・DynamoDB の本物を使う（Lambda の上で動かすとき）。
import { randomUUID } from "node:crypto";
import { todayJst } from "../shared/index.js";
import type { Deps } from "../core/ports.js";
import { createClaudeAi } from "./claude-ai.js";
import { createConsoleMessenger } from "./console-messenger.js";
import { createDocClient, createDynamoEventStore, createDynamoPendingStore } from "./dynamodb.js";
import { createFakeAi } from "./fake-ai.js";
import { createLineMessenger } from "./line-messenger.js";
import { createMemoryEventStore, createMemoryPendingStore } from "./memory.js";

/** 確認待ちの予定を置いておく時間。仕様書では未定なので、決まるまでは1日 */
const DEFAULT_PENDING_TTL_SECONDS = 24 * 60 * 60;

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} がありません`);
  return value;
}

export function createDeps(env: NodeJS.ProcessEnv = process.env): Deps {
  const common = { today: () => todayJst(), newId: () => randomUUID() };
  if (env.USE_FAKES !== "false") {
    return {
      ...common,
      ai: createFakeAi(),
      events: createMemoryEventStore(),
      pending: createMemoryPendingStore(),
      messenger: createConsoleMessenger(),
    };
  }
  const db = createDocClient();
  const pendingTtl = Number(env.PENDING_TTL_SECONDS ?? DEFAULT_PENDING_TTL_SECONDS);
  return {
    ...common,
    ai: createClaudeAi(required(env, "ANTHROPIC_API_KEY")),
    events: createDynamoEventStore(db, required(env, "EVENTS_TABLE")),
    pending: createDynamoPendingStore(db, required(env, "PENDING_TABLE"), pendingTtl),
    messenger: createLineMessenger(required(env, "LINE_CHANNEL_ACCESS_TOKEN")),
  };
}
