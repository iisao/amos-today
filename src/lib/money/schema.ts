import { roundMoney, taipeiMonth } from "./format";

export type ExpenseCategory = "living" | "reimbursement" | "subscription" | "social" | "fixed";
export type PaymentMethod = "cash_transfer" | "ctbc_card" | "esun_card" | "company_card" | "other";
export type ExpenseStatus = "planned" | "approved" | "rejected" | "recorded";
export type DorisVerdict = "green" | "yellow" | "red";
export type ReimbursementStatus = "pending" | "received_to_debt";

export interface PayoffInstallment {
  month: string;
  plannedAmount: number;
  paid: boolean;
  note?: string;
}

export interface CreditCard {
  id: string;
  bank: string;
  currentBalance: number;
  minDue?: number;
  statementNote?: string;
  payoffSchedule: PayoffInstallment[];
}

export interface CashGapItem {
  id: string;
  label: string;
  amount: number;
  dueDate?: string;
  paid: boolean;
  category?: string;
  note?: string;
}

export interface Loan {
  id: string;
  bank: string;
  name: string;
  remainingBalance: number;
  monthlyPayment: number;
  autoDebitDay: number;
  note?: string;
}

export interface FixedExpense {
  id: string;
  label: string;
  amount: number;
  dayOfMonth?: number;
  active: boolean;
  note?: string;
}

export interface SavingsRecord {
  month: string;
  target: number;
  actual: number;
  completed: boolean;
  note?: string;
}

export interface Reimbursement {
  id: string;
  label: string;
  amount: number;
  expectedDate?: string;
  status: ReimbursementStatus;
  note?: string;
}

export interface CompanySubscription {
  id: string;
  service: string;
  monthlyAmount: number;
  currency: string;
  migratedToCompanyCard: boolean;
  targetDate?: string;
  note?: string;
}

export interface Expense {
  id: string;
  createdAt: string;
  title: string;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PaymentMethod;
  status: ExpenseStatus;
  dorisVerdict?: DorisVerdict;
  dorisNote?: string;
  note?: string;
}

export interface MoneyState {
  updatedAt: string;
  rules: {
    monthlyLivingCap: number;
    monthlySavingsTarget: number;
    guardThreshold: number;
    planName: string;
  };
  currentMonth: {
    month: string;
    livingSpent: number;
    savingsCompleted: boolean;
    savingsActual: number;
  };
  cashGapItems: CashGapItem[];
  creditCards: CreditCard[];
  loans: Loan[];
  fixedExpenses: FixedExpense[];
  savingsHistory: SavingsRecord[];
  reimbursements: Reimbursement[];
  companySubscriptions: CompanySubscription[];
  expenses: Expense[];
}

export class MoneyInputError extends Error {
  field: string;
  constructor(field: string) {
    super(field);
    this.name = "MoneyInputError";
    this.field = field;
  }
}

const CATEGORIES = ["living", "reimbursement", "subscription", "social", "fixed"] as const;
const METHODS = ["cash_transfer", "ctbc_card", "esun_card", "company_card", "other"] as const;
const STATUSES = ["planned", "approved", "rejected", "recorded"] as const;
const VERDICTS = ["green", "yellow", "red"] as const;
const REIMBURSE = ["pending", "received_to_debt"] as const;
const MAX_MONEY = 1_000_000_000;

function bad(field: string): never {
  throw new MoneyInputError(field);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function money(value: unknown, field: string, min = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) bad(field);
  if (value < min || value > MAX_MONEY) bad(field);
  return roundMoney(value);
}

function dayNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 31) bad(field);
  return value;
}

function flag(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") bad(field);
  return value;
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") bad(field);
  const clean = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  if (!clean || clean.length > max) bad(field);
  return clean;
}

function optText(obj: Record<string, unknown>, key: string, field: string, max: number): string | undefined {
  if (!(key in obj) || obj[key] == null || obj[key] === "") return undefined;
  return text(obj[key], field, max);
}

function idOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) bad(field);
  return value;
}

function monthOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) bad(field);
  return value;
}

function dateOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) bad(field);
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day));
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() !== month! - 1 || utc.getUTCDate() !== day) {
    bad(field);
  }
  return value;
}

function optDate(obj: Record<string, unknown>, key: string, field: string): string | undefined {
  if (!(key in obj) || obj[key] == null || obj[key] === "") return undefined;
  return dateOf(obj[key], field);
}

function oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !(allowed as readonly string[]).includes(value)) bad(field);
  return value as T;
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) bad(field);
  return value;
}

function unique(ids: string[], field: string): void {
  if (new Set(ids).size !== ids.length) bad(field);
}

function isoStamp(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 40) bad(field);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) bad(field);
  return date.toISOString();
}

export function emptyMoneyState(now = new Date()): MoneyState {
  return {
    updatedAt: "",
    rules: {
      monthlyLivingCap: 0,
      monthlySavingsTarget: 0,
      guardThreshold: 1000,
      planName: "2027 方案 B",
    },
    currentMonth: {
      month: taipeiMonth(now),
      livingSpent: 0,
      savingsCompleted: false,
      savingsActual: 0,
    },
    cashGapItems: [],
    creditCards: [],
    loans: [],
    fixedExpenses: [],
    savingsHistory: [],
    reimbursements: [],
    companySubscriptions: [],
    expenses: [],
  };
}

export function parseMoneyState(input: unknown): MoneyState {
  if (!isRecord(input)) bad("state");
  const rulesIn = input.rules;
  if (!isRecord(rulesIn)) bad("rules");
  const monthIn = input.currentMonth;
  if (!isRecord(monthIn)) bad("currentMonth");

  const updatedAt = typeof input.updatedAt === "string" && input.updatedAt.length <= 40 ? input.updatedAt : "";

  const cashGapItems = list(input.cashGapItems, "cashGapItems", 200).map((item, index) => {
    if (!isRecord(item)) bad(`cashGapItems[${index}]`);
    const field = `cashGapItems[${index}]`;
    const row: CashGapItem = {
      id: idOf(item.id, `${field}.id`),
      label: text(item.label, `${field}.label`, 80),
      amount: money(item.amount, `${field}.amount`),
      paid: flag(item.paid, `${field}.paid`),
    };
    const dueDate = optDate(item, "dueDate", `${field}.dueDate`);
    const category = optText(item, "category", `${field}.category`, 40);
    const note = optText(item, "note", `${field}.note`, 500);
    if (dueDate) row.dueDate = dueDate;
    if (category) row.category = category;
    if (note) row.note = note;
    return row;
  });
  unique(cashGapItems.map((item) => item.id), "cashGapItems.id");

  const creditCards = list(input.creditCards, "creditCards", 30).map((item, index) => {
    if (!isRecord(item)) bad(`creditCards[${index}]`);
    const field = `creditCards[${index}]`;
    const schedule = list(item.payoffSchedule, `${field}.payoffSchedule`, 120).map((step, stepIndex) => {
      if (!isRecord(step)) bad(`${field}.payoffSchedule[${stepIndex}]`);
      const stepField = `${field}.payoffSchedule[${stepIndex}]`;
      const row: PayoffInstallment = {
        month: monthOf(step.month, `${stepField}.month`),
        plannedAmount: money(step.plannedAmount, `${stepField}.plannedAmount`),
        paid: flag(step.paid, `${stepField}.paid`),
      };
      const note = optText(step, "note", `${stepField}.note`, 200);
      if (note) row.note = note;
      return row;
    });
    const card: CreditCard = {
      id: idOf(item.id, `${field}.id`),
      bank: text(item.bank, `${field}.bank`, 40),
      currentBalance: money(item.currentBalance, `${field}.currentBalance`),
      payoffSchedule: schedule,
    };
    if ("minDue" in item && item.minDue != null && item.minDue !== "") {
      card.minDue = money(item.minDue, `${field}.minDue`);
    }
    const statementNote = optText(item, "statementNote", `${field}.statementNote`, 500);
    if (statementNote) card.statementNote = statementNote;
    return card;
  });
  unique(creditCards.map((card) => card.id), "creditCards.id");

  const loans = list(input.loans, "loans", 30).map((item, index) => {
    if (!isRecord(item)) bad(`loans[${index}]`);
    const field = `loans[${index}]`;
    const row: Loan = {
      id: idOf(item.id, `${field}.id`),
      bank: text(item.bank, `${field}.bank`, 40),
      name: text(item.name, `${field}.name`, 80),
      remainingBalance: money(item.remainingBalance, `${field}.remainingBalance`),
      monthlyPayment: money(item.monthlyPayment, `${field}.monthlyPayment`),
      autoDebitDay: dayNumber(item.autoDebitDay, `${field}.autoDebitDay`),
    };
    const note = optText(item, "note", `${field}.note`, 500);
    if (note) row.note = note;
    return row;
  });
  unique(loans.map((loan) => loan.id), "loans.id");

  const fixedExpenses = list(input.fixedExpenses, "fixedExpenses", 80).map((item, index) => {
    if (!isRecord(item)) bad(`fixedExpenses[${index}]`);
    const field = `fixedExpenses[${index}]`;
    const row: FixedExpense = {
      id: idOf(item.id, `${field}.id`),
      label: text(item.label, `${field}.label`, 80),
      amount: money(item.amount, `${field}.amount`),
      active: flag(item.active, `${field}.active`),
    };
    if ("dayOfMonth" in item && item.dayOfMonth != null && item.dayOfMonth !== "") {
      row.dayOfMonth = dayNumber(item.dayOfMonth, `${field}.dayOfMonth`);
    }
    const note = optText(item, "note", `${field}.note`, 500);
    if (note) row.note = note;
    return row;
  });
  unique(fixedExpenses.map((item) => item.id), "fixedExpenses.id");

  const savingsHistory = list(input.savingsHistory, "savingsHistory", 120).map((item, index) => {
    if (!isRecord(item)) bad(`savingsHistory[${index}]`);
    const field = `savingsHistory[${index}]`;
    const row: SavingsRecord = {
      month: monthOf(item.month, `${field}.month`),
      target: money(item.target, `${field}.target`),
      actual: money(item.actual, `${field}.actual`),
      completed: flag(item.completed, `${field}.completed`),
    };
    const note = optText(item, "note", `${field}.note`, 500);
    if (note) row.note = note;
    return row;
  });

  const reimbursements = list(input.reimbursements, "reimbursements", 200).map((item, index) => {
    if (!isRecord(item)) bad(`reimbursements[${index}]`);
    const field = `reimbursements[${index}]`;
    const row: Reimbursement = {
      id: idOf(item.id, `${field}.id`),
      label: text(item.label, `${field}.label`, 80),
      amount: money(item.amount, `${field}.amount`),
      status: oneOf(item.status, `${field}.status`, REIMBURSE),
    };
    const expectedDate = optDate(item, "expectedDate", `${field}.expectedDate`);
    const note = optText(item, "note", `${field}.note`, 500);
    if (expectedDate) row.expectedDate = expectedDate;
    if (note) row.note = note;
    return row;
  });
  unique(reimbursements.map((item) => item.id), "reimbursements.id");

  const companySubscriptions = list(input.companySubscriptions, "companySubscriptions", 80).map((item, index) => {
    if (!isRecord(item)) bad(`companySubscriptions[${index}]`);
    const field = `companySubscriptions[${index}]`;
    const row: CompanySubscription = {
      id: idOf(item.id, `${field}.id`),
      service: text(item.service, `${field}.service`, 80),
      monthlyAmount: money(item.monthlyAmount, `${field}.monthlyAmount`),
      currency: text(item.currency, `${field}.currency`, 12),
      migratedToCompanyCard: flag(item.migratedToCompanyCard, `${field}.migratedToCompanyCard`),
    };
    const targetDate = optDate(item, "targetDate", `${field}.targetDate`);
    const note = optText(item, "note", `${field}.note`, 500);
    if (targetDate) row.targetDate = targetDate;
    if (note) row.note = note;
    return row;
  });
  unique(companySubscriptions.map((item) => item.id), "companySubscriptions.id");

  const expenses = list(input.expenses, "expenses", 500).map((item, index) => parseExpense(item, `expenses[${index}]`));
  unique(expenses.map((item) => item.id), "expenses.id");

  return {
    updatedAt,
    rules: {
      monthlyLivingCap: money(rulesIn.monthlyLivingCap, "rules.monthlyLivingCap"),
      monthlySavingsTarget: money(rulesIn.monthlySavingsTarget, "rules.monthlySavingsTarget"),
      guardThreshold: money(rulesIn.guardThreshold, "rules.guardThreshold"),
      planName: text(rulesIn.planName, "rules.planName", 40),
    },
    currentMonth: {
      month: monthOf(monthIn.month, "currentMonth.month"),
      livingSpent: money(monthIn.livingSpent, "currentMonth.livingSpent"),
      savingsCompleted: flag(monthIn.savingsCompleted, "currentMonth.savingsCompleted"),
      savingsActual: money(monthIn.savingsActual, "currentMonth.savingsActual"),
    },
    cashGapItems,
    creditCards,
    loans,
    fixedExpenses,
    savingsHistory,
    reimbursements,
    companySubscriptions,
    expenses,
  };
}

function parseExpense(input: unknown, field: string): Expense {
  if (!isRecord(input)) bad(field);
  const row: Expense = {
    id: idOf(input.id, `${field}.id`),
    createdAt: isoStamp(input.createdAt, `${field}.createdAt`),
    title: text(input.title, `${field}.title`, 80),
    amount: money(input.amount, `${field}.amount`),
    category: oneOf(input.category, `${field}.category`, CATEGORIES),
    paymentMethod: oneOf(input.paymentMethod, `${field}.paymentMethod`, METHODS),
    status: oneOf(input.status, `${field}.status`, STATUSES),
  };
  if ("dorisVerdict" in input && input.dorisVerdict != null && input.dorisVerdict !== "") {
    row.dorisVerdict = oneOf(input.dorisVerdict, `${field}.dorisVerdict`, VERDICTS);
  }
  const dorisNote = optText(input, "dorisNote", `${field}.dorisNote`, 500);
  const note = optText(input, "note", `${field}.note`, 500);
  if (dorisNote) row.dorisNote = dorisNote;
  if (note) row.note = note;
  return row;
}

export interface NewExpenseDraft {
  title: string;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PaymentMethod;
  status: "planned" | "recorded";
  note?: string;
}

export function parseNewExpense(input: unknown): NewExpenseDraft {
  if (!isRecord(input)) bad("expense");
  const amount = money(input.amount, "amount");
  if (amount <= 0) bad("amount");
  const draft: NewExpenseDraft = {
    title: text(input.title, "title", 80),
    amount,
    category: oneOf(input.category, "category", CATEGORIES),
    paymentMethod: oneOf(input.paymentMethod, "paymentMethod", METHODS),
    status: oneOf(input.status, "status", ["planned", "recorded"] as const),
  };
  const note = optText(input, "note", "note", 500);
  if (note) draft.note = note;
  return draft;
}

export interface ExpensePatch {
  id: string;
  action?: "delete";
  status?: ExpenseStatus;
  dorisVerdict?: DorisVerdict | null;
  dorisNote?: string | null;
}

export function parseExpensePatch(input: unknown): ExpensePatch {
  if (!isRecord(input)) bad("expense");
  const patch: ExpensePatch = { id: idOf(input.id, "id") };
  if (input.action === "delete") {
    patch.action = "delete";
    return patch;
  }
  if ("status" in input && input.status != null) {
    patch.status = oneOf(input.status, "status", STATUSES);
  }
  if ("dorisVerdict" in input) {
    if (input.dorisVerdict == null || input.dorisVerdict === "") patch.dorisVerdict = null;
    else patch.dorisVerdict = oneOf(input.dorisVerdict, "dorisVerdict", VERDICTS);
  }
  if ("dorisNote" in input) {
    if (input.dorisNote == null || input.dorisNote === "") patch.dorisNote = null;
    else patch.dorisNote = text(input.dorisNote, "dorisNote", 500);
  }
  if (patch.status == null && patch.dorisVerdict === undefined && patch.dorisNote === undefined) {
    bad("expense");
  }
  return patch;
}

/** Amount counted toward the current living total. */
export function livingShare(expense: Expense | null): number {
  if (!expense) return 0;
  if (expense.status !== "recorded" || expense.category !== "living") return 0;
  return roundMoney(expense.amount);
}

export function applyExpenseChange(state: MoneyState, before: Expense | null, after: Expense | null): void {
  const next = roundMoney(state.currentMonth.livingSpent - livingShare(before) + livingShare(after));
  state.currentMonth.livingSpent = next < 0 ? 0 : next;
}
