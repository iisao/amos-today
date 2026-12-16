/**
 * The next twelve months for /money: money out against money in.
 * All amounts come from MoneyState, never from this file.
 */
import type { MoneyState, Outlook, OutlookItem } from "./schema";

const HORIZON = 12;

function addMonths(month: string, step: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + step;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function itemAmount(item: OutlookItem, month: string): number {
  if (item.months) return item.months.includes(month) ? item.amount : 0;
  if (item.from && month < item.from) return 0;
  if (item.to && month > item.to) return 0;
  return item.amount;
}

export interface OutlookMonth {
  month: string;
  living: number;
  debt: number;
  card: number;
  save: number;
  out: number;
  income: number;
  plan: number | null;
  gap: number;
  planGap: number | null;
}

/** Combines the outlook's own items with the loans, fixed bills, card plan and savings already on the page. */
export function buildOutlook(state: MoneyState, outlook: Outlook): OutlookMonth[] {
  const loans = state.loans.map((loan) => ({ left: loan.remainingBalance, pay: loan.monthlyPayment }));
  const covered = new Set(outlook.livingIncludes ?? []);
  const fixed = state.fixedExpenses.filter((item) => item.active && !covered.has(item.id)).reduce((sum, item) => sum + item.amount, 0);
  return Array.from({ length: HORIZON }, (_, i) => {
    const month = addMonths(state.currentMonth.month, i + 1);
    let debt = 0;
    for (const loan of loans) {
      const pay = Math.min(loan.left, loan.pay);
      loan.left -= pay;
      debt += pay;
    }
    let living = state.rules.monthlyLivingCap + fixed;
    for (const item of outlook.items) {
      if (item.group === "debt") debt += itemAmount(item, month);
      else living += itemAmount(item, month);
    }
    const card = state.creditCards
      .flatMap((row) => row.payoffSchedule)
      .filter((step) => step.month === month && !step.paid)
      .reduce((sum, step) => sum + step.plannedAmount, 0);
    const saved = state.savingsHistory.find((row) => row.month === month);
    const save = saved ? (saved.completed ? 0 : Math.max(0, saved.target - saved.actual)) : state.rules.monthlySavingsTarget;
    const out = living + debt + card + save;
    const plan = outlook.incomePlan?.months.find((row) => row.month === month)?.amount ?? null;
    return {
      month,
      living,
      debt,
      card,
      save,
      out,
      income: outlook.monthlyIncome,
      plan,
      gap: outlook.monthlyIncome - out,
      planGap: plan === null ? null : plan - out,
    };
  });
}
