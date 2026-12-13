import type { APIRoute } from "astro";

import { requireMoneyAuth } from "../../../lib/money/session";
import { isResponse, json, readJson } from "../../../lib/money/http";
import { importState, MoneyUnavailable } from "../../../lib/money/redis";
import { MoneyInputError, parseMoneyState } from "../../../lib/money/schema";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const denied = await requireMoneyAuth(request);
  if (denied) return denied;
  const body = await readJson(request);
  if (isResponse(body)) return body;
  try {
    const state = parseMoneyState(body);
    const saved = await importState(state);
    return json(saved);
  } catch (error) {
    if (error instanceof MoneyInputError) return json({ error: "資料格式不正確。", field: error.field }, 400);
    if (error instanceof MoneyUnavailable) return json({ error: "暫時無法儲存。" }, 503);
    return json({ error: "暫時無法儲存。" }, 503);
  }
};
