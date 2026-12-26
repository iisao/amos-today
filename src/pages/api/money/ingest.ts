import type { APIRoute } from "astro";

import { isResponse, json, readJson } from "../../../lib/money/http";
import { ingestKeyOk, ingestOnce } from "../../../lib/money/ingest-door";

export const prerender = false;

// Machine write door. Rules live in lib/money/ingest-door.ts and lib/money/ingest.ts.
export const POST: APIRoute = async ({ request }) => {
  if (!ingestKeyOk(request)) return json({ error: "未授權。" }, 401);
  const body = await readJson(request, 20_000);
  if (isResponse(body)) return body;
  try {
    return await ingestOnce(body);
  } catch {
    return json({ error: "暫時無法儲存。" }, 503);
  }
};
