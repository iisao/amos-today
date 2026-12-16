import { evaluateGuard } from "./guard";
import { renderDashboard } from "./dashboard";
import { LOOKS, renderLook } from "./looks";
import { CATEGORY_LABEL, METHOD_LABEL } from "./labels";
import { amountInputValue, formatTaipeiStamp, formatTwd, roundMoney } from "./format";
import { buildAskPrompt } from "./prompt";
import type {
  CompanySubscription,
  CreditCard,
  Expense,
  ExpenseCategory,
  FixedExpense,
  Loan,
  MoneyState,
  PaymentMethod,
  Reimbursement,
  SavingsRecord,
} from "./schema";

let root: HTMLElement;
let state: MoneyState | null = null;
let rev = 0;
/** The rev that the server last accepted. rev !== savedRev means there are unsaved edits. */
let savedRev = 0;
/** When true, syncBoundInputs also overwrites the field that has focus. */
let forceSync = false;
let timer: number | undefined;
let queue: Promise<void> = Promise.resolve();
let expenseBusy = false;

const LIGHT_TEXT = {
  green: "綠燈（預算內、免把關）",
  yellow: "黃燈（達把關門檻，建議先問胖子轉 Doris）",
  red: "紅燈（超出本月生活費上限，務必先問胖子）",
} as const;

export function startMoneyApp(appRoot: HTMLElement): void {
  if (appRoot.dataset.ready === "1") return;
  appRoot.dataset.ready = "1";
  root = appRoot;
  bind();
  void refresh();
}

function must<T extends Element>(selector: string): T {
  const found = root.querySelector(selector);
  if (!found) throw new Error(selector);
  return found as T;
}

function text(selector: string, value: string): void {
  const found = root.querySelector(selector);
  if (found) found.textContent = value;
}

function setStatus(value: string): void {
  text("#save-status", value);
}

function toast(message: string): void {
  const el = must<HTMLElement>("#toast");
  el.textContent = message;
  el.hidden = false;
  window.setTimeout(() => {
    if (el.textContent === message) el.hidden = true;
  }, 2800);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function parseAmount(raw: string): number | null {
  const cleaned = raw.trim().replaceAll(",", "").replace(/\.$/, "");
  if (!cleaned) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000_000) return null;
  return roundMoney(amount);
}

function uid(): string {
  return crypto.randomUUID();
}

function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function scheduleSave(): void {
  rev += 1;
  if (timer) window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    void enqueue(() => putState());
  }, 450);
}

function saveNow(): void {
  rev += 1;
  if (timer) window.clearTimeout(timer);
  timer = undefined;
  void enqueue(() => putState());
}

async function putState(): Promise<void> {
  if (!state) return;
  const sent = rev;
  setStatus("儲存中");
  const response = await fetch("/api/money/data", {
    method: "PUT",
    headers: { "content-type": "application/json", "x-money-base": `rev:${state.updatedAt}` },
    body: JSON.stringify(state),
  });
  if (response.status === 401) {
    location.reload();
    return;
  }
  if (response.status === 409) {
    // Another device saved first. Load its version instead of overwriting it.
    const hadEdits = rev !== savedRev;
    const loaded = await refresh(true);
    if (!loaded) {
      toast("另一台裝置剛改過，但最新內容載入失敗。請重新整理頁面再繼續。");
      setStatus("需要重新整理");
      return;
    }
    savedRev = rev;
    toast(
      hadEdits
        ? "另一台裝置剛改過，已載入最新內容。剛才那筆修改沒有存，請再改一次。"
        : "另一台裝置剛改過，已載入最新內容。",
    );
    return;
  }
  const data = (await response.json().catch(() => null)) as { error?: string; field?: string; updatedAt?: string } | null;
  if (!response.ok) {
    const field = data && typeof data.field === "string" ? `（${data.field}）` : "";
    toast(`儲存失敗${field}。`);
    setStatus("儲存失敗");
    return;
  }
  // Always track the saved version, even if the user typed again meanwhile.
  if (state && data && typeof data.updatedAt === "string") state.updatedAt = data.updatedAt;
  savedRev = Math.max(savedRev, sent);
  if (state && data && typeof data.updatedAt === "string" && sent === rev) {
    text("#updated", `更新於 ${formatTaipeiStamp(data.updatedAt)}（台北）`);
  }
  setStatus("已儲存");
}

/** Loads the server's version. `force` also overwrites the field being typed in. Returns false on failure. */
async function refresh(force = false): Promise<boolean> {
  setStatus("讀取中");
  let response: Response;
  try {
    response = await fetch("/api/money/data");
  } catch {
    toast("暫時無法讀取資料。");
    setStatus("讀取失敗");
    return false;
  }
  if (response.status === 401) {
    location.reload();
    return false;
  }
  if (!response.ok) {
    toast("暫時無法讀取資料。");
    setStatus("讀取失敗");
    return false;
  }
  state = (await response.json()) as MoneyState;
  forceSync = force;
  try {
    syncBoundInputs();
  } finally {
    forceSync = false;
  }
  renderLists();
  updateDerived();
  updateSimulator();
  text("#updated", state.updatedAt ? `更新於 ${formatTaipeiStamp(state.updatedAt)}（台北）` : "尚無更新");
  setStatus("");
  return true;
}

function setValue(selector: string, value: string): void {
  const el = root.querySelector(selector);
  if (!(el instanceof HTMLInputElement)) return;
  if (document.activeElement === el && !forceSync) return;
  if (el.value !== value) el.value = value;
}

function syncBoundInputs(): void {
  if (!state) return;
  setValue("#cap", amountInputValue(state.rules.monthlyLivingCap));
  setValue("#save-target", amountInputValue(state.rules.monthlySavingsTarget));
  setValue("#threshold", amountInputValue(state.rules.guardThreshold));
  setValue("#plan-name", state.rules.planName);
  setValue("#month", state.currentMonth.month);
  setValue("#spent", amountInputValue(state.currentMonth.livingSpent));
  setValue("#save-actual", amountInputValue(state.currentMonth.savingsActual));
}

function updateDerived(): void {
  if (!state) return;
  const dash = root.querySelector("#dash");
  const look = new URLSearchParams(window.location.search).get("look") ?? "";
  if (dash instanceof HTMLElement) {
    if (LOOKS.some((item) => item.id === look)) renderLook(dash, state, look);
    else renderDashboard(dash, state);
  }
  const cap = state.rules.monthlyLivingCap;
  const spent = state.currentMonth.livingSpent;
  const remaining = roundMoney(cap - spent);
  text("#month-remaining", remaining < 0 ? `超出 ${formatTwd(Math.abs(remaining))}` : formatTwd(remaining));
  const monthBar = must<HTMLElement>("#month-bar");
  const monthFill = monthBar.querySelector("span");
  const monthPct = cap > 0 ? Math.min(100, Math.max(0, (spent / cap) * 100)) : spent > 0 ? 100 : 0;
  if (monthFill instanceof HTMLElement) monthFill.style.width = `${monthPct}%`;
  monthBar.classList.toggle("is-over", remaining < 0);
  text("#month-meta", `上限 ${formatTwd(cap)}，已用 ${formatTwd(spent)}`);

  const target = state.rules.monthlySavingsTarget;
  const actual = state.currentMonth.savingsActual;
  const saveFill = must<HTMLElement>("#save-bar").querySelector("span");
  const savePct = target > 0 ? Math.min(100, (actual / target) * 100) : 0;
  if (saveFill instanceof HTMLElement) saveFill.style.width = `${savePct}%`;
  text("#save-meta", target > 0 ? `目標 ${formatTwd(target)}，已存 ${formatTwd(actual)}` : "尚未設定儲蓄目標");
  must<HTMLButtonElement>("#mark-saved").textContent = state.currentMonth.savingsCompleted ? "取消已存標記" : "標記已存";

  const unpaid = state.cashGapItems.filter((item) => !item.paid).reduce((sum, item) => sum + item.amount, 0);
  text("#gap-total", formatTwd(roundMoney(unpaid)));
  const debt = state.creditCards.reduce((sum, card) => sum + card.currentBalance, 0);
  text("#card-total", formatTwd(roundMoney(debt)));
  text("#plan-heading", `${state.rules.planName} 還款進度`);
}

function draftInput(): {
  amount: number;
  title: string;
  category: ExpenseCategory;
  paymentMethod: PaymentMethod;
  note: string;
} {
  const categoryValue = must<HTMLSelectElement>("#category").value;
  const methodValue = must<HTMLSelectElement>("#method").value;
  const category = (categoryValue in CATEGORY_LABEL ? categoryValue : "living") as ExpenseCategory;
  const paymentMethod = (methodValue in METHOD_LABEL ? methodValue : "cash_transfer") as PaymentMethod;
  return {
    amount: parseAmount(must<HTMLInputElement>("#amount").value) ?? 0,
    title: must<HTMLInputElement>("#title").value,
    category,
    paymentMethod,
    note: must<HTMLInputElement>("#note").value,
  };
}

function updateSimulator(): void {
  if (!state) return;
  const draft = draftInput();
  const result = evaluateGuard({
    amount: draft.amount,
    category: draft.category,
    paymentMethod: draft.paymentMethod,
    livingSpent: state.currentMonth.livingSpent,
    monthlyLivingCap: state.rules.monthlyLivingCap,
    guardThreshold: state.rules.guardThreshold,
  });
  text("#sim-remaining", result.remaining < 0 ? `超出 ${formatTwd(Math.abs(result.remaining))}` : formatTwd(result.remaining));
  const bar = must<HTMLElement>("#sim-bar");
  bar.dataset.light = result.light;
  const fill = bar.querySelector("span");
  const used = state.currentMonth.livingSpent + draft.amount;
  const cap = state.rules.monthlyLivingCap;
  const pct = cap > 0 ? Math.min(100, Math.max(0, (used / cap) * 100)) : used > 0 ? 100 : 0;
  if (fill instanceof HTMLElement) fill.style.width = `${pct}%`;
  text("#sim-meta", `上限 ${formatTwd(cap)}，已用 ${formatTwd(state.currentMonth.livingSpent)}，這筆 ${formatTwd(draft.amount)}`);
  const badge = must<HTMLElement>("#sim-light");
  badge.className = `m-badge ${result.light} mt-4`;
  badge.textContent = LIGHT_TEXT[result.light];
  const reasons = must<HTMLElement>("#sim-reasons");
  reasons.replaceChildren();
  for (const reason of result.light === "green" ? [] : result.reasons) {
    const item = document.createElement("li");
    item.textContent = reason;
    reasons.append(item);
  }
  const hint = must<HTMLElement>("#sim-hint");
  const showHint = state.rules.monthlyLivingCap === 0 && draft.amount > 0;
  hint.hidden = !showHint;
  hint.textContent = showHint ? "尚未設定本月生活費上限。可先到總覽與缺口填寫。" : "";
}

function field(options: {
  list: string;
  id?: string;
  index?: number;
  field: string;
  label: string;
  value: string;
  type?: string;
  inputmode?: string;
}): string {
  const id = options.id ? ` data-id="${escapeHtml(options.id)}"` : "";
  const index = options.index != null ? ` data-index="${options.index}"` : "";
  const mode = options.inputmode ? ` inputmode="${options.inputmode}"` : "";
  return `<label class="m-stack"><span class="m-label">${escapeHtml(options.label)}</span><input class="m-field" type="${options.type ?? "text"}"${mode} data-list="${options.list}" data-field="${options.field}"${id}${index} value="${escapeHtml(options.value)}" /></label>`;
}

function check(options: {
  list: string;
  id: string;
  index?: number;
  field: string;
  label: string;
  checked: boolean;
}): string {
  const index = options.index != null ? ` data-index="${options.index}"` : "";
  return `<label class="m-check"><input type="checkbox" data-list="${options.list}" data-field="${options.field}" data-id="${escapeHtml(options.id)}"${index} ${options.checked ? "checked" : ""} />${escapeHtml(options.label)}</label>`;
}

function paint(listId: string, emptyId: string, html: string, count: number): void {
  must<HTMLElement>(listId).innerHTML = html;
  must<HTMLElement>(emptyId).hidden = count > 0;
}

function renderLists(): void {
  renderGaps();
  renderCards();
  renderLoans();
  renderFixed();
  renderHistory();
  renderReimburse();
  renderSubs();
  renderRecords();
}

function renderGaps(): void {
  if (!state) return;
  paint(
    "#gap-list",
    "#gap-empty",
    state.cashGapItems
      .map((item) => {
        return `<article class="m-card${item.paid ? " is-done" : ""}">${field({ list: "gap", id: item.id, field: "label", label: "名稱", value: item.label })}${field({ list: "gap", id: item.id, field: "amount", label: "金額", value: amountInputValue(item.amount), inputmode: "decimal" })}${field({ list: "gap", id: item.id, field: "dueDate", label: "到期日", value: item.dueDate ?? "", type: "date" })}${field({ list: "gap", id: item.id, field: "category", label: "分類", value: item.category ?? "" })}${field({ list: "gap", id: item.id, field: "note", label: "備註", value: item.note ?? "" })}${check({ list: "gap", id: item.id, field: "paid", label: "已付", checked: item.paid })}<button type="button" class="m-btn m-btn-danger" data-action="delete-gap" data-id="${escapeHtml(item.id)}">刪除</button></article>`;
      })
      .join(""),
    state.cashGapItems.length,
  );
}

function renderCards(): void {
  if (!state) return;
  paint(
    "#card-list",
    "#card-empty",
    state.creditCards.map((card) => cardHtml(card)).join(""),
    state.creditCards.length,
  );
}

function cardHtml(card: CreditCard): string {
  const steps =
    card.payoffSchedule
      .map((step, index) => {
        return `<div class="m-line">${field({ list: "schedule", id: card.id, index, field: "month", label: "月份", value: step.month, type: "month" })}${field({ list: "schedule", id: card.id, index, field: "plannedAmount", label: "計畫金額", value: amountInputValue(step.plannedAmount), inputmode: "decimal" })}${check({ list: "schedule", id: card.id, index, field: "paid", label: "已還", checked: step.paid })}${field({ list: "schedule", id: card.id, index, field: "note", label: "備註", value: step.note ?? "" })}<button type="button" class="m-btn m-btn-danger" data-action="delete-schedule" data-id="${escapeHtml(card.id)}" data-index="${index}">刪除此期</button></div>`;
      })
      .join("") || `<p class="m-muted">尚未安排期數。</p>`;
  return `<article class="m-card">${field({ list: "card", id: card.id, field: "bank", label: "銀行", value: card.bank })}${field({ list: "card", id: card.id, field: "currentBalance", label: "目前餘額", value: amountInputValue(card.currentBalance), inputmode: "decimal" })}${field({ list: "card", id: card.id, field: "minDue", label: "最低應繳", value: card.minDue != null ? amountInputValue(card.minDue) : "", inputmode: "decimal" })}${field({ list: "card", id: card.id, field: "statementNote", label: "帳單備註", value: card.statementNote ?? "" })}<div class="m-stack">${steps}</div><div class="m-actions"><button type="button" class="m-btn m-btn-ghost" data-action="add-schedule" data-id="${escapeHtml(card.id)}">新增一期</button><button type="button" class="m-btn m-btn-danger" data-action="delete-card" data-id="${escapeHtml(card.id)}">刪除這張卡</button></div></article>`;
}

function renderLoans(): void {
  if (!state) return;
  paint(
    "#loan-list",
    "#loan-empty",
    state.loans
      .map((loan) => loanHtml(loan))
      .join(""),
    state.loans.length,
  );
}

function loanHtml(loan: Loan): string {
  return `<article class="m-card">${field({ list: "loan", id: loan.id, field: "bank", label: "銀行", value: loan.bank })}${field({ list: "loan", id: loan.id, field: "name", label: "名稱", value: loan.name })}${field({ list: "loan", id: loan.id, field: "remainingBalance", label: "剩餘餘額", value: amountInputValue(loan.remainingBalance), inputmode: "decimal" })}${field({ list: "loan", id: loan.id, field: "monthlyPayment", label: "每月扣款", value: amountInputValue(loan.monthlyPayment), inputmode: "decimal" })}${field({ list: "loan", id: loan.id, field: "autoDebitDay", label: "扣款日", value: String(loan.autoDebitDay), inputmode: "numeric" })}${field({ list: "loan", id: loan.id, field: "note", label: "備註", value: loan.note ?? "" })}<button type="button" class="m-btn m-btn-danger" data-action="delete-loan" data-id="${escapeHtml(loan.id)}">刪除</button></article>`;
}

function renderFixed(): void {
  if (!state) return;
  paint(
    "#fixed-list",
    "#fixed-empty",
    state.fixedExpenses.map((item) => fixedHtml(item)).join(""),
    state.fixedExpenses.length,
  );
}

function fixedHtml(item: FixedExpense): string {
  return `<article class="m-card${item.active ? "" : " is-done"}">${field({ list: "fixed", id: item.id, field: "label", label: "名稱", value: item.label })}${field({ list: "fixed", id: item.id, field: "amount", label: "金額", value: amountInputValue(item.amount), inputmode: "decimal" })}${field({ list: "fixed", id: item.id, field: "dayOfMonth", label: "每月幾號", value: item.dayOfMonth != null ? String(item.dayOfMonth) : "", inputmode: "numeric" })}${field({ list: "fixed", id: item.id, field: "note", label: "備註", value: item.note ?? "" })}${check({ list: "fixed", id: item.id, field: "active", label: "啟用中", checked: item.active })}<button type="button" class="m-btn m-btn-danger" data-action="delete-fixed" data-id="${escapeHtml(item.id)}">刪除</button></article>`;
}

function renderHistory(): void {
  if (!state) return;
  paint(
    "#history-list",
    "#history-empty",
    state.savingsHistory.map((item, index) => historyHtml(item, index)).join(""),
    state.savingsHistory.length,
  );
}

function historyHtml(item: SavingsRecord, index: number): string {
  return `<article class="m-card${item.completed ? " is-done" : ""}">${field({ list: "history", index, field: "month", label: "月份", value: item.month, type: "month" })}${field({ list: "history", index, field: "target", label: "目標", value: amountInputValue(item.target), inputmode: "decimal" })}${field({ list: "history", index, field: "actual", label: "實際存入", value: amountInputValue(item.actual), inputmode: "decimal" })}${field({ list: "history", index, field: "note", label: "備註", value: item.note ?? "" })}${check({ list: "history", id: String(index), index, field: "completed", label: "已存滿", checked: item.completed })}<button type="button" class="m-btn m-btn-danger" data-action="delete-history" data-index="${index}">刪除</button></article>`;
}

function renderReimburse(): void {
  if (!state) return;
  paint(
    "#reimburse-list",
    "#reimburse-empty",
    state.reimbursements.map((item) => reimburseHtml(item)).join(""),
    state.reimbursements.length,
  );
}

function reimburseHtml(item: Reimbursement): string {
  const done = item.status === "received_to_debt";
  return `<article class="m-card${done ? " is-done" : ""}">${field({ list: "reimburse", id: item.id, field: "label", label: "名稱", value: item.label })}${field({ list: "reimburse", id: item.id, field: "amount", label: "金額", value: amountInputValue(item.amount), inputmode: "decimal" })}${field({ list: "reimburse", id: item.id, field: "expectedDate", label: "預計歸墊日", value: item.expectedDate ?? "", type: "date" })}${field({ list: "reimburse", id: item.id, field: "note", label: "備註", value: item.note ?? "" })}<div class="m-actions"><button type="button" class="m-btn ${done ? "m-btn-ghost" : "m-btn-primary"}" data-action="toggle-reimburse" data-id="${escapeHtml(item.id)}">${done ? "改回未歸墊" : "標記已歸墊還卡債"}</button><button type="button" class="m-btn m-btn-danger" data-action="delete-reimburse" data-id="${escapeHtml(item.id)}">刪除</button></div></article>`;
}

function renderSubs(): void {
  if (!state) return;
  paint(
    "#sub-list",
    "#sub-empty",
    state.companySubscriptions.map((item) => subHtml(item)).join(""),
    state.companySubscriptions.length,
  );
}

function subHtml(item: CompanySubscription): string {
  return `<article class="m-card${item.migratedToCompanyCard ? " is-done" : ""}">${field({ list: "sub", id: item.id, field: "service", label: "服務", value: item.service })}${field({ list: "sub", id: item.id, field: "monthlyAmount", label: "每月金額", value: amountInputValue(item.monthlyAmount), inputmode: "decimal" })}${field({ list: "sub", id: item.id, field: "currency", label: "幣別", value: item.currency })}${field({ list: "sub", id: item.id, field: "targetDate", label: "目標完成日", value: item.targetDate ?? "", type: "date" })}${field({ list: "sub", id: item.id, field: "note", label: "備註", value: item.note ?? "" })}${check({ list: "sub", id: item.id, field: "migratedToCompanyCard", label: "已改綁公司卡", checked: item.migratedToCompanyCard })}<button type="button" class="m-btn m-btn-danger" data-action="delete-sub" data-id="${escapeHtml(item.id)}">刪除</button></article>`;
}

function renderRecords(): void {
  if (!state) return;
  const planned = state.expenses.filter((item) => item.status === "planned" || item.status === "approved");
  const recorded = state.expenses.filter((item) => item.status === "recorded");
  const rejected = state.expenses.filter((item) => item.status === "rejected");
  paint("#planned-list", "#planned-empty", planned.map((item) => expenseHtml(item, "planned")).join(""), planned.length);
  paint("#recorded-list", "#recorded-empty", recorded.map((item) => expenseHtml(item, "recorded")).join(""), recorded.length);
  paint("#rejected-list", "#rejected-empty", rejected.map((item) => expenseHtml(item, "rejected")).join(""), rejected.length);
}

function expenseHtml(expense: Expense, mode: "planned" | "recorded" | "rejected"): string {
  const verdict = (value: "green" | "yellow" | "red", label: string) =>
    `<button type="button" class="m-btn ${expense.dorisVerdict === value ? "m-btn-primary" : "m-btn-ghost"}" data-action="verdict" data-id="${escapeHtml(expense.id)}" data-verdict="${value}">${label}</button>`;
  const actions: string[] = [
    verdict("green", "綠燈"),
    verdict("yellow", "黃燈"),
    verdict("red", "紅燈"),
  ];
  if (mode === "planned") {
    actions.push(`<button type="button" class="m-btn m-btn-primary" data-action="record-expense" data-id="${escapeHtml(expense.id)}">轉為已入帳</button>`);
    actions.push(`<button type="button" class="m-btn m-btn-ghost" data-action="reject-expense" data-id="${escapeHtml(expense.id)}">放棄不買</button>`);
  }
  if (mode === "rejected") {
    actions.push(`<button type="button" class="m-btn m-btn-ghost" data-action="reopen-expense" data-id="${escapeHtml(expense.id)}">改回待把關</button>`);
  }
  actions.push(`<button type="button" class="m-btn m-btn-danger" data-action="delete-expense" data-id="${escapeHtml(expense.id)}">刪除</button>`);
  return `<article class="m-card"><p class="font-medium">${escapeHtml(expense.title)}</p><p class="m-muted">${escapeHtml(formatTwd(expense.amount))}，${escapeHtml(CATEGORY_LABEL[expense.category])}，${escapeHtml(METHOD_LABEL[expense.paymentMethod])}，${escapeHtml(formatTaipeiStamp(expense.createdAt))}</p>${expense.note ? `<p class="m-muted">備註：${escapeHtml(expense.note)}</p>` : ""}<label class="m-stack"><span class="m-label">Doris 把關備註</span><textarea class="m-field" maxlength="500" data-list="expense" data-id="${escapeHtml(expense.id)}" data-field="dorisNote">${escapeHtml(expense.dorisNote ?? "")}</textarea></label><div class="m-actions">${actions.join("")}</div></article>`;
}

function applyField(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): boolean {
  if (!state) return false;
  const list = el.dataset.list;
  const key = el.dataset.field;
  if (!list || !key) return false;
  const id = el.dataset.id;
  const index = el.dataset.index != null ? Number(el.dataset.index) : undefined;
  const raw = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : el.value;

  if (list === "rules") return applyRules(key, String(raw));
  if (list === "current") return applyCurrent(key, String(raw));
  if (list === "gap") return applyGap(id, key, raw);
  if (list === "card") return applyCard(id, key, raw);
  if (list === "schedule") return applySchedule(id, index, key, raw);
  if (list === "loan") return applyLoan(id, key, raw);
  if (list === "fixed") return applyFixed(id, key, raw);
  if (list === "history") return applyHistory(index, key, raw);
  if (list === "reimburse") return applyReimburse(id, key, raw);
  if (list === "sub") return applySub(id, key, raw);
  if (list === "expense") return applyExpenseNote(id, key, String(raw));
  return false;
}

function applyRules(key: string, raw: string): boolean {
  if (!state) return false;
  if (key === "planName") {
    const name = raw.trim();
    if (!name || name.length > 40) return false;
    state.rules.planName = name;
    return true;
  }
  const amount = parseAmount(raw);
  if (amount == null) return false;
  if (key === "monthlyLivingCap") state.rules.monthlyLivingCap = amount;
  else if (key === "monthlySavingsTarget") state.rules.monthlySavingsTarget = amount;
  else if (key === "guardThreshold") state.rules.guardThreshold = amount;
  else return false;
  return true;
}

function applyCurrent(key: string, raw: string): boolean {
  if (!state) return false;
  if (key === "month") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return false;
    state.currentMonth.month = raw;
    return true;
  }
  const amount = parseAmount(raw);
  if (amount == null) return false;
  if (key === "livingSpent") state.currentMonth.livingSpent = amount;
  else if (key === "savingsActual") state.currentMonth.savingsActual = amount;
  else return false;
  return true;
}

function optionalText(raw: string, max: number): string | null | undefined {
  const value = raw.trim();
  if (!value) return undefined;
  if (value.length > max) return null;
  return value;
}

function applyGap(id: string | undefined, key: string, raw: string | boolean): boolean {
  const item = state?.cashGapItems.find((row) => row.id === id);
  if (!item) return false;
  if (key === "paid" && typeof raw === "boolean") {
    item.paid = raw;
    return true;
  }
  if (typeof raw !== "string") return false;
  if (key === "label") {
    const label = raw.trim();
    if (!label || label.length > 80) return false;
    item.label = label;
    return true;
  }
  if (key === "amount") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    item.amount = amount;
    return true;
  }
  if (key === "dueDate") {
    if (!raw) {
      delete item.dueDate;
      return true;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    item.dueDate = raw;
    return true;
  }
  if (key === "category" || key === "note") {
    const textValue = optionalText(raw, key === "category" ? 40 : 500);
    if (textValue === null) return false;
    if (textValue) item[key] = textValue;
    else delete item[key];
    return true;
  }
  return false;
}

function applyCard(id: string | undefined, key: string, raw: string | boolean): boolean {
  const card = state?.creditCards.find((row) => row.id === id);
  if (!card || typeof raw !== "string") return false;
  if (key === "bank") {
    const bank = raw.trim();
    if (!bank || bank.length > 40) return false;
    card.bank = bank;
    return true;
  }
  if (key === "currentBalance") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    card.currentBalance = amount;
    return true;
  }
  if (key === "minDue") {
    if (!raw.trim()) {
      delete card.minDue;
      return true;
    }
    const amount = parseAmount(raw);
    if (amount == null) return false;
    card.minDue = amount;
    return true;
  }
  if (key === "statementNote") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) card.statementNote = note;
    else delete card.statementNote;
    return true;
  }
  return false;
}

function applySchedule(id: string | undefined, index: number | undefined, key: string, raw: string | boolean): boolean {
  const card = state?.creditCards.find((row) => row.id === id);
  const step = index != null ? card?.payoffSchedule[index] : undefined;
  if (!step) return false;
  if (key === "paid" && typeof raw === "boolean") {
    step.paid = raw;
    return true;
  }
  if (typeof raw !== "string") return false;
  if (key === "month") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return false;
    step.month = raw;
    return true;
  }
  if (key === "plannedAmount") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    step.plannedAmount = amount;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 200);
    if (note === null) return false;
    if (note) step.note = note;
    else delete step.note;
    return true;
  }
  return false;
}

function applyLoan(id: string | undefined, key: string, raw: string | boolean): boolean {
  const loan = state?.loans.find((row) => row.id === id);
  if (!loan || typeof raw !== "string") return false;
  if (key === "bank" || key === "name") {
    const value = raw.trim();
    const max = key === "bank" ? 40 : 80;
    if (!value || value.length > max) return false;
    loan[key] = value;
    return true;
  }
  if (key === "remainingBalance" || key === "monthlyPayment") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    loan[key] = amount;
    return true;
  }
  if (key === "autoDebitDay") {
    const day = Number(raw);
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    loan.autoDebitDay = day;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) loan.note = note;
    else delete loan.note;
    return true;
  }
  return false;
}

function applyFixed(id: string | undefined, key: string, raw: string | boolean): boolean {
  const item = state?.fixedExpenses.find((row) => row.id === id);
  if (!item) return false;
  if (key === "active" && typeof raw === "boolean") {
    item.active = raw;
    return true;
  }
  if (typeof raw !== "string") return false;
  if (key === "label") {
    const label = raw.trim();
    if (!label || label.length > 80) return false;
    item.label = label;
    return true;
  }
  if (key === "amount") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    item.amount = amount;
    return true;
  }
  if (key === "dayOfMonth") {
    if (!raw.trim()) {
      delete item.dayOfMonth;
      return true;
    }
    const day = Number(raw);
    if (!Number.isInteger(day) || day < 1 || day > 31) return false;
    item.dayOfMonth = day;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) item.note = note;
    else delete item.note;
    return true;
  }
  return false;
}

function applyHistory(index: number | undefined, key: string, raw: string | boolean): boolean {
  const item = index != null ? state?.savingsHistory[index] : undefined;
  if (!item) return false;
  if (key === "completed" && typeof raw === "boolean") {
    item.completed = raw;
    return true;
  }
  if (typeof raw !== "string") return false;
  if (key === "month") {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return false;
    item.month = raw;
    return true;
  }
  if (key === "target" || key === "actual") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    item[key] = amount;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) item.note = note;
    else delete item.note;
    return true;
  }
  return false;
}

function applyReimburse(id: string | undefined, key: string, raw: string | boolean): boolean {
  const item = state?.reimbursements.find((row) => row.id === id);
  if (!item || typeof raw !== "string") return false;
  if (key === "label") {
    const label = raw.trim();
    if (!label || label.length > 80) return false;
    item.label = label;
    return true;
  }
  if (key === "amount") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    item.amount = amount;
    return true;
  }
  if (key === "expectedDate") {
    if (!raw) {
      delete item.expectedDate;
      return true;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    item.expectedDate = raw;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) item.note = note;
    else delete item.note;
    return true;
  }
  return false;
}

function applySub(id: string | undefined, key: string, raw: string | boolean): boolean {
  const item = state?.companySubscriptions.find((row) => row.id === id);
  if (!item) return false;
  if (key === "migratedToCompanyCard" && typeof raw === "boolean") {
    item.migratedToCompanyCard = raw;
    return true;
  }
  if (typeof raw !== "string") return false;
  if (key === "service" || key === "currency") {
    const value = raw.trim();
    const max = key === "currency" ? 12 : 80;
    if (!value || value.length > max) return false;
    item[key] = value;
    return true;
  }
  if (key === "monthlyAmount") {
    const amount = parseAmount(raw);
    if (amount == null) return false;
    item.monthlyAmount = amount;
    return true;
  }
  if (key === "targetDate") {
    if (!raw) {
      delete item.targetDate;
      return true;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
    item.targetDate = raw;
    return true;
  }
  if (key === "note") {
    const note = optionalText(raw, 500);
    if (note === null) return false;
    if (note) item.note = note;
    else delete item.note;
    return true;
  }
  return false;
}

function applyExpenseNote(id: string | undefined, key: string, raw: string): boolean {
  const expense = state?.expenses.find((row) => row.id === id);
  if (!expense || key !== "dorisNote") return false;
  const note = optionalText(raw, 500);
  if (note === null) return false;
  if (note) expense.dorisNote = note;
  else delete expense.dorisNote;
  return true;
}

function restoreField(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): void {
  if (!state || !el.dataset.field) return;
  const list = el.dataset.list;
  const key = el.dataset.field;
  if (list === "rules" && key === "monthlyLivingCap") el.value = amountInputValue(state.rules.monthlyLivingCap);
  else if (list === "rules" && key === "monthlySavingsTarget") el.value = amountInputValue(state.rules.monthlySavingsTarget);
  else if (list === "rules" && key === "guardThreshold") el.value = amountInputValue(state.rules.guardThreshold);
  else if (list === "rules" && key === "planName") el.value = state.rules.planName;
  else if (list === "current" && key === "month") el.value = state.currentMonth.month;
  else if (list === "current" && key === "livingSpent") el.value = amountInputValue(state.currentMonth.livingSpent);
  else if (list === "current" && key === "savingsActual") el.value = amountInputValue(state.currentMonth.savingsActual);
}

function formValue(form: HTMLFormElement, name: string): string {
  const field = form.elements.namedItem(name);
  return field instanceof HTMLInputElement ? field.value : "";
}

function bindAdds(): void {
  must<HTMLFormElement>("#gap-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const label = formValue(form, "label").trim();
    const amount = parseAmount(formValue(form, "amount"));
    if (!label || amount == null) {
      toast("請填寫名稱與金額。");
      return;
    }
    const due = formValue(form, "due");
    const category = formValue(form, "category").trim();
    const note = formValue(form, "note").trim();
    state.cashGapItems.push({
      id: uid(),
      label,
      amount,
      paid: false,
      ...(due ? { dueDate: due } : {}),
      ...(category ? { category } : {}),
      ...(note ? { note } : {}),
    });
    form.reset();
    renderGaps();
    updateDerived();
    saveNow();
  });

  must<HTMLFormElement>("#card-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const bank = formValue(form, "bank").trim();
    const balance = parseAmount(formValue(form, "balance"));
    if (!bank || balance == null) {
      toast("請填寫銀行與餘額。");
      return;
    }
    state.creditCards.push({ id: uid(), bank, currentBalance: balance, payoffSchedule: [] });
    form.reset();
    renderCards();
    updateDerived();
    saveNow();
  });

  must<HTMLFormElement>("#loan-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const bank = formValue(form, "bank").trim();
    const name = formValue(form, "name").trim();
    const remaining = parseAmount(formValue(form, "remaining"));
    const monthly = parseAmount(formValue(form, "monthly"));
    const day = Number(formValue(form, "day"));
    if (!bank || !name || remaining == null || monthly == null || !Number.isInteger(day) || day < 1 || day > 31) {
      toast("請填寫完整的貸款資料。");
      return;
    }
    const note = formValue(form, "note").trim();
    state.loans.push({
      id: uid(),
      bank,
      name,
      remainingBalance: remaining,
      monthlyPayment: monthly,
      autoDebitDay: day,
      ...(note ? { note } : {}),
    });
    form.reset();
    renderLoans();
    saveNow();
  });

  must<HTMLFormElement>("#fixed-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const label = formValue(form, "label").trim();
    const amount = parseAmount(formValue(form, "amount"));
    if (!label || amount == null) {
      toast("請填寫名稱與金額。");
      return;
    }
    const dayRaw = formValue(form, "day").trim();
    const day = dayRaw ? Number(dayRaw) : undefined;
    if (day != null && (!Number.isInteger(day) || day < 1 || day > 31)) {
      toast("每月幾號請填 1 到 31。");
      return;
    }
    const note = formValue(form, "note").trim();
    state.fixedExpenses.push({
      id: uid(),
      label,
      amount,
      active: true,
      ...(day != null ? { dayOfMonth: day } : {}),
      ...(note ? { note } : {}),
    });
    form.reset();
    renderFixed();
    saveNow();
  });

  must<HTMLFormElement>("#history-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const month = formValue(form, "month");
    const target = parseAmount(formValue(form, "target"));
    const actual = parseAmount(formValue(form, "actual"));
    if (!/^\d{4}-\d{2}$/.test(month) || target == null || actual == null) {
      toast("請填寫月份、目標與實際存入。");
      return;
    }
    const note = formValue(form, "note").trim();
    state.savingsHistory.unshift({
      month,
      target,
      actual,
      completed: target > 0 && actual >= target,
      ...(note ? { note } : {}),
    });
    form.reset();
    renderHistory();
    saveNow();
  });

  must<HTMLFormElement>("#reimburse-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const label = formValue(form, "label").trim();
    const amount = parseAmount(formValue(form, "amount"));
    if (!label || amount == null) {
      toast("請填寫名稱與金額。");
      return;
    }
    const expected = formValue(form, "expected");
    const note = formValue(form, "note").trim();
    state.reimbursements.push({
      id: uid(),
      label,
      amount,
      status: "pending",
      ...(expected ? { expectedDate: expected } : {}),
      ...(note ? { note } : {}),
    });
    form.reset();
    renderReimburse();
    saveNow();
  });

  must<HTMLFormElement>("#sub-add").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!state) return;
    const form = event.currentTarget;
    if (!(form instanceof HTMLFormElement)) return;
    const service = formValue(form, "service").trim();
    const amount = parseAmount(formValue(form, "amount"));
    const currency = formValue(form, "currency").trim();
    if (!service || amount == null || !currency) {
      toast("請填寫服務、金額與幣別。");
      return;
    }
    const target = formValue(form, "target");
    const note = formValue(form, "note").trim();
    state.companySubscriptions.push({
      id: uid(),
      service,
      monthlyAmount: amount,
      currency,
      migratedToCompanyCard: false,
      ...(target ? { targetDate: target } : {}),
      ...(note ? { note } : {}),
    });
    form.reset();
    const currencyInput = form.elements.namedItem("currency");
    if (currencyInput instanceof HTMLInputElement) currencyInput.value = "TWD";
    renderSubs();
    saveNow();
  });
}

function showTab(name: string): void {
  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((button) => {
    button.setAttribute("aria-selected", button.dataset.tab === name ? "true" : "false");
  });
  root.querySelectorAll<HTMLElement>("[data-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.panel !== name;
  });
}

async function postExpense(status: "planned" | "recorded"): Promise<boolean> {
  if (!state) return false;
  const draft = draftInput();
  const strictAmount = parseAmount(must<HTMLInputElement>("#amount").value);
  if (!draft.title.trim() || strictAmount == null || strictAmount <= 0) {
    toast("請填寫項目與金額。");
    return false;
  }
  const response = await fetch("/api/money/expense", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: draft.title.trim(),
      amount: strictAmount,
      category: draft.category,
      paymentMethod: draft.paymentMethod,
      note: draft.note.trim(),
      status,
    }),
  });
  if (response.status === 401) {
    location.reload();
    return false;
  }
  const data = (await response.json().catch(() => null)) as MoneyState | { error?: string } | null;
  if (!response.ok || !data || !("expenses" in data)) {
    toast("暫存失敗。");
    return false;
  }
  state = data;
  syncBoundInputs();
  renderRecords();
  updateDerived();
  updateSimulator();
  text("#updated", `更新於 ${formatTaipeiStamp(state.updatedAt)}（台北）`);
  return true;
}

async function patchExpense(body: Record<string, unknown>): Promise<void> {
  const response = await fetch("/api/money/expense", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.status === 401) {
    location.reload();
    return;
  }
  const data = (await response.json().catch(() => null)) as MoneyState | { error?: string } | null;
  if (!response.ok || !data || !("expenses" in data)) {
    toast("更新失敗。");
    return;
  }
  state = data;
  syncBoundInputs();
  renderRecords();
  updateDerived();
  updateSimulator();
  text("#updated", `更新於 ${formatTaipeiStamp(state.updatedAt)}（台北）`);
}

function bind(): void {
  // The dashboard is the default view. The forms stay available behind one button.
  const toggle = must<HTMLButtonElement>("#toggle-edit");
  toggle.addEventListener("click", () => {
    const edit = must<HTMLElement>("#edit-area");
    const dash = must<HTMLElement>("#dash");
    const editing = edit.hidden;
    edit.hidden = !editing;
    dash.hidden = editing;
    toggle.textContent = editing ? "回儀表板" : "編輯資料";
    toggle.classList.toggle("m-btn-primary", !editing);
    toggle.classList.toggle("m-btn-ghost", editing);
    window.scrollTo(0, 0);
  });
  must<HTMLFormElement>("#guard-form").addEventListener("submit", (event) => event.preventDefault());
  root.addEventListener("input", (event) => {
    const el = event.target;
    if (el instanceof HTMLElement && el.closest("#guard-form")) {
      updateSimulator();
      return;
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (el.type === "checkbox" || el.type === "date" || el.type === "month") return;
    if (!applyField(el)) return;
    updateDerived();
    updateSimulator();
    scheduleSave();
  });
  root.addEventListener("change", (event) => {
    const el = event.target;
    if (el instanceof HTMLElement && el.closest("#guard-form")) {
      updateSimulator();
      return;
    }
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
    if (!el.dataset.list) return;
    if (!applyField(el)) return;
    if (el instanceof HTMLInputElement && el.type === "checkbox" && el.dataset.list !== "schedule") {
      el.closest(".m-card")?.classList.toggle("is-done", el.dataset.field === "active" ? !el.checked : el.checked);
    }
    updateDerived();
    updateSimulator();
    saveNow();
  });
  root.addEventListener("focusout", (event) => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (!el.dataset.list || el.type === "checkbox") return;
    if (!applyField(el)) restoreField(el);
  });
  root.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const button = target.closest("button");
    if (!(button instanceof HTMLButtonElement)) return;
    const action = button.dataset.action;
    if (!action || !state) return;
    void handleAction(action, button);
  });

  root.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.tab) showTab(button.dataset.tab);
    });
  });

  must<HTMLButtonElement>("#ask").addEventListener("click", () => {
    if (expenseBusy) return;
    const draft = draftInput();
    const result = state
      ? evaluateGuard({
          amount: draft.amount,
          category: draft.category,
          paymentMethod: draft.paymentMethod,
          livingSpent: state.currentMonth.livingSpent,
          monthlyLivingCap: state.rules.monthlyLivingCap,
          guardThreshold: state.rules.guardThreshold,
        })
      : null;
    if (!result) return;
    const prompt = buildAskPrompt({
      title: draft.title,
      amountLabel: formatTwd(draft.amount),
      categoryLabel: CATEGORY_LABEL[draft.category],
      methodLabel: METHOD_LABEL[draft.paymentMethod],
      remainingLabel: result.remaining < 0 ? `超出 ${formatTwd(Math.abs(result.remaining))}` : formatTwd(result.remaining),
      capLabel: formatTwd(state!.rules.monthlyLivingCap),
      spentLabel: formatTwd(state!.currentMonth.livingSpent),
      note: draft.note,
    });
    expenseBusy = true;
    void enqueue(async () => {
      await putState();
      let copied = false;
      try {
        await navigator.clipboard.writeText(prompt);
        copied = true;
      } catch {
        copied = false;
      }
      const saved = await postExpense("planned");
      if (!saved) {
        toast(copied ? "已複製，但暫存失敗。" : "暫存失敗。");
        return;
      }
      clearDraft();
      toast(copied ? "已複製，並暫存為待把關。" : "已暫存為待把關。瀏覽器未允許複製。");
    }).finally(() => {
      expenseBusy = false;
    });
  });

  must<HTMLButtonElement>("#record").addEventListener("click", () => {
    if (expenseBusy) return;
    expenseBusy = true;
    void enqueue(async () => {
      await putState();
      const saved = await postExpense("recorded");
      if (!saved) return;
      clearDraft();
      toast("已入帳。");
    }).finally(() => {
      expenseBusy = false;
    });
  });

  must<HTMLButtonElement>("#mark-saved").addEventListener("click", () => {
    if (!state) return;
    const done = !state.currentMonth.savingsCompleted;
    state.currentMonth.savingsCompleted = done;
    if (done && state.currentMonth.savingsActual <= 0 && state.rules.monthlySavingsTarget > 0) {
      state.currentMonth.savingsActual = state.rules.monthlySavingsTarget;
    }
    const month = state.currentMonth.month;
    const existing = state.savingsHistory.find((item) => item.month === month);
    if (existing) {
      existing.target = state.rules.monthlySavingsTarget;
      existing.actual = state.currentMonth.savingsActual;
      existing.completed = done;
    } else {
      state.savingsHistory.unshift({
        month,
        target: state.rules.monthlySavingsTarget,
        actual: state.currentMonth.savingsActual,
        completed: done,
      });
    }
    syncBoundInputs();
    renderHistory();
    updateDerived();
    saveNow();
  });

  must<HTMLButtonElement>("#export").addEventListener("click", () => {
    if (!state) return;
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    const stamp = state.currentMonth.month || "backup";
    link.href = URL.createObjectURL(blob);
    link.download = `money-backup-${stamp}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  });

  must<HTMLButtonElement>("#import").addEventListener("click", () => {
    must<HTMLInputElement>("#import-file").click();
  });
  must<HTMLInputElement>("#import-file").addEventListener("change", () => {
    const input = must<HTMLInputElement>("#import-file");
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!window.confirm("匯入會取代目前的資料，上一份會另外留一份備份。確定要匯入？")) return;
    void file.text().then(async (raw) => {
      let payload: unknown;
      try {
        payload = JSON.parse(raw);
      } catch {
        toast("這份 JSON 無法讀取。");
        return;
      }
      await enqueue(async () => {
        const response = await fetch("/api/money/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = (await response.json().catch(() => null)) as MoneyState | { error?: string; field?: string } | null;
        if (!response.ok || !data || !("rules" in data)) {
          const field = data && "field" in data && data.field ? `（${data.field}）` : "";
          toast(`匯入失敗${field}。`);
          return;
        }
        state = data;
        syncBoundInputs();
        renderLists();
        updateDerived();
        updateSimulator();
        text("#updated", `更新於 ${formatTaipeiStamp(state.updatedAt)}（台北）`);
        toast("已匯入。");
      });
    });
  });

  must<HTMLButtonElement>("#logout").addEventListener("click", () => {
    void (async () => {
      try {
        await fetch("/api/money/logout", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        });
      } finally {
        location.reload();
      }
    })();
  });

  bindAdds();
}

function clearDraft(): void {
  must<HTMLInputElement>("#amount").value = "";
  must<HTMLInputElement>("#title").value = "";
  must<HTMLInputElement>("#note").value = "";
  updateSimulator();
}

async function handleAction(action: string, button: HTMLButtonElement): Promise<void> {
  if (!state) return;
  const id = button.dataset.id;
  const index = button.dataset.index != null ? Number(button.dataset.index) : undefined;

  if (action === "delete-gap" && id) {
    state.cashGapItems = state.cashGapItems.filter((item) => item.id !== id);
    renderGaps();
    updateDerived();
    saveNow();
    return;
  }
  if (action === "delete-card" && id) {
    state.creditCards = state.creditCards.filter((item) => item.id !== id);
    renderCards();
    updateDerived();
    saveNow();
    return;
  }
  if (action === "add-schedule" && id) {
    const card = state.creditCards.find((item) => item.id === id);
    if (!card) return;
    card.payoffSchedule.push({ month: state.currentMonth.month, plannedAmount: 0, paid: false });
    renderCards();
    saveNow();
    return;
  }
  if (action === "delete-schedule" && id && index != null) {
    const card = state.creditCards.find((item) => item.id === id);
    card?.payoffSchedule.splice(index, 1);
    renderCards();
    saveNow();
    return;
  }
  if (action === "delete-loan" && id) {
    state.loans = state.loans.filter((item) => item.id !== id);
    renderLoans();
    saveNow();
    return;
  }
  if (action === "delete-fixed" && id) {
    state.fixedExpenses = state.fixedExpenses.filter((item) => item.id !== id);
    renderFixed();
    saveNow();
    return;
  }
  if (action === "delete-history" && index != null) {
    state.savingsHistory.splice(index, 1);
    renderHistory();
    saveNow();
    return;
  }
  if (action === "toggle-reimburse" && id) {
    const item = state.reimbursements.find((row) => row.id === id);
    if (!item) return;
    item.status = item.status === "received_to_debt" ? "pending" : "received_to_debt";
    renderReimburse();
    saveNow();
    return;
  }
  if (action === "delete-reimburse" && id) {
    state.reimbursements = state.reimbursements.filter((item) => item.id !== id);
    renderReimburse();
    saveNow();
    return;
  }
  if (action === "delete-sub" && id) {
    state.companySubscriptions = state.companySubscriptions.filter((item) => item.id !== id);
    renderSubs();
    saveNow();
    return;
  }
  if (action === "delete-expense" && id) {
    if (!window.confirm("確定刪除這筆紀錄？")) return;
    await enqueue(async () => {
      await putState();
      await patchExpense({ id, action: "delete" });
    });
    return;
  }
  if ((action === "record-expense" || action === "reject-expense" || action === "reopen-expense" || action === "verdict") && id) {
    const body: Record<string, unknown> = { id };
    if (action === "record-expense") body.status = "recorded";
    if (action === "reject-expense") body.status = "rejected";
    if (action === "reopen-expense") body.status = "planned";
    if (action === "verdict") body.dorisVerdict = button.dataset.verdict;
    await enqueue(async () => {
      await putState();
      await patchExpense(body);
    });
  }
}
