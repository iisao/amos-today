import type { APIRoute } from "astro";

import { requireMoneyAuth } from "../../../lib/money/session";
import { isResponse, json, readJson } from "../../../lib/money/http";
import { commitState, MoneyConflict, MoneyUnavailable, readState } from "../../../lib/money/redis";
import {
  applyExpenseChange,
  emptyMoneyState,
  MoneyInputError,
  parseExpensePatch,
  parseNewExpense,
  type Expense,
  type MoneyState,
} from "../../../lib/money/schema";

export const prerender = false;

function fail(error: unknown): Response {
  if (error instanceof MoneyInputError) return json({ error: "資料格式不正確。", field: error.field }, 400);
  if (error instanceof MoneyConflict) return json({ error: "另一台裝置剛好同時在存，請再按一次。", conflict: true }, 409);
  if (error instanceof MoneyUnavailable) return json({ error: "暫時無法儲存。" }, 503);
  return json({ error: "暫時無法儲存。" }, 503);
}

async function load(): Promise<MoneyState> {
  return (await readState()) ?? emptyMoneyState();
}

export const POST: APIRoute = async ({ request }) => {
  const denied = await requireMoneyAuth(request);
  if (denied) return denied;
  const body = await readJson(request);
  if (isResponse(body)) return body;
  try {
    const draft = parseNewExpense(body);
    const state = await load();
    const expense: Expense = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      title: draft.title,
      amount: draft.amount,
      category: draft.category,
      paymentMethod: draft.paymentMethod,
      status: draft.status,
    };
    if (draft.note) expense.note = draft.note;
    const base = state.updatedAt;
    state.expenses.unshift(expense);
    applyExpenseChange(state, null, expense);
    return json(await commitState(state, base));
  } catch (error) {
    return fail(error);
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  const denied = await requireMoneyAuth(request);
  if (denied) return denied;
  const body = await readJson(request);
  if (isResponse(body)) return body;
  try {
    const patch = parseExpensePatch(body);
    const state = await load();
    const base = state.updatedAt;
    const index = state.expenses.findIndex((item) => item.id === patch.id);
    if (index < 0) return json({ error: "找不到這筆紀錄。" }, 404);
    const current = state.expenses[index]!;
    if (patch.action === "delete") {
      applyExpenseChange(state, current, null);
      state.expenses.splice(index, 1);
      return json(await commitState(state, base));
    }
    const next: Expense = { ...current };
    if (patch.status) next.status = patch.status;
    if (patch.dorisVerdict === null) delete next.dorisVerdict;
    else if (patch.dorisVerdict) next.dorisVerdict = patch.dorisVerdict;
    if (patch.dorisNote === null) delete next.dorisNote;
    else if (typeof patch.dorisNote === "string") next.dorisNote = patch.dorisNote;
    applyExpenseChange(state, current, next);
    state.expenses[index] = next;
    return json(await commitState(state, base));
  } catch (error) {
    return fail(error);
  }
};
