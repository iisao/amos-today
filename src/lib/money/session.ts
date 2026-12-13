import { readCookie, readSession, SESSION_COOKIE, SESSION_MAX_AGE_SEC, sessionKey } from "./auth";
import { readEnv } from "./env";
import { json } from "./http";
import { getKv, MoneyUnavailable } from "./redis";

export async function rememberSession(sid: string): Promise<void> {
  const kv = getKv();
  if (!kv) throw new MoneyUnavailable();
  await kv.setex(sessionKey(sid), SESSION_MAX_AGE_SEC, "1");
}

export async function forgetSession(request: Request): Promise<void> {
  const secret = readEnv("FIN_SESSION_SECRET");
  const token = readCookie(request, SESSION_COOKIE);
  if (!secret || !token) return;
  const session = readSession(token, secret);
  if (!session) return;
  const kv = getKv();
  if (!kv) return;
  await kv.del(sessionKey(session.sid));
}

export async function isMoneyAuthed(request: Request): Promise<boolean> {
  const secret = readEnv("FIN_SESSION_SECRET");
  if (!secret) return false;
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return false;
  const session = readSession(token, secret);
  if (!session) return false;
  try {
    const kv = getKv();
    if (!kv) return false;
    const live = await kv.get(sessionKey(session.sid));
    return live != null;
  } catch {
    return false;
  }
}

export async function requireMoneyAuth(request: Request): Promise<Response | null> {
  if (await isMoneyAuthed(request)) return null;
  return json({ error: "未登入。" }, 401);
}
