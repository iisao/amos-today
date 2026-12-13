import type { APIRoute } from "astro";

import { requireMoneyAuth } from "../../../lib/money/session";
import { isResponse, json, readJson } from "../../../lib/money/http";
import { commitState, MoneyUnavailable, readState } from "../../../lib/money/redis";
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
  try {
    const state = parseMoneyState(body);
    const saved = await commitState(state);
    return json(saved);
  } catch (error) {
    if (error instanceof MoneyInputError) return json({ error: "資料格式不正確。", field: error.field }, 400);
    return unavailable(error) ?? json({ error: "暫時無法儲存。" }, 503);
  }
};
