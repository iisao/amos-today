import { monthLines } from "../src/lib/money/dashboard";
import { buildOutlook } from "../src/lib/money/outlook";
import {
  LOGIN_FAIL_LIMIT,
  LOGIN_FAIL_WINDOW_SEC,
  SESSION_MAX_AGE_SEC,
  clearSessionCookie,
  clientIpFromForwarded,
  hashPasscode,
  runLoginAttempt,
  sessionCookie,
  readSession,
  signSession,
  verifyPasscode,
  verifySession,
} from "../src/lib/money/auth";
import { evaluateGuard } from "../src/lib/money/guard";
import { MemoryKv, MoneyConflict, commitState, getKv, importState, readState, snapshotKey, snapshotKeyFor } from "../src/lib/money/redis";
import { buildAskPrompt } from "../src/lib/money/prompt";
import { taipeiDate } from "../src/lib/money/format";
import {
  applyExpenseChange,
  emptyMoneyState,
  parseMoneyState,
  type Expense,
  type MoneyState,
} from "../src/lib/money/schema";

let failed = 0;

function check(condition: unknown, message: string): void {
  if (!condition) {
    failed += 1;
    console.error(`FAIL ${message}`);
  }
}

function livingExpense(overrides: Partial<Expense> = {}): Expense {
  return {
    id: "exp-1",
    createdAt: "2026-12-13T04:00:00.000Z",
    title: "測試午餐",
    amount: 100,
    category: "living",
    paymentMethod: "cash_transfer",
    status: "recorded",
    ...overrides,
  };
}

const password = "test-passcode";
const salt = Buffer.from("00112233445566778899aabbccddeeff", "hex");
const stored = hashPasscode(password, { N: 1024, r: 8, p: 1, salt });
check(stored.startsWith("scrypt$1024$8$1$"), "hash uses the scrypt$N$r$p$salt$key format");
check(verifyPasscode(password, stored), "correct passcode verifies");
check(!verifyPasscode("wrong-passcode", stored), "wrong passcode is rejected");
check(!verifyPasscode(password, "not-a-hash"), "malformed hash is rejected");
check(!verifyPasscode("", stored), "empty passcode is rejected");

const production = hashPasscode("another-test-passcode");
check(/^scrypt\$16384\$8\$1\$[0-9a-f]+\$[0-9a-f]+$/i.test(production), "default hash uses N=16384 r=8 p=1");
check(verifyPasscode("another-test-passcode", production), "default parameters verify");
check(!verifyPasscode("another-test-passcode-nope", production), "default parameters reject a mismatch");

const secret = "test-session-secret";
const now = Date.parse("2026-12-13T00:00:00.000Z");
const token = signSession(secret, now);
check(verifySession(token, secret, now + 1000), "signed session verifies before expiry");
const parsed = readSession(token, secret, now + 1000);
check(!!parsed && /^[0-9a-f-]{36}$/i.test(parsed.sid), "session payload carries a session id");
check(!verifySession(token, "other-secret", now + 1000), "session rejects a different secret");
check(!verifySession(`${token}x`, secret, now + 1000), "session rejects a tampered signature");
check(!verifySession(token, secret, now + SESSION_MAX_AGE_SEC * 1000), "session rejects an expired token");
const [payload, sig] = token.split(".");
const flipped = `${payload.slice(0, -1)}${payload.endsWith("A") ? "B" : "A"}.${sig}`;
check(!verifySession(flipped, secret, now + 1000), "session rejects a tampered payload");

const cookie = sessionCookie(token);
check(cookie.startsWith("money_session="), "cookie name is money_session");
check(cookie.includes("HttpOnly"), "cookie is HttpOnly");
check(cookie.includes("SameSite=Strict"), "cookie is SameSite=Strict");
check(cookie.includes("Path=/"), "cookie path is /");
check(cookie.includes(`Max-Age=${SESSION_MAX_AGE_SEC}`), "cookie lasts one day");
if (process.env.NODE_ENV === "development") check(!cookie.includes("Secure"), "development cookie omits Secure");
else check(cookie.includes("; Secure;"), "cookie is Secure outside development");
check(clearSessionCookie().includes("Max-Age=0"), "logout cookie expires immediately");

check(clientIpFromForwarded("203.0.113.8, 10.0.0.1") === "203.0.113.8", "rate limit uses the first forwarded IP");
check(clientIpFromForwarded("  198.51.100.4 , 10.1.1.1") === "198.51.100.4", "first forwarded IP is trimmed");
check(clientIpFromForwarded(null) === "unknown", "missing forwarded header is unknown");

const kv = new MemoryKv();
const ip = "203.0.113.9";
for (let attempt = 1; attempt < LOGIN_FAIL_LIMIT; attempt += 1) {
  const result = await runLoginAttempt(kv, ip, false);
  check(result.status === 401, `failure ${attempt} stays under the lock`);
}
const fifth = await runLoginAttempt(kv, ip, false);
check(fifth.status === 429, "the fifth failure returns 429");
if (fifth.status === 429) check(fifth.retryAfter <= LOGIN_FAIL_WINDOW_SEC && fifth.retryAfter > 0, "retryAfter is within 15 minutes");
const lockedCorrect = await runLoginAttempt(kv, ip, true);
check(lockedCorrect.status === 429, "a locked IP stays locked even with the right passcode");

const fresh = new MemoryKv();
check((await runLoginAttempt(fresh, ip, false)).status === 401, "a new IP can fail once");
check((await runLoginAttempt(fresh, ip, true)).status === 200, "a correct passcode clears the lock");
check((await runLoginAttempt(fresh, ip, false)).status === 401, "failures start over after success");

const state = emptyMoneyState(new Date("2026-12-13T04:00:00.000Z"));
check(JSON.stringify(parseMoneyState(state)) === JSON.stringify(state), "empty state round-trips");
const recorded = livingExpense();
applyExpenseChange(state, null, recorded);
check(state.currentMonth.livingSpent === 100, "recorded living expense increases livingSpent");
applyExpenseChange(state, recorded, livingExpense({ status: "planned" }));
check(state.currentMonth.livingSpent === 0, "leaving recorded status removes the living amount");
applyExpenseChange(state, null, livingExpense({ category: "social" }));
check(state.currentMonth.livingSpent === 0, "recorded non-living expense does not change livingSpent");
applyExpenseChange(state, null, recorded);
applyExpenseChange(state, recorded, null);
check(state.currentMonth.livingSpent === 0, "deleting a recorded living expense restores the total");

const sample: MoneyState = {
  ...emptyMoneyState(new Date("2026-12-13T04:00:00.000Z")),
  updatedAt: "2026-12-13T04:00:00.000Z",
  creditCards: [
    {
      id: "card-1",
      bank: "測試銀行",
      currentBalance: 20,
      payoffSchedule: [{ month: "2026-12", plannedAmount: 10, paid: false }],
    },
  ],
  expenses: [livingExpense({ status: "planned", amount: 30 })],
};
check(parseMoneyState(sample).creditCards[0]?.bank === "測試銀行", "sample state parses");
let rejected = false;
try {
  parseMoneyState({ ...sample, expenses: [livingExpense({ category: "nope" as Expense["category"] })] });
} catch {
  rejected = true;
}
check(rejected, "invalid expense category is rejected");

const withOutlook: MoneyState = {
  ...sample,
  creditCards: [],
  rules: { ...sample.rules, monthlyLivingCap: 100, monthlySavingsTarget: 10 },
  loans: [{ id: "loan-1", bank: "測試銀行", name: "測試", remainingBalance: 30, monthlyPayment: 20, autoDebitDay: 1 }],
  outlook: {
    asOf: "2026-12-16",
    monthlyIncome: 100,
    incomeLabel: "測試收入",
    items: [
      { id: "a", label: "每月", group: "debt", amount: 5, confirmed: true },
      { id: "b", label: "單次", group: "living", amount: 7, confirmed: false, months: ["2027-02"] },
    ],
    findings: [],
    notes: [],
  },
  insurance: {
    asOf: "2026-12-16",
    source: "測試",
    policies: [{ id: "p", name: "測試", coverage: 1, monthlyPremium: 1, endDate: "2030-01-01", beneficiary: "測試" }],
    others: { count: 1, label: "測試" },
    findings: [],
    questions: [],
  },
};
check(JSON.stringify(parseMoneyState(withOutlook)) === JSON.stringify(withOutlook), "outlook and insurance survive a save");
const months = buildOutlook(withOutlook, withOutlook.outlook!);
check(months.length === 12 && months[0]?.month === "2027-01" && months[11]?.month === "2027-12", "outlook covers the next twelve months");
check(months[0]?.out === 135 && months[0]?.gap === -35, "outlook adds loan, living, items and savings");
check(months[1]?.out === 132 && months[2]?.out === 115, "one-off items and finished loans drop out");

const bill = { id: "bill-1", label: "測試", amount: 9, active: true };
const billed: MoneyState = { ...withOutlook, fixedExpenses: [bill] };
check(buildOutlook(billed, billed.outlook!)[0]?.out === 144, "a fixed bill is added to the outlook");
check(buildOutlook(billed, { ...billed.outlook!, livingIncludes: ["bill-1"] })[0]?.out === 135, "a bill covered by the living cap is not counted twice");

for (const row of buildOutlook(billed, billed.outlook!)) {
  check(monthLines(billed, row).reduce((total, item) => total + item.amount, 0) === row.out, "the month breakdown adds up to the month total");
}

const guard = evaluateGuard({
  amount: 500,
  category: "living",
  paymentMethod: "cash_transfer",
  livingSpent: 0,
  monthlyLivingCap: 10000,
  guardThreshold: 1000,
});
check(guard.light === "green" && guard.remaining === 9500, "small cash living spend is green");
check(
  evaluateGuard({ ...guardInput(), amount: 1000 }).light === "yellow",
  "the guard threshold turns yellow",
);
check(evaluateGuard({ ...guardInput(), amount: 10, paymentMethod: "ctbc_card" }).light === "yellow", "personal card turns yellow");
check(evaluateGuard({ ...guardInput(), amount: 10, paymentMethod: "esun_card" }).light === "yellow", "the other personal card turns yellow");
check(evaluateGuard({ ...guardInput(), category: "subscription", amount: 10 }).light === "yellow", "subscription turns yellow");
check(
  evaluateGuard({ ...guardInput(), amount: 2000, monthlyLivingCap: 1000, paymentMethod: "ctbc_card" }).light === "red",
  "over-cap spending is red even when another warning also applies",
);

const prompt = buildAskPrompt({
  title: "測試午餐",
  amountLabel: "NT$120",
  categoryLabel: "生活費",
  methodLabel: "現金或轉帳",
  remainingLabel: "NT$880",
  capLabel: "NT$1,000",
  spentLabel: "NT$0",
  note: "",
});
check(prompt.includes("請胖子幫忙把關，轉 Doris。"), "ask prompt uses the requested wording");
check(prompt.includes("本月剩餘生活費試算：NT$880"), "ask prompt includes the remaining budget");
check(!prompt.includes("—") && !prompt.includes("–"), "ask prompt has no em dash");

check(snapshotKeyFor("2026-12-14") === "amos:money:snapshot:2026-12-14", "daily snapshot key uses the Taipei date");
check(taipeiDate(new Date("2026-12-13T16:30:00.000Z")) === "2026-12-14", "Taipei date rolls over at UTC+8");
check(taipeiDate(new Date("2026-12-13T15:30:00.000Z")) === "2026-12-13", "Taipei date stays on the previous day before midnight");

process.env.NODE_ENV = "development";
process.env.MONEY_DEV_MEMORY = "1";
const beforeImport = emptyMoneyState(new Date("2026-12-13T04:00:00.000Z"));
beforeImport.rules.monthlyLivingCap = 42;
await commitState(beforeImport);
const imported = emptyMoneyState(new Date("2026-12-13T04:00:00.000Z"));
imported.rules.monthlyLivingCap = 7;
const savedImport = await importState(imported);
check(savedImport.rules.monthlyLivingCap === 7, "import stores the new state");
const live = await readState();
check(live?.rules.monthlyLivingCap === 7, "the live key is the imported state");

// The document an import replaced must survive later saves on the same day.
const store = getKv() as MemoryKv;
const capOf = (raw: unknown): number | null =>
  raw && typeof raw === "object" && "rules" in raw ? (raw as MoneyState).rules.monthlyLivingCap : null;
const backupKeys = () => store.keys().filter((key) => key.startsWith("amos:money:preimport:"));
check(backupKeys().length === 1, "import keeps exactly one pre-import backup");
const afterEdit = await commitState({ ...savedImport, rules: { ...savedImport.rules, monthlyLivingCap: 8 } });
const afterEditBackups = await Promise.all(backupKeys().map((key) => store.get(key)));
check(afterEditBackups.length === 1 && capOf(afterEditBackups[0]) === 42, "a later save does not overwrite the pre-import backup");
check(capOf(await store.get(snapshotKey())) === 8, "the daily snapshot follows the latest save");

// Two devices: the second save from a stale version is refused, not merged over.
const deviceA = await commitState({ ...afterEdit, rules: { ...afterEdit.rules, monthlyLivingCap: 100 } }, afterEdit.updatedAt);
check(deviceA.updatedAt !== afterEdit.updatedAt, "every save gets a new version stamp");
let refused = false;
try {
  await commitState({ ...afterEdit, rules: { ...afterEdit.rules, monthlyLivingCap: 200 } }, afterEdit.updatedAt);
} catch (error) {
  refused = error instanceof MoneyConflict;
}
check(refused, "a save based on a stale version is refused");
check((await readState())?.rules.monthlyLivingCap === 100, "the refused save leaves the other device's data intact");
const deviceARetry = await commitState({ ...deviceA, rules: { ...deviceA.rules, monthlyLivingCap: 300 } }, deviceA.updatedAt);
check(deviceARetry.rules.monthlyLivingCap === 300, "a save based on the current version goes through");

function guardInput() {
  return {
    amount: 10,
    category: "living" as const,
    paymentMethod: "cash_transfer" as const,
    livingSpent: 0,
    monthlyLivingCap: 10000,
    guardThreshold: 1000,
  };
}

if (failed > 0) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("money auth verification passed");
