import { createPlatformDb, forPlatform, POOL_BUDGET } from "@solar/db";
import { createLoginLimiter, redisCounter } from "@solar/auth";
import { platformStore } from "@solar/auth/db";
import Redis from "ioredis";
import { consoleAuth } from "./consoleAuth.ts";

function createRuntime() {
  const db = createPlatformDb({ pool: POOL_BUDGET.admin });
  const redis = process.env.REDIS_URL ? new Redis(process.env.REDIS_URL, {
    maxRetriesPerRequest: 0, commandTimeout: 500, connectTimeout: 1000,
  }).on("error", () => undefined) : undefined;
  const limiter = createLoginLimiter({ primary: redis ? redisCounter(redis) : undefined });
  const auth = consoleAuth(platformStore(db), process.env.CONSOLE_SESSION_SECRET!, limiter);
  return { db, redis, auth, repo: forPlatform(db) };
}

const state = globalThis as typeof globalThis & { solarConsole?: ReturnType<typeof createRuntime> };
export function getRuntime() { return state.solarConsole ??= createRuntime(); }
