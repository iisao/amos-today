import type { APIRoute } from "astro";

import { clientIp, readLoginLock, readSession, runLoginAttempt, sessionCookie, signSession, verifyPasscode } from "../../../lib/money/auth";
import { readEnv } from "../../../lib/money/env";
import { isResponse, json, readJson } from "../../../lib/money/http";
import { getKv, MoneyUnavailable } from "../../../lib/money/redis";
import { rememberSession } from "../../../lib/money/session";

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const secret = readEnv("FIN_SESSION_SECRET");
  const hash = readEnv("FIN_PASS_HASH");
  const kv = getKv();
  if (!secret || !hash || !kv) return json({ error: "服務暫時無法登入。" }, 503);

  let password = "";
  const body = await readJson(request, 8_000);
  if (!isResponse(body) && body && typeof body === "object" && "password" in body) {
    const value = (body as { password?: unknown }).password;
    if (typeof value === "string") password = value;
  }

  const ip = clientIp(request);
  try {
    const lock = await readLoginLock(kv, ip);
    if (lock.locked) return json({ error: "嘗試次數過多，請稍後再試。", retryAfter: lock.retryAfter }, 429);
    const passwordOk = password.length > 0 && password.length <= 256 && verifyPasscode(password, hash);
    const decision = await runLoginAttempt(kv, ip, passwordOk);
    if (decision.status === 429) {
      return json({ error: "嘗試次數過多，請稍後再試。", retryAfter: decision.retryAfter }, 429);
    }
    if (decision.status === 401) return json({ error: "密碼不正確。" }, 401);
    const token = signSession(secret);
    const session = readSession(token, secret);
    if (!session) return json({ error: "服務暫時無法登入。" }, 503);
    await rememberSession(session.sid);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookie(token) });
  } catch (error) {
    if (error instanceof MoneyUnavailable) return json({ error: "服務暫時無法登入。" }, 503);
    return json({ error: "服務暫時無法登入。" }, 503);
  }
};
