import { createHash, timingSafeEqual } from "node:crypto";

import { readEnv } from "./env";
import { json } from "./http";
import { applyIngest } from "./ingest";
import { commitState, ensurePreIngestCopy, MoneyConflict, readState } from "./redis";
import { MoneyInputError, parseIngest } from "./schema";

// Write door for one machine: the money scan on mini. It may only append a recorded expense.
// It cannot overwrite the document, delete, edit an old row, or touch balances and debts.
// Only the SHA-256 of the key lives in FIN_INGEST_KEY_HASH_MINI. The read-only keys are not
// accepted here. Removing that env var closes this door without touching the login passcode.
export function ingestKeyOk(request: Request): boolean {
  const hash = readEnv("FIN_INGEST_KEY_HASH_MINI");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return false;
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const key = header.slice(7).trim();
  if (key.length < 32 || key.length > 200) return false;
  const given = createHash("sha256").update(key).digest();
  return timingSafeEqual(given, Buffer.from(hash, "hex"));
}

const TRIES = 4;

export async function ingestOnce(body: unknown): Promise<Response> {
  let draft;
  try {
    draft = parseIngest(body);
  } catch (error) {
    if (error instanceof MoneyInputError) return json({ error: "資料格式不正確。", field: error.field }, 400);
    throw error;
  }
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    const state = await readState();
    if (!state) return json({ error: "還沒有帳務文件，不自動寫。" }, 409);
    const base = state.updatedAt;
    const now = new Date();
    const outcome = applyIngest(state, draft, now);
    if (outcome.result === "duplicate") return json({ result: "duplicate", id: outcome.id });
    if (outcome.result === "refused") return json({ result: "refused", reason: outcome.reason }, 422);
    await ensurePreIngestCopy(now);
    try {
      await commitState(state, base);
      return json({ result: "added", id: outcome.expense.id });
    } catch (error) {
      // Someone saved in between: wait a moment, read again, never overwrite.
      if (error instanceof MoneyConflict) {
        await new Promise((done) => setTimeout(done, 150 * (attempt + 1)));
        continue;
      }
      throw error;
    }
  }
  return json({ error: "另一台裝置一直在存，稍後再送。", conflict: true }, 409);
}

