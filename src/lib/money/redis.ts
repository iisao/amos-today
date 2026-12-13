import { Redis } from "@upstash/redis";

import type { Kv } from "./auth";
import { readEnv } from "./env";
import { taipeiDate } from "./format";
import { parseMoneyState, type MoneyState } from "./schema";

export const STATE_KEY = "amos:money:v1";

export function snapshotKeyFor(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("bad snapshot day");
  return `amos:money:snapshot:${day}`;
}

export function snapshotKey(date = new Date()): string {
  return snapshotKeyFor(taipeiDate(date));
}

export class MoneyUnavailable extends Error {
  constructor() {
    super("money store unavailable");
    this.name = "MoneyUnavailable";
  }
}

type Slot = { value: unknown; expiresAt?: number };

/** Process-local store for `astro dev` only. Production builds run with NODE_ENV=production. */
export class MemoryKv implements Kv {
  private map = new Map<string, Slot>();

  private live(key: string): Slot | undefined {
    const slot = this.map.get(key);
    if (!slot) return undefined;
    if (slot.expiresAt != null && slot.expiresAt <= Date.now()) {
      this.map.delete(key);
      return undefined;
    }
    return slot;
  }

  async get(key: string): Promise<unknown> {
    const slot = this.live(key);
    if (!slot) return null;
    return structuredClone(slot.value);
  }

  async set(key: string, value: unknown): Promise<void> {
    this.map.set(key, { value: structuredClone(value) });
  }

  async setex(key: string, seconds: number, value: unknown): Promise<void> {
    this.map.set(key, { value: structuredClone(value), expiresAt: Date.now() + seconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.map.delete(key);
  }

  async incr(key: string): Promise<number> {
    const slot = this.live(key);
    const current = slot && typeof slot.value === "number" ? slot.value : 0;
    const next = current + 1;
    this.map.set(key, { value: next, expiresAt: slot?.expiresAt });
    return next;
  }

  async expire(key: string, seconds: number): Promise<void> {
    const slot = this.live(key);
    if (!slot) return;
    slot.expiresAt = Date.now() + seconds * 1000;
  }

  async ttl(key: string): Promise<number> {
    const slot = this.map.get(key);
    if (!slot) return -2;
    if (slot.expiresAt == null) return -1;
    const seconds = Math.ceil((slot.expiresAt - Date.now()) / 1000);
    if (seconds <= 0) {
      this.map.delete(key);
      return -2;
    }
    return seconds;
  }
}

let redisClient: Redis | null = null;
let memoryClient: MemoryKv | null = null;

function wrapRedis(redis: Redis): Kv {
  return {
    get: (key) => redis.get(key),
    set: async (key, value) => {
      await redis.set(key, value);
    },
    setex: async (key, seconds, value) => {
      await redis.set(key, value, { ex: seconds });
    },
    del: async (key) => {
      await redis.del(key);
    },
    incr: (key) => redis.incr(key),
    expire: async (key, seconds) => {
      await redis.expire(key, seconds);
    },
    ttl: (key) => redis.ttl(key),
  };
}

export function getKv(): Kv | null {
  const url = readEnv("UPSTASH_REDIS_REST_URL") || readEnv("KV_REST_API_URL");
  const token = readEnv("UPSTASH_REDIS_REST_TOKEN") || readEnv("KV_REST_API_TOKEN");
  if (url && token) {
    if (!redisClient) redisClient = new Redis({ url, token });
    return wrapRedis(redisClient);
  }
  if (process.env.NODE_ENV === "development" && readEnv("MONEY_DEV_MEMORY") === "1") {
    if (!memoryClient) memoryClient = new MemoryKv();
    return memoryClient;
  }
  return null;
}

function requireKv(): Kv {
  const kv = getKv();
  if (!kv) throw new MoneyUnavailable();
  return kv;
}

export async function readState(): Promise<MoneyState | null> {
  const raw = await requireKv().get(STATE_KEY);
  if (raw == null) return null;
  return parseMoneyState(raw);
}

export async function commitState(state: MoneyState): Promise<MoneyState> {
  const kv = requireKv();
  const next: MoneyState = { ...state, updatedAt: new Date().toISOString() };
  await kv.set(STATE_KEY, next);
  await kv.set(snapshotKey(), next);
  return next;
}

/** Writes the previous document to today's snapshot before replacing the live key. */
export async function importState(state: MoneyState): Promise<MoneyState> {
  const kv = requireKv();
  const previous = await kv.get(STATE_KEY);
  const next: MoneyState = { ...state, updatedAt: new Date().toISOString() };
  if (previous != null) await kv.set(snapshotKey(), previous);
  else await kv.set(snapshotKey(), next);
  await kv.set(STATE_KEY, next);
  return next;
}
