import type { APIRoute } from "astro";

import { requireMoneyAuth } from "../../../lib/money/session";
import { isResponse, json, readJson } from "../../../lib/money/http";
import { commitState, MoneyConflict, MoneyUnavailable, readState } from "../../../lib/money/redis";
import { emptyMoneyState, MoneyInputError, parseMoneyState } from "../../../lib/money/schema";

export const prerender = false;

function unavailable(error: unknown): Response | null {
  if (error instanceof MoneyUnavailable) return json({ error: "服務暫時無法讀取。" }, 503);
  if (error instanceof MoneyInputError) return json({ error: "資料暫時無法讀取。" }, 500);
  return null;
}

export const GET: APIRoute = async ({ request }) => {
  const denied = await requireMoneyAuth(request);
  if (denied) return denied;
  try {
    const state = await readState();
    return json(state ?? emptyMoneyState());
  } catch (error) {
    return unavailable(error) ?? json({ error: "服務暫時無法讀取。" }, 503);
  }
};

export const PUT: APIRoute = async ({ request }) => {
  const denied = await requireMoneyAuth(request);
  if (denied) return denied;
  const body = await readJson(request);
  if (isResponse(body)) return body;
  // The client sends "rev:" plus the updatedAt of the version it last loaded. The prefix keeps the
  // header non-empty when nothing has been saved yet. A missing or malformed header counts as stale.
  const header = request.headers.get("x-money-base");
  const base = header !== null && header.startsWith("rev:") ? header.slice(4) : null;
  try {
    const state = parseMoneyState(body);
    if (base === null) throw new MoneyConflict();
    const saved = await commitState(state, base);
    return json(saved);
  } catch (error) {
    if (error instanceof MoneyConflict) return json({ error: "另一台裝置剛改過這份資料。", conflict: true }, 409);
    if (error instanceof MoneyInputError) return json({ error: "資料格式不正確。", field: error.field }, 400);
    return unavailable(error) ?? json({ error: "暫時無法儲存。" }, 503);
  }
};
