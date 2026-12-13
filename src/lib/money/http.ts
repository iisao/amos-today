export function json(body: unknown, status = 200, extra?: Record<string, string>): Response {
  const headers = new Headers();
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store, private");
  headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  if (extra) {
    for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export async function readJson(request: Request, maxBytes = 400_000): Promise<unknown | Response> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return json({ error: "資料格式不正確。" }, 400);
  }
  if (text.length > maxBytes) return json({ error: "內容過大。" }, 413);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return json({ error: "資料格式不正確。" }, 400);
  }
}

export function isResponse(value: unknown): value is Response {
  return value instanceof Response;
}
