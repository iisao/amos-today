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

/** Backup of the document that an import replaced. One key per import, never overwritten. */
export function preImportKey(date = new Date()): string {
  return `amos:money:preimport:${date.toISOString()}`;
}

/** Copy of the document as it was before the first machine write of a Taipei day. Set once per day. */
export function preIngestKeyFor(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("bad pre-ingest day");
  return `amos:money:preingest:${day}`;
}

/** The stored document changed since the caller last read it. */
export class MoneyConflict extends Error {
  constructor() {
    super("money state changed");
    this.name = "MoneyConflict";
  }
}

function stampOf(raw: unknown): string {
  if (raw && typeof raw === "object" && "updatedAt" in raw) {
    const value = (raw as { updatedAt?: unknown }).updatedAt;
    if (typeof value === "string") return value;
  }
  return "";
}

/** A new updatedAt that always differs from the previous one, so it can serve as a version. */
function nextStamp(previous: string): string {
  const now = new Date();
  if (now.toISOString() !== previous) return now.toISOString();
  return new Date(now.getTime() + 1).toISOString();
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

  /** Test helper. Not part of the Kv interface. */
  keys(): string[] {
    return [...this.map.keys()];
  }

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

/**
 * Saves the document. With `expectedStamp`, the save is refused when the stored
 * document's updatedAt differs, which means another device saved in between.
 */
export async function commitState(state: MoneyState, expectedStamp?: string): Promise<MoneyState> {
  const kv = requireKv();
  // Check-then-write is not atomic on its own: two saves could both read the same version and
  // the later one would erase the earlier. A short lock makes the check and the write one step.
  // Whoever finds the lock taken gets the same conflict as a stale version and tries again.
  if (!(await takeLock(kv))) throw new MoneyConflict();
  try {
    const previous = stampOf(await kv.get(STATE_KEY));
    if (expectedStamp !== undefined && expectedStamp !== previous) throw new MoneyConflict();
    const next: MoneyState = { ...state, updatedAt: nextStamp(previous) };
    await kv.set(STATE_KEY, next);
    await kv.set(snapshotKey(), next);
    return next;
  } finally {
    await kv.del(LOCK_KEY);
  }
}

const LOCK_KEY = "amos:money:savelock";
const LOCK_SEC = 10;

async function takeLock(kv: Kv): Promise<boolean> {
  const count = await kv.incr(LOCK_KEY);
  if (count === 1) {
    await kv.expire(LOCK_KEY, LOCK_SEC);
    return true;
  }
  // A holder that crashed before setting the expiry would otherwise block every save forever.
  if ((await kv.ttl(LOCK_KEY)) < 0) await kv.expire(LOCK_KEY, LOCK_SEC);
  return false;
}

/**
 * Replaces the live document. The document it replaces is first copied to its own
 * pre-import key, which later saves never touch.
 */
export async function importState(state: MoneyState): Promise<MoneyState> {
  const kv = requireKv();
  const previous = await kv.get(STATE_KEY);
  if (previous != null) await kv.set(preImportKey(), previous);
  const next: MoneyState = { ...state, updatedAt: nextStamp(stampOf(previous)) };
  await kv.set(STATE_KEY, next);
  await kv.set(snapshotKey(), next);
  return next;
}

/**
 * Before the machine door writes for the first time on a Taipei day, keep a copy of the
 * document as it stood. Later writes that day leave the copy alone, so the day can be undone.
 */
export async function ensurePreIngestCopy(date = new Date()): Promise<string> {
  const kv = requireKv();
  const key = preIngestKeyFor(taipeiDate(date));
  if ((await kv.get(key)) != null) return key;
  const current = await kv.get(STATE_KEY);
  if (current != null) await kv.set(key, current);
  return key;
}
