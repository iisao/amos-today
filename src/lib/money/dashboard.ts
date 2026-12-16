/**
 * Read-only dashboard for /money: one chart of the next twelve months, then the details behind it.
 * All amounts and names come from MoneyState, never from this file.
 */
import { formatTaipeiStamp, taipeiParts } from "./format";
import { buildOutlook, itemAmount, type OutlookMonth } from "./outlook";
import type { CreditCard, Finding, MoneyState } from "./schema";

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const num = (value: number): string => Math.round(value).toLocaleString("en-US");
const wan = (value: number): string => {
  const n = Math.abs(value) / 10_000;
  return String(n >= 100 ? Math.round(n) : Number(n.toFixed(1)));
};
const monthNo = (month: string): number => Number(month.slice(5, 7));
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

export interface Line {
  label: string;
  amount: number;
}

/** Every line that makes up one month's total, largest first. Adds up to OutlookMonth.out. */
export function monthLines(state: MoneyState, row: OutlookMonth): Line[] {
  const outlook = state.outlook;
  if (!outlook) return [];
  const covered = new Set(outlook.livingIncludes ?? []);
  const items = outlook.items.map((item) => ({ label: item.label, amount: itemAmount(item, row.month) }));
  const itemDebt = sum(outlook.items.filter((item) => item.group === "debt").map((item) => itemAmount(item, row.month)));
  const loanPaid = row.debt - itemDebt;
  const loanPlanned = sum(state.loans.map((loan) => loan.monthlyPayment));
  // Once a loan is paid off mid-horizon the split per bank is no longer simple, so show one line.
  const loans =
    loanPaid === loanPlanned
      ? state.loans.map((loan) => ({ label: `${loan.bank} ${loan.name}`, amount: loan.monthlyPayment }))
      : [{ label: "信貸", amount: loanPaid }];
  const cards = state.creditCards.map((card) => ({
    label: `還${card.bank}卡債`,
    amount: sum(card.payoffSchedule.filter((step) => step.month === row.month && !step.paid).map((step) => step.plannedAmount)),
  }));
  return [
    { label: "生活費上限", amount: state.rules.monthlyLivingCap },
    ...state.fixedExpenses.filter((item) => item.active && !covered.has(item.id)).map((item) => ({ label: item.label, amount: item.amount })),
    ...items,
    ...loans,
    ...cards,
    { label: "存錢", amount: row.save },
  ]
    .filter((line) => line.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

interface Facts {
  month: number;
  cap: number;
  spent: number;
  left: number;
  daysLeft: number;
  day: number;
  days: number;
  unpaid: MoneyState["cashGapItems"];
  unpaidTotal: number;
  cardDebt: number;
  loanTotal: number;
  loanMonthly: number;
  rows: OutlookMonth[];
}

function facts(state: MoneyState): Facts {
  const month = state.currentMonth.month;
  const today = taipeiParts();
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), monthNo(month), 0)).getUTCDate();
  const day = `${today.year}-${today.month}` === month ? Number(today.day) : days;
  const unpaid = state.cashGapItems.filter((item) => !item.paid).sort((a, b) => b.amount - a.amount);
  const cardDebt = sum(state.creditCards.map((card) => card.currentBalance));
  const rows = state.outlook ? buildOutlook(state, state.outlook) : [];
  return {
    month: monthNo(month),
    cap: state.rules.monthlyLivingCap,
    spent: state.currentMonth.livingSpent,
    left: state.rules.monthlyLivingCap - state.currentMonth.livingSpent,
    daysLeft: days - day + 1,
    day,
    days,
    unpaid,
    unpaidTotal: sum(unpaid.map((item) => item.amount)),
    cardDebt,
    loanTotal: sum(state.loans.map((loan) => loan.remainingBalance)),
    loanMonthly: sum(state.loans.map((loan) => loan.monthlyPayment)),
    rows,
  };
}

/* ---------- shared pieces ---------- */

const line = (label: string, value: string, note = ""): string =>
  `<div class="l-line"><span>${esc(label)}${note ? `<em>${esc(note)}</em>` : ""}</span><b>${value}</b></div>`;

const worst = (rows: OutlookMonth[]): number => rows.reduce((at, row, i) => (row.gap < (rows[at]?.gap ?? 0) ? i : at), 0);

/** The same months measured against the current salary, or against the proposed one. */
function against(rows: OutlookMonth[], plan: boolean): OutlookMonth[] {
  if (!plan) return rows;
  return rows.map((row) => (row.plan === null ? row : { ...row, income: row.plan, gap: row.plan - row.out }));
}

/** One bar per month: what the salary covers, then what it does not. Upright on wide screens, sideways on phones. */
function yearChart(rows: OutlookMonth[], pick: number): string {
  const max = Math.max(...rows.map((row) => row.out), 1);
  return rows
    .map((row, i) => {
      const over = Math.max(0, row.out - row.income);
      const label = row.gap < 0 ? `缺${wan(row.gap)}` : `剩${wan(row.gap)}`;
      return `<button type="button" data-month="${i}" aria-pressed="${i === pick}" aria-label="${monthNo(row.month)} 月，要花 ${num(row.out)}，${row.gap < 0 ? `缺 ${num(-row.gap)}` : `剩 ${num(row.gap)}`}">
        <span class="l-col"><strong>${label}</strong>${over > 0 ? `<i class="l-over" style="--s:${(over / max) * 100}%"></i>` : ""}<i class="l-paid" style="--s:${((row.out - over) / max) * 100}%"></i></span>
        <span class="l-mon">${monthNo(row.month)}月</span></button>`;
    })
    .join("");
}

function monthPanel(state: MoneyState, row: OutlookMonth | undefined): string {
  if (!row) return "";
  return `<p class="l-panel-head"><b>${monthNo(row.month)} 月</b>要花 ${num(row.out)}，${row.gap < 0 ? `<mark>缺 ${num(-row.gap)}</mark>` : `剩 ${num(row.gap)}`}</p>
    ${monthLines(state, row).map((item) => line(item.label, num(item.amount))).join("")}`;
}

function yearTitle(rows: OutlookMonth[]): string {
  const gap = sum(rows.map((row) => row.gap));
  return `往後 ${rows.length} 個月，${gap < 0 ? `共缺 <mark>${wan(gap)} 萬</mark>` : `共剩 <mark class="l-ok">${wan(gap)} 萬</mark>`}`;
}

/* ---------- the parts below the chart ---------- */

function todayText(f: Facts): string {
  if (f.left < 0) return `${f.month} 月生活費已經超出 <mark>${num(-f.left)}</mark>`;
  return `今天起一天最多花 <mark class="l-ok">${num(Math.floor(f.left / f.daysLeft))}</mark>，才撐得到月底`;
}

const spendBar = (f: Facts): string => {
  const spent = f.cap > 0 ? Math.round((f.spent / f.cap) * 100) : 100;
  const passed = Math.round((f.day / f.days) * 100);
  return `<div class="l-spend"><div role="img" aria-label="生活費花了 ${spent}%，這個月過了 ${passed}%"><i style="width:${Math.min(100, spent)}%"></i><u style="left:${passed}%"></u></div>
    <p>上限 ${num(f.cap)}，已花 ${num(f.spent)}。紅線是今天：這個月過了 ${passed}%，錢花了 ${spent}%。</p></div>`;
};

const dueNote = (date?: string): string => (date ? `${Number(date.slice(5, 7))}/${Number(date.slice(8))} 前` : "");

function cardNote(card: CreditCard): string {
  const open = card.payoffSchedule.filter((step) => !step.paid);
  const rest = card.currentBalance - sum(open.map((step) => step.plannedAmount));
  if (rest > 0) return `還有 ${num(rest)} 沒排進還款計畫`;
  const last = open.map((step) => step.month).sort().at(-1);
  return last ? `照計畫 ${monthNo(last)} 月清完` : "";
}

const debtLines = (state: MoneyState): string =>
  [
    ...state.creditCards.map((card) => line(`${card.bank}信用卡`, num(card.currentBalance), cardNote(card))),
    ...state.loans.map((loan) => line(`${loan.bank} ${loan.name}`, num(loan.remainingBalance), `每月 ${loan.autoDebitDay} 號扣 ${num(loan.monthlyPayment)}`)),
  ].join("");

const advice = (rows: Finding[]): string => rows.map((row) => `<div class="l-say"><b>${esc(row.title)}</b><p>${esc(row.text)}</p></div>`).join("");
const bullets = (rows: string[]): string => `<ul class="l-list">${rows.map((row) => `<li>${esc(row)}</li>`).join("")}</ul>`;
const fold = (title: string, aside: string, body: string): string =>
  `<details class="l-fold"><summary><span>${title}</span><em>${aside}</em></summary><div>${body}</div></details>`;

function folds(state: MoneyState): string {
  const { outlook, insurance } = state;
  const paid = state.cashGapItems.filter((item) => item.paid);
  const pending = state.reimbursements.filter((item) => item.status === "pending" && item.amount > 0);
  const todo = state.companySubscriptions.filter((item) => !item.migratedToCompanyCard);
  const saved = state.savingsHistory.filter((row) => row.month >= state.currentMonth.month).slice(0, 8);
  return [
    insurance
      ? fold(
          "保單",
          `能作主 ${insurance.policies.length} 張，另外 ${insurance.others.count} 張待查`,
          `${insurance.policies.map((row) => line(row.name, `${wan(row.coverage)} 萬`, `月繳 ${num(row.monthlyPremium)}，保到 ${row.endDate.slice(0, 4)} 年 ${monthNo(row.endDate)} 月，受益人：${row.beneficiary}。${row.note ?? ""}`)).join("")}
          <p class="l-note">另外 ${insurance.others.count} 張：${esc(insurance.others.label)}</p>${insurance.debtNote ? `<p class="l-note">${esc(insurance.debtNote)}</p>` : ""}
          ${advice(insurance.findings)}<h3>還沒弄清楚的</h3>${bullets(insurance.questions)}<p class="l-note">${esc(insurance.source)}</p>`,
        )
      : "",
    fold(
      "存錢",
      `每月目標 ${num(state.rules.monthlySavingsTarget)}`,
      saved.map((row) => line(`${monthNo(row.month)} 月`, `${num(row.actual)} ／ ${num(row.target)}`, row.completed ? "已存" : "")).join("") || "<p>還沒有存錢紀錄。</p>",
    ),
    fold(
      "等著進來的錢",
      pending.length ? num(sum(pending.map((item) => item.amount))) : "目前沒有",
      pending.map((item) => line(item.label, num(item.amount), dueNote(item.expectedDate))).join("") || "<p>目前沒有等著進來的錢。</p>",
    ),
    fold(
      "訂閱改綁公司卡",
      `${state.companySubscriptions.length} 筆，還有 ${todo.length} 筆沒改`,
      todo.map((item) => line(item.service, item.monthlyAmount > 0 ? `${esc(item.currency)} ${num(item.monthlyAmount)}` : "", dueNote(item.targetDate))).join("") || "<p>全部改完了。</p>",
    ),
    paid.length ? fold("這個月已付的", `${paid.length} 筆，共 ${num(sum(paid.map((item) => item.amount)))}`, paid.map((item) => line(item.label, num(item.amount))).join("")) : "",
    outlook ? fold("預測怎麼算的", `底稿 ${esc(outlook.asOf)}`, bullets(outlook.notes)) : "",
  ].join("");
}

/* ---------- page ---------- */

export function renderDashboard(el: HTMLElement, state: MoneyState): void {
  const f = facts(state);
  const outlook = state.outlook;
  const plan = outlook?.incomePlan;
  const hasPlan = Boolean(plan && f.rows.some((row) => row.plan !== null));

  el.innerHTML = `<div class="l-root">
    <p class="l-today">${todayText(f)}</p>
    ${
      f.rows.length && outlook
        ? `<p class="l-huge" data-title aria-live="polite"></p>
    ${
      hasPlan && plan
        ? `<div class="l-switch" role="group" aria-label="用哪一種薪資來算"><button type="button" data-plan="0">${esc(outlook.incomeLabel)} ${num(outlook.monthlyIncome)}</button><button type="button" data-plan="1">${esc(plan.label)}${plan.confirmed ? "" : "（還沒定案）"}</button></div><p class="l-note" data-plan-note>${esc(plan.note ?? "")}</p>`
        : ""
    }
    <div class="l-stage"><div>
      <div class="l-key"><span><i class="l-over"></i>薪水付不到的（單位：萬）</span><span><i class="l-paid"></i>薪水付得到的</span><span>點月份看明細</span></div>
      <div class="l-year" data-year></div>
    </div><div class="l-panel" data-panel-month></div></div>`
        : ""
    }
    <div class="l-strip">
      <section><h2>${f.month} 月生活費${f.left >= 0 ? `還能花 ${num(f.left)}` : `超出 ${num(-f.left)}`}</h2>${spendBar(f)}
        <h2>${f.unpaid.length ? `還有 ${f.unpaid.length} 筆沒付，共 <mark>${num(f.unpaidTotal)}</mark>` : "這個月該付的都付了"}</h2>${f.unpaid.map((item) => line(item.label, num(item.amount), dueNote(item.dueDate))).join("")}</section>
      <section><h2>共欠 <mark>${wan(f.cardDebt + f.loanTotal)} 萬</mark></h2>${debtLines(state)}<p class="l-note">信貸每月共扣 ${num(f.loanMonthly)}。</p></section>
    </div>
    ${outlook?.findings.length ? `<section class="l-advice"><h2>西西的判斷</h2><div>${advice(outlook.findings)}</div></section>` : ""}
    <div class="l-folds">${folds(state)}</div>
    <p class="l-note">${esc(state.rules.planName || "私人帳務")}，資料更新於 ${esc(formatTaipeiStamp(state.updatedAt))}。</p>
  </div>`;

  const title = el.querySelector("[data-title]");
  const chart = el.querySelector("[data-year]");
  const panel = el.querySelector("[data-panel-month]");
  if (!title || !chart || !panel) return;
  const planNote = el.querySelector<HTMLElement>("[data-plan-note]");
  const switches = [...el.querySelectorAll<HTMLButtonElement>("[data-plan]")];
  let pick = worst(f.rows);

  const showMonth = (rows: OutlookMonth[]): void => {
    for (const button of chart.querySelectorAll<HTMLElement>("[data-month]")) button.setAttribute("aria-pressed", String(Number(button.dataset.month) === pick));
    panel.innerHTML = monthPanel(state, rows[pick]);
  };
  const showPlan = (on: boolean): void => {
    const rows = against(f.rows, on);
    title.innerHTML = yearTitle(rows);
    chart.innerHTML = yearChart(rows, pick);
    for (const button of switches) button.setAttribute("aria-pressed", String((button.dataset.plan === "1") === on));
    if (planNote) planNote.hidden = !on;
    showMonth(rows);
    for (const button of chart.querySelectorAll<HTMLElement>("[data-month]")) {
      button.addEventListener("click", () => {
        pick = Number(button.dataset.month);
        showMonth(rows);
        // On phones the details sit below the chart, so bring them into view.
        if (window.matchMedia("(max-width: 900px)").matches) panel.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    }
  };
  for (const button of switches) button.addEventListener("click", () => showPlan(button.dataset.plan === "1"));
  showPlan(false);
}
