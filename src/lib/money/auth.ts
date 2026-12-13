import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const LOGIN_FAIL_LIMIT = 5;
export const LOGIN_FAIL_WINDOW_SEC = 900;
export const SESSION_MAX_AGE_SEC = 86400;
export const SESSION_COOKIE = "money_session";

export interface Kv {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  setex(key: string, seconds: number, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  ttl(key: string): Promise<number>;
}

export type LoginAttemptResult =
  | { status: 200 }
  | { status: 401 }
  | { status: 429; retryAfter: number };

export function hashPasscode(
  password: string,
  options?: { N?: number; r?: number; p?: number; salt?: Buffer; keylen?: number },
): string {
  const N = options?.N ?? 16384;
  const r = options?.r ?? 8;
  const p = options?.p ?? 1;
  const keylen = options?.keylen ?? 32;
  const salt = options?.salt ?? randomBytes(16);
  const key = scryptSync(password, salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString("hex")}$${key.toString("hex")}`;
}

export function verifyPasscode(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  if (N < 2 || N > 131072 || r < 1 || r > 16 || p < 1 || p > 8) return false;
  const saltHex = parts[4] ?? "";
  const keyHex = parts[5] ?? "";
  if (saltHex.length % 2 !== 0 || keyHex.length % 2 !== 0) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(keyHex)) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(keyHex, "hex");
  if (salt.length < 8 || expected.length < 16 || expected.length > 64) return false;
  let actual: Buffer;
  try {
    actual = scryptSync(password, salt, expected.length, { N, r, p, maxmem: 64 * 1024 * 1024 });
  } catch {
    return false;
  }
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function signSession(secret: string, now = Date.now(), sid = crypto.randomUUID()): string {
  const payload = Buffer.from(
    JSON.stringify({ v: 1, exp: now + SESSION_MAX_AGE_SEC * 1000, sid }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function readSession(token: string, secret: string, now = Date.now()): { exp: number; sid: string } | null {
  if (!secret || !token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".")) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payload || !sig) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  const actualBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (actualBuf.length !== expectedBuf.length) return null;
  if (!timingSafeEqual(actualBuf, expectedBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown; sid?: unknown };
    if (typeof data.exp !== "number" || !Number.isFinite(data.exp) || data.exp <= now) return null;
    if (typeof data.sid !== "string" || !/^[0-9a-f-]{36}$/i.test(data.sid)) return null;
    return { exp: data.exp, sid: data.sid };
  } catch {
    return null;
  }
}

export function verifySession(token: string, secret: string, now = Date.now()): boolean {
  return readSession(token, secret, now) !== null;
}

function secureAttribute(): string {
  return process.env.NODE_ENV === "development" ? "" : "; Secure";
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; HttpOnly${secureAttribute()}; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly${secureAttribute()}; SameSite=Strict; Path=/; Max-Age=0`;
}

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return null;
}

export function clientIpFromForwarded(header: string | null): string {
  if (!header) return "unknown";
  const first = header.split(",")[0]?.trim() ?? "";
  if (!first) return "unknown";
  return first.slice(0, 80);
}

export function clientIp(request: Request): string {
  const forwarded = clientIpFromForwarded(request.headers.get("x-forwarded-for"));
  if (forwarded !== "unknown") return forwarded;
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real.slice(0, 80);
  return "unknown";
}

export function failureKey(ip: string): string {
  const hash = createHash("sha256").update(ip).digest("hex").slice(0, 24);
  return `amos:money:loginfail:${hash}`;
}

async function failureState(kv: Kv, ip: string): Promise<{ count: number; retryAfter: number }> {
  const key = failureKey(ip);
  const raw = await kv.get(key);
  const count = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : 0;
  const safeCount = Number.isFinite(count) ? count : 0;
  const ttl = await kv.ttl(key);
  return { count: safeCount, retryAfter: ttl > 0 ? ttl : LOGIN_FAIL_WINDOW_SEC };
}

export async function readLoginLock(kv: Kv, ip: string): Promise<{ locked: boolean; retryAfter: number }> {
  const prior = await failureState(kv, ip);
  return { locked: prior.count >= LOGIN_FAIL_LIMIT, retryAfter: prior.retryAfter };
}

/** Shared login decision used by the route and the verification script. */
export async function runLoginAttempt(kv: Kv, ip: string, passwordOk: boolean): Promise<LoginAttemptResult> {
  const prior = await failureState(kv, ip);
  if (prior.count >= LOGIN_FAIL_LIMIT) {
    return { status: 429, retryAfter: prior.retryAfter };
  }
  if (!passwordOk) {
    const key = failureKey(ip);
    const count = await kv.incr(key);
    if (count === 1) await kv.expire(key, LOGIN_FAIL_WINDOW_SEC);
    let ttl = await kv.ttl(key);
    if (ttl < 0) {
      await kv.expire(key, LOGIN_FAIL_WINDOW_SEC);
      ttl = LOGIN_FAIL_WINDOW_SEC;
    }
    if (count >= LOGIN_FAIL_LIMIT) return { status: 429, retryAfter: ttl };
    return { status: 401 };
  }
  await kv.del(failureKey(ip));
  return { status: 200 };
}

export function sessionKey(sid: string): string {
  return `amos:money:session:${sid}`;
}
