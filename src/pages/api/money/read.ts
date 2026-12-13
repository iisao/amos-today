import type { APIRoute } from "astro";
import { createHash, timingSafeEqual } from "node:crypto";

import { readEnv } from "../../../lib/money/env";
import { json } from "../../../lib/money/http";
import { readState } from "../../../lib/money/redis";
import { emptyMoneyState } from "../../../lib/money/schema";

export const prerender = false;

// Read-only door for machines (the morning scan on mini, the secretary bot).
// The caller sends "Authorization: Bearer <key>". Only the SHA-256 of the key lives in
// FIN_READ_KEY_HASH, so the key itself is never stored here. This route has no write method.
// Removing the env var closes the door without touching the login passcode.
function keyOk(request: Request): boolean {
  // One hash per holder, so one holder's key can be revoked without cutting off the other.
  const stored = ["FIN_READ_KEY_HASH", "FIN_READ_KEY_HASH_FATTY"]
    .map((name) => readEnv(name))
    .filter((value): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value));
  if (stored.length === 0) return false;
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const key = header.slice(7).trim();
  if (key.length < 32 || key.length > 200) return false;
  const given = createHash("sha256").update(key).digest();
  let ok = false;
  for (const hash of stored) {
    if (timingSafeEqual(given, Buffer.from(hash, "hex"))) ok = true;
  }
  return ok;
}

export const GET: APIRoute = async ({ request }) => {
  if (!keyOk(request)) return json({ error: "未授權。" }, 401);
  try {
    const state = await readState();
    return json(state ?? emptyMoneyState());
  } catch {
    return json({ error: "服務暫時無法讀取。" }, 503);
  }
};
