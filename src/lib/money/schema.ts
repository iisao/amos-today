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
  /** Machine-written rows only. Where the row came from: the mail scan or the LINE scan on mini. */
  source?: ExpenseSource;
  /** Machine-written rows only. Stable fingerprint used to refuse the same purchase twice. */
  externalId?: string;
  /** Day the purchase happened (Asia/Taipei). createdAt is only when the row was written. */
  occurredOn?: string;
  merchant?: string;
  /** Last four digits of the card. Never the full number. */
  cardLast4?: string;
}

export type ExpenseSource = "auto:line" | "auto:mail";
export const EXPENSE_SOURCES = ["auto:line", "auto:mail"] as const;

export interface Finding {
  title: string;
  text: string;
}

export interface OutlookItem {
  id: string;
  label: string;
  group: "living" | "debt";
  amount: number;
  /** Explicit payment months. When absent the item is monthly, limited by from/to. */
  months?: string[];
  from?: string;
  to?: string;
  confirmed: boolean;
  note?: string;
}

export interface Outlook {
  asOf: string;
  monthlyIncome: number;
  incomeLabel: string;
  incomePlan?: {
    label: string;
    confirmed: boolean;
    note?: string;
    months: { month: string; amount: number }[];
  };
  /** Ids of fixed expenses already covered by the monthly living cap, so they are not counted twice. */
  livingIncludes?: string[];
  items: OutlookItem[];
  findings: Finding[];
  notes: string[];
}

export interface Policy {
  id: string;
  name: string;
  coverage: number;
  monthlyPremium: number;
  endDate: string;
  beneficiary: string;
  note?: string;
}

export interface Insurance {
  asOf: string;
  source: string;
  policies: Policy[];
  others: { count: number; label: string };
  debtNote?: string;
  findings: Finding[];
  questions: string[];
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
  outlook?: Outlook;
  insurance?: Insurance;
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

  const outlook = input.outlook == null ? undefined : parseOutlook(input.outlook);
  const insurance = input.insurance == null ? undefined : parseInsurance(input.insurance);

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
    ...(outlook ? { outlook } : {}),
    ...(insurance ? { insurance } : {}),
  };
}

function parseFindings(input: unknown, field: string): Finding[] {
  return list(input, field, 12).map((item, index) => {
    if (!isRecord(item)) bad(`${field}[${index}]`);
    return {
      title: text(item.title, `${field}[${index}].title`, 80),
      text: text(item.text, `${field}[${index}].text`, 500),
    };
  });
}

function parseTexts(input: unknown, field: string): string[] {
  return list(input, field, 30).map((item, index) => text(item, `${field}[${index}]`, 500));
}

function parseOutlook(input: unknown): Outlook {
  if (!isRecord(input)) bad("outlook");
  const items = list(input.items, "outlook.items", 60).map((item, index) => {
    const field = `outlook.items[${index}]`;
    if (!isRecord(item)) bad(field);
    const row: OutlookItem = {
      id: idOf(item.id, `${field}.id`),
      label: text(item.label, `${field}.label`, 80),
      group: oneOf(item.group, `${field}.group`, ["living", "debt"] as const),
      amount: money(item.amount, `${field}.amount`),
      confirmed: flag(item.confirmed, `${field}.confirmed`),
    };
    if (item.months != null) row.months = list(item.months, `${field}.months`, 60).map((month) => monthOf(month, `${field}.months`));
    if (item.from != null) row.from = monthOf(item.from, `${field}.from`);
    if (item.to != null) row.to = monthOf(item.to, `${field}.to`);
    const note = optText(item, "note", `${field}.note`, 300);
    if (note) row.note = note;
    return row;
  });
  unique(items.map((item) => item.id), "outlook.items.id");
  const result: Outlook = {
    asOf: dateOf(input.asOf, "outlook.asOf"),
    monthlyIncome: money(input.monthlyIncome, "outlook.monthlyIncome"),
    incomeLabel: text(input.incomeLabel, "outlook.incomeLabel", 40),
    items,
    findings: parseFindings(input.findings, "outlook.findings"),
    notes: parseTexts(input.notes, "outlook.notes"),
  };
  if (input.livingIncludes != null) {
    result.livingIncludes = list(input.livingIncludes, "outlook.livingIncludes", 80).map((id) => idOf(id, "outlook.livingIncludes"));
  }
  if (input.incomePlan != null) {
    const plan = input.incomePlan;
    if (!isRecord(plan)) bad("outlook.incomePlan");
    const note = optText(plan, "note", "outlook.incomePlan.note", 300);
    result.incomePlan = {
      label: text(plan.label, "outlook.incomePlan.label", 60),
      confirmed: flag(plan.confirmed, "outlook.incomePlan.confirmed"),
      ...(note ? { note } : {}),
      months: list(plan.months, "outlook.incomePlan.months", 60).map((item) => {
        if (!isRecord(item)) bad("outlook.incomePlan.months");
        return {
          month: monthOf(item.month, "outlook.incomePlan.months.month"),
          amount: money(item.amount, "outlook.incomePlan.months.amount"),
        };
      }),
    };
  }
  return result;
}

function parseInsurance(input: unknown): Insurance {
  if (!isRecord(input)) bad("insurance");
  const others = input.others;
  if (!isRecord(others)) bad("insurance.others");
  const count = others.count;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || count > 50) bad("insurance.others.count");
  const policies = list(input.policies, "insurance.policies", 30).map((item, index) => {
    const field = `insurance.policies[${index}]`;
    if (!isRecord(item)) bad(field);
    const row: Policy = {
      id: idOf(item.id, `${field}.id`),
      name: text(item.name, `${field}.name`, 80),
      coverage: money(item.coverage, `${field}.coverage`),
      monthlyPremium: money(item.monthlyPremium, `${field}.monthlyPremium`),
      endDate: dateOf(item.endDate, `${field}.endDate`),
      beneficiary: text(item.beneficiary, `${field}.beneficiary`, 80),
    };
    const note = optText(item, "note", `${field}.note`, 300);
    if (note) row.note = note;
    return row;
  });
  unique(policies.map((item) => item.id), "insurance.policies.id");
  const debtNote = optText(input, "debtNote", "insurance.debtNote", 300);
  return {
    asOf: dateOf(input.asOf, "insurance.asOf"),
    source: text(input.source, "insurance.source", 300),
    policies,
    others: { count, label: text(others.label, "insurance.others.label", 200) },
    ...(debtNote ? { debtNote } : {}),
    findings: parseFindings(input.findings, "insurance.findings"),
    questions: parseTexts(input.questions, "insurance.questions"),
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
  // Fields written by the machine door. Older rows have none of them and still parse.
  if ("source" in input && input.source != null && input.source !== "") {
    row.source = oneOf(input.source, `${field}.source`, EXPENSE_SOURCES);
  }
  if ("externalId" in input && input.externalId != null && input.externalId !== "") {
    row.externalId = externalIdOf(input.externalId, `${field}.externalId`);
  }
  const occurredOn = optDate(input, "occurredOn", `${field}.occurredOn`);
  const merchant = optText(input, "merchant", `${field}.merchant`, 80);
  if (occurredOn) row.occurredOn = occurredOn;
  if (merchant) row.merchant = merchant;
  if ("cardLast4" in input && input.cardLast4 != null && input.cardLast4 !== "") {
    row.cardLast4 = last4Of(input.cardLast4, `${field}.cardLast4`);
  }
  return row;
}

function externalIdOf(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9:_-]{8,120}$/.test(value)) bad(field);
  return value;
}

function last4Of(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) bad(field);
  return value;
}

export interface IngestDraft {
  title: string;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PaymentMethod;
  occurredOn: string;
  source: ExpenseSource;
  externalId: string;
  merchant?: string;
  cardLast4?: string;
  note?: string;
}

/** Body of POST /api/money/ingest. Every machine row is recorded; there is no "planned" here. */
export function parseIngest(input: unknown): IngestDraft {
  if (!isRecord(input)) bad("ingest");
  const amount = money(input.amount, "amount");
  if (amount <= 0) bad("amount");
  const draft: IngestDraft = {
    title: text(input.title, "title", 80),
    amount,
    category: oneOf(input.category, "category", CATEGORIES),
    paymentMethod: oneOf(input.paymentMethod, "paymentMethod", METHODS),
    occurredOn: dateOf(input.occurredOn, "occurredOn"),
    source: oneOf(input.source, "source", EXPENSE_SOURCES),
    externalId: externalIdOf(input.externalId, "externalId"),
  };
  const merchant = optText(input, "merchant", "merchant", 80);
  const note = optText(input, "note", "note", 500);
  if (merchant) draft.merchant = merchant;
  if (note) draft.note = note;
  if ("cardLast4" in input && input.cardLast4 != null && input.cardLast4 !== "") {
    draft.cardLast4 = last4Of(input.cardLast4, "cardLast4");
  }
  return draft;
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
