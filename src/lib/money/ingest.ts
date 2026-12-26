import { roundMoney, taipeiDate, taipeiMonth } from "./format";
import { applyExpenseChange, type Expense, type IngestDraft, type MoneyState } from "./schema";

/**
 * Limits for the machine door. Above any of them the row is refused and mini only writes
 * it to its own log. Raising them is a decision for Amos, not for the scanner.
 */
export const INGEST_LIMITS = {
  /** Rows the machine may add per Taipei day. */
  perDayCount: 30,
  /** Sum the machine may add per Taipei day, NT$. */
  perDayAmount: 60_000,
  /** A single row above this is refused, NT$. */
  perItemAmount: 50_000,
  /** Stop before the expenses list (max 500) fills up; old rows are never dropped to make room. */
  listStopAt: 480,
};

export type IngestRefusal =
  | "list_nearly_full"
  | "daily_count_limit"
  | "daily_amount_limit"
  | "item_amount_limit"
  | "month_not_rolled"
  | "occurred_other_month";

export type IngestOutcome =
  | { result: "added"; expense: Expense }
  | { result: "duplicate"; id: string }
  | { result: "refused"; reason: IngestRefusal };

/**
 * Pure decision plus the append. Mutates `state` only when the result is "added".
 * Never edits or removes an existing row and never touches balances, debts or fixed expenses.
 */
export function applyIngest(state: MoneyState, draft: IngestDraft, now = new Date()): IngestOutcome {
  const existing = state.expenses.find((row) => row.externalId === draft.externalId);
  if (existing) return { result: "duplicate", id: existing.id };

  if (state.expenses.length >= INGEST_LIMITS.listStopAt) return { result: "refused", reason: "list_nearly_full" };
  if (draft.amount > INGEST_LIMITS.perItemAmount) return { result: "refused", reason: "item_amount_limit" };

  // The living total belongs to currentMonth. If the page has not rolled to this month yet,
  // adding to it would pile this month's spending onto last month's figure.
  const thisMonth = taipeiMonth(now);
  if (state.currentMonth.month !== thisMonth) return { result: "refused", reason: "month_not_rolled" };
  if (draft.occurredOn.slice(0, 7) !== thisMonth) return { result: "refused", reason: "occurred_other_month" };

  const today = taipeiDate(now);
  const todays = state.expenses.filter((row) => row.source && taipeiDate(new Date(row.createdAt)) === today);
  if (todays.length >= INGEST_LIMITS.perDayCount) return { result: "refused", reason: "daily_count_limit" };
  const sum = roundMoney(todays.reduce((acc, row) => acc + row.amount, 0));
  if (sum + draft.amount > INGEST_LIMITS.perDayAmount) return { result: "refused", reason: "daily_amount_limit" };

  const expense: Expense = {
    id: crypto.randomUUID(),
    createdAt: now.toISOString(),
    title: draft.title,
    amount: draft.amount,
    category: draft.category,
    paymentMethod: draft.paymentMethod,
    status: "recorded",
    source: draft.source,
    externalId: draft.externalId,
    occurredOn: draft.occurredOn,
  };
  if (draft.merchant) expense.merchant = draft.merchant;
  if (draft.cardLast4) expense.cardLast4 = draft.cardLast4;
  if (draft.note) expense.note = draft.note;
  state.expenses.unshift(expense);
  applyExpenseChange(state, null, expense);
  return { result: "added", expense };
}
