import { createHash } from "node:crypto";

import { taipeiDate, taipeiMonth } from "../src/lib/money/format";
import { applyIngest, INGEST_LIMITS } from "../src/lib/money/ingest";
import { ingestKeyOk, ingestOnce } from "../src/lib/money/ingest-door";
import { commitState, getKv, MoneyConflict, preIngestKeyFor, readState, STATE_KEY, type MemoryKv } from "../src/lib/money/redis";
import { emptyMoneyState, parseIngest, parseMoneyState, type MoneyState } from "../src/lib/money/schema";

let failed = 0;
function check(condition: unknown, message: string): void {
  if (!condition) {
    failed += 1;
    console.error(`FAIL ${message}`);
  }
}

const now = new Date();
const today = taipeiDate(now);
const month = taipeiMonth(now);

function item(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "全家便利商店",
    amount: 120,
    category: "living",
    paymentMethod: "esun_card",
    occurredOn: today,
    source: "auto:mail",
    externalId: "fp-0000000000000001",
    merchant: "全家便利商店",
    cardLast4: "1234",
    ...overrides,
  };
}

// --- keys -------------------------------------------------------------------
const writeKey = "w".repeat(40);
const readKey = "r".repeat(40);
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const req = (key?: string) =>
  new Request("https://example.test/api/money/ingest", {
    method: "POST",
    headers: key ? { authorization: `Bearer ${key}` } : {},
  });
delete process.env.FIN_INGEST_KEY_HASH_MINI;
process.env.FIN_READ_KEY_HASH = sha(readKey);
check(!ingestKeyOk(req(writeKey)), "door is shut when FIN_INGEST_KEY_HASH_MINI is not set");
process.env.FIN_INGEST_KEY_HASH_MINI = sha(writeKey);
check(ingestKeyOk(req(writeKey)), "mini write key opens the door");
check(!ingestKeyOk(req()), "no key is refused");
check(!ingestKeyOk(req(readKey)), "read-only key is refused at the write door");
check(!ingestKeyOk(req("short")), "short key is refused");

// --- schema -----------------------------------------------------------------
const base = emptyMoneyState(now);
base.currentMonth.month = month;
base.expenses.push({
  id: "old-1",
  createdAt: "2026-12-01T01:00:00.000Z",
  title: "舊的一筆",
  amount: 300,
  category: "living",
  paymentMethod: "cash_transfer",
  status: "recorded",
});
base.currentMonth.livingSpent = 300;
const roundTrip = parseMoneyState(JSON.parse(JSON.stringify(base)));
check(roundTrip.expenses[0]?.source === undefined, "old rows without machine fields still parse");

const draft = parseIngest(item());
const state1: MoneyState = structuredClone(base);
const first = applyIngest(state1, draft, now);
check(first.result === "added", "a clear purchase is added");
check(state1.expenses[0]?.status === "recorded", "machine rows are recorded, not planned");
check(state1.currentMonth.livingSpent === 420, "living row adds to this month's living total");
const kept = parseMoneyState(JSON.parse(JSON.stringify(state1)));
const row = kept.expenses[0]!;
check(
  row.source === "auto:mail" && row.externalId === draft.externalId && row.occurredOn === today && row.merchant && row.cardLast4 === "1234",
  "source, externalId, occurredOn, merchant, cardLast4 survive a full save",
);
check(JSON.stringify(kept.expenses[1]) === JSON.stringify(base.expenses[0]), "old row is untouched");

const again = applyIngest(state1, parseIngest(item()), now);
check(again.result === "duplicate" && state1.expenses.length === 2, "same externalId is not added twice");

let badCard = false;
try { parseIngest(item({ cardLast4: "1234567812345678" })); } catch { badCard = true; }
check(badCard, "a full card number is refused");
let noId = false;
try { parseIngest(item({ externalId: undefined })); } catch { noId = true; }
check(noId, "externalId is required");
let badSource = false;
try { parseIngest(item({ source: "manual" })); } catch { badSource = true; }
check(badSource, "source must be auto:line or auto:mail");

// --- refusals ---------------------------------------------------------------
const stale: MoneyState = structuredClone(base);
stale.currentMonth.month = "2000-01";
const r1 = applyIngest(stale, draft, now);
check(r1.result === "refused" && r1.reason === "month_not_rolled" && stale.expenses.length === 1, "month not rolled: refused, nothing added");
const r2 = applyIngest(structuredClone(base), parseIngest(item({ occurredOn: "2000-01-15" })), now);
check(r2.result === "refused" && r2.reason === "occurred_other_month", "purchase from another month is refused");
const r3 = applyIngest(structuredClone(base), parseIngest(item({ amount: INGEST_LIMITS.perItemAmount + 1 })), now);
check(r3.result === "refused" && r3.reason === "item_amount_limit", "single item over the limit is refused");
const busy: MoneyState = structuredClone(base);
for (let i = 0; i < INGEST_LIMITS.perDayCount; i += 1) {
  const out = applyIngest(busy, parseIngest(item({ externalId: `fp-count-${String(i).padStart(4, "0")}`, amount: 1 })), now);
  check(out.result === "added", `daily row ${i} is added`);
}
const r4 = applyIngest(busy, parseIngest(item({ externalId: "fp-count-over" , amount: 1 })), now);
check(r4.result === "refused" && r4.reason === "daily_count_limit", "rows over the daily count are refused");
const rich: MoneyState = structuredClone(base);
applyIngest(rich, parseIngest(item({ externalId: "fp-amt-00001", amount: 45_000 })), now);
const r5 = applyIngest(rich, parseIngest(item({ externalId: "fp-amt-00002", amount: 20_000 })), now);
check(r5.result === "refused" && r5.reason === "daily_amount_limit", "sum over the daily amount is refused");
const full: MoneyState = structuredClone(base);
while (full.expenses.length < INGEST_LIMITS.listStopAt) {
  full.expenses.push({ ...base.expenses[0]!, id: `fill-${full.expenses.length}` });
}
const r6 = applyIngest(full, draft, now);
check(r6.result === "refused" && r6.reason === "list_nearly_full" && full.expenses.length === INGEST_LIMITS.listStopAt, "near the 500 cap: refused, no old row dropped");

// --- store: conflict, retry, pre-ingest copy --------------------------------
process.env.NODE_ENV = "development";
process.env.MONEY_DEV_MEMORY = "1";
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;
const store = getKv() as MemoryKv;
const seeded = await commitState(structuredClone(base));
const res1 = await ingestOnce(item());
const body1 = (await res1.json()) as { result?: string };
check(res1.status === 200 && body1.result === "added", "door adds a row against the store");
const copy = await store.get(preIngestKeyFor(today));
check(copy && (copy as MoneyState).updatedAt === seeded.updatedAt, "pre-ingest copy holds the document from before the first write");
const res2 = await ingestOnce(item());
check(((await res2.json()) as { result?: string }).result === "duplicate", "resending the same externalId is a no-op");
const afterDup = await readState();
check(afterDup?.expenses.length === 2, "duplicate did not add a row");
const res3 = await ingestOnce(item({ externalId: "fp-0000000000000002", amount: 50 }));
check(res3.status === 200, "second purchase is added");
const copyLater = await store.get(preIngestKeyFor(today));
check((copyLater as MoneyState).updatedAt === seeded.updatedAt, "later writes the same day leave the pre-ingest copy alone");

// A stale save from a device is still refused after machine writes.
let conflict = false;
try { await commitState(structuredClone(seeded), seeded.updatedAt); } catch (e) { conflict = e instanceof MoneyConflict; }
check(conflict, "a device saving from an old version gets 409 instead of erasing machine rows");

// Two machine writes at once: both land, none overwrites the other.
await Promise.all([
  ingestOnce(item({ externalId: "fp-par-000000001", amount: 10 })),
  ingestOnce(item({ externalId: "fp-par-000000002", amount: 20 })),
]);
const finalState = await readState();
const ids = new Set(finalState?.expenses.map((r) => r.externalId));
check(ids.has("fp-par-000000001") && ids.has("fp-par-000000002"), "parallel machine writes both survive");
check(finalState?.expenses.some((r) => r.id === "old-1"), "the old row is still there");
check(finalState?.currentMonth.livingSpent === 300 + 120 + 50 + 10 + 20, "living total adds exactly the new rows");
check(store.keys().includes(STATE_KEY), "live document key unchanged");

if (failed > 0) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("money ingest verification passed");
