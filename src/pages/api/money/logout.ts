import type { APIRoute } from "astro";

import { clearSessionCookie } from "../../../lib/money/auth";
import { json } from "../../../lib/money/http";
import { forgetSession } from "../../../lib/money/session";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    await forgetSession(request);
  } catch {
    // Still clear the browser cookie if the session store is unavailable.
  }
  return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
};
