/**
 * Three candidate layouts for /money, opened with ?look=1, 2 or 3 so they can be compared on live data.
 * All amounts and names come from MoneyState, never from this file.
 */
import { taipeiParts } from "./format";
import { buildOutlook, itemAmount, type OutlookMonth } from "./outlook";
import type { Finding, MoneyState } from "./schema";

export const LOOKS = [
  { id: "1", name: "一封信" },
  { id: "2", name: "一年一張圖" },
  { id: "3", name: "一頁一件事" },
] as const;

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
  cardEnd: string | null;
  loanTotal: number;
  loanMonthly: number;
  rows: OutlookMonth[];
  yearGap: number;
  short: number;
}

function facts(state: MoneyState): Facts {
  const month = state.currentMonth.month;
  const today = taipeiParts();
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), monthNo(month), 0)).getUTCDate();
  const day = `${today.year}-${today.month}` === month ? Number(today.day) : days;
  const unpaid = state.cashGapItems.filter((item) => !item.paid).sort((a, b) => b.amount - a.amount);
  const open = state.creditCards.flatMap((card) => card.payoffSchedule).filter((step) => !step.paid);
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
    cardEnd: sum(open.map((step) => step.plannedAmount)) >= cardDebt ? (open.map((step) => step.month).sort().at(-1) ?? null) : null,
    loanTotal: sum(state.loans.map((loan) => loan.remainingBalance)),
    loanMonthly: sum(state.loans.map((loan) => loan.monthlyPayment)),
    rows,
    yearGap: sum(rows.map((row) => row.gap)),
    short: rows.filter((row) => row.gap < 0).length,
  };
}

/* ---------- shared pieces ---------- */

const line = (label: string, value: string, note = ""): string =>
  `<div class="l-line"><span>${esc(label)}${note ? `<em>${esc(note)}</em>` : ""}</span><b>${value}</b></div>`;

const worst = (rows: OutlookMonth[]): number => rows.reduce((at, row, i) => (row.gap < (rows[at]?.gap ?? 0) ? i : at), 0);

/** One column per month: what the salary covers, and on top of it what it does not. */
function yearChart(state: MoneyState, f: Facts, pick: number): string {
  const max = Math.max(...f.rows.map((row) => Math.max(row.out, row.income)), 1);
  const income = f.rows[0]?.income ?? 0;
  const columns = f.rows
    .map((row, i) => {
      const paid = Math.min(row.out, row.income);
      const over = Math.max(0, row.out - row.income);
      return `<button type="button" data-month="${i}" aria-pressed="${i === pick}" aria-label="${monthNo(row.month)} 月，要花 ${num(row.out)}，${row.gap < 0 ? `缺 ${num(-row.gap)}` : `剩 ${num(row.gap)}`}">
        <span class="l-col"><strong>${row.gap < 0 ? `缺${wan(row.gap)}` : `剩${wan(row.gap)}`}</strong><i class="l-over" style="height:${(over / max) * 100}%"></i><i class="l-paid" style="height:${(paid / max) * 100}%"></i></span>
        <span class="l-mon">${monthNo(row.month)}月</span></button>`;
    })
    .join("");
  return `<div class="l-key"><span><i class="l-over"></i>薪水付不到的（單位：萬）</span><span><i class="l-paid"></i>薪水 ${num(income)} 付得到的</span></div>
    <div class="l-year">${columns}</div>`;
}

function monthPanel(state: MoneyState, row: OutlookMonth | undefined): string {
  if (!row) return "";
  return `<p class="l-panel-head"><b>${monthNo(row.month)} 月</b>要花 ${num(row.out)}，${row.gap < 0 ? `<mark>缺 ${num(-row.gap)}</mark>` : `剩 ${num(row.gap)}`}</p>
    ${monthLines(state, row).map((item) => line(item.label, num(item.amount))).join("")}`;
}

const unpaidLines = (f: Facts): string =>
  f.unpaid
    .map((item) => line(item.label, num(item.amount), item.dueDate ? `${Number(item.dueDate.slice(5, 7))}/${Number(item.dueDate.slice(8))} 前` : ""))
    .join("");

const debtLines = (state: MoneyState): string =>
  [
    ...state.creditCards.map((card) => line(`${card.bank}信用卡`, num(card.currentBalance))),
    ...state.loans.map((loan) => line(`${loan.bank} ${loan.name}`, num(loan.remainingBalance), `每月 ${loan.autoDebitDay} 號扣 ${num(loan.monthlyPayment)}`)),
  ].join("");

const policyLines = (state: MoneyState): string =>
  (state.insurance?.policies ?? [])
    .map((row) => line(row.name, `${wan(row.coverage)} 萬`, `月繳 ${num(row.monthlyPremium)}，保到 ${row.endDate.slice(0, 4)} 年`))
    .join("");

const advice = (rows: Finding[]): string => rows.map((row) => `<div class="l-say"><b>${esc(row.title)}</b><p>${esc(row.text)}</p></div>`).join("");

const spendBar = (f: Facts): string =>
  `<div class="l-spend" role="img" aria-label="生活費上限 ${num(f.cap)}，已花 ${num(f.spent)}，今天 ${f.day} 號">
    <div><i style="width:${Math.min(100, f.cap > 0 ? (f.spent / f.cap) * 100 : 100)}%"></i><u style="left:${(f.day / f.days) * 100}%"></u></div>
    <p>上限 ${num(f.cap)}，已花 ${num(f.spent)}。直線是今天：這個月過了 ${Math.round((f.day / f.days) * 100)}%，錢花了 ${f.cap > 0 ? Math.round((f.spent / f.cap) * 100) : 100}%。</p>
  </div>`;

const perDay = (f: Facts): string =>
  f.left >= 0 ? `到月底還有 ${f.daysLeft} 天，一天大約 ${num(Math.floor(f.left / f.daysLeft))}。` : "這個月已經超過上限。";
const leftText = (f: Facts): string => (f.left >= 0 ? `還能花 <mark class="l-ok">${num(f.left)}</mark>` : `超出 <mark>${num(-f.left)}</mark>`);
const yearText = (f: Facts): string =>
  f.yearGap < 0 ? `往後 12 個月，共缺 <mark>${wan(f.yearGap)} 萬</mark>` : `往後 12 個月，共剩 <mark class="l-ok">${wan(f.yearGap)} 萬</mark>`;
const shortText = (f: Facts): string => (f.short === f.rows.length ? "照現在的薪水，每個月都不夠。" : `照現在的薪水，有 ${f.short} 個月不夠。`);
const endText = (f: Facts): string => (f.cardEnd ? `照計畫 ${monthNo(f.cardEnd)} 月清完` : "計畫還沒涵蓋全部餘額");

/* ---------- the three layouts ---------- */

/** 1: sentences first, every figure folded behind the sentence it belongs to. */
function letter(state: MoneyState, f: Facts): string {
  const fold = (label: string, body: string, open = false): string => `<details${open ? " open" : ""}><summary>${label}</summary><div>${body}</div></details>`;
  return `<article class="l-letter">
    <section><p class="l-big">${f.month} 月生活費${leftText(f)}。</p><p>${perDay(f)}</p>${fold("花得快不快", spendBar(f))}</section>
    <section><p class="l-big">${f.unpaid.length ? `還有 ${f.unpaid.length} 筆沒付，共 <mark>${num(f.unpaidTotal)}</mark>。` : "這個月該付的都付了。"}</p>${unpaidLines(f)}</section>
    ${f.rows.length ? `<section><p class="l-big">${yearText(f)}。</p><p>${shortText(f)}</p>${fold("看每個月", `${yearChart(state, f, worst(f.rows))}<div class="l-panel">${monthPanel(state, f.rows[worst(f.rows)])}</div>`)}${fold("西西的判斷", advice(state.outlook?.findings ?? []))}</section>` : ""}
    <section><p class="l-big">卡債 ${num(f.cardDebt)}，${endText(f)}。</p><p>信貸還有 ${num(f.loanTotal)}，每月扣 ${num(f.loanMonthly)}。</p>${fold("看每一筆", debtLines(state))}</section>
    ${state.insurance ? `<section><p class="l-big">你能作主的保單有 ${state.insurance.policies.length} 張。</p><p>另外 ${state.insurance.others.count} 張內容還不清楚。</p>${fold("看保單", policyLines(state) + advice(state.insurance.findings))}</section>` : ""}
  </article>`;
}

/** 2: one chart owns the page; picking a month lists what that month is made of. */
function year(state: MoneyState, f: Facts): string {
  const at = worst(f.rows);
  return `<div class="l-one">
    <p class="l-huge">${f.rows.length ? yearText(f) : "還沒有預測資料"}</p>
    <div class="l-stage"><div>${yearChart(state, f, at)}</div><div class="l-panel">${monthPanel(state, f.rows[at])}</div></div>
    <div class="l-strip">
      <div><h3>${f.month} 月生活費${leftText(f)}</h3><p>${perDay(f)}</p></div>
      <div><h3>${f.month} 月還沒付 ${num(f.unpaidTotal)}</h3>${unpaidLines(f)}</div>
      <div><h3>卡債 ${num(f.cardDebt)}</h3><p>${endText(f)}。信貸還有 ${num(f.loanTotal)}。</p></div>
    </div>
  </div>`;
}

/** 3: four views, each one question, one number, one picture. */
function tabs(state: MoneyState, f: Facts): string {
  const at = worst(f.rows);
  const views = [
    { name: "這個月", body: `<p class="l-huge">${leftText(f)}</p><p class="l-lead">${perDay(f)}</p>${spendBar(f)}<h3>還沒付的，共 ${num(f.unpaidTotal)}</h3>${unpaidLines(f)}` },
    {
      name: "往後一年",
      body: `<p class="l-huge">${yearText(f)}</p><p class="l-lead">${shortText(f)}</p>${yearChart(state, f, at)}<div class="l-panel">${monthPanel(state, f.rows[at])}</div>`,
    },
    {
      name: "欠的錢",
      body: `<p class="l-huge">共欠 <mark>${wan(f.cardDebt + f.loanTotal)} 萬</mark></p><p class="l-lead">卡債${endText(f)}。信貸每月扣 ${num(f.loanMonthly)}。</p>${debtLines(state)}`,
    },
    ...(state.insurance
      ? [{ name: "保單", body: `<p class="l-huge">能作主的有 ${state.insurance.policies.length} 張</p><p class="l-lead">另外 ${state.insurance.others.count} 張內容還不清楚。</p>${policyLines(state)}${advice(state.insurance.findings)}` }]
      : []),
  ];
  return `<div class="l-tabs" role="tablist">${views.map((view, i) => `<button type="button" role="tab" data-view="${i}" aria-selected="${i === 0}">${view.name}</button>`).join("")}</div>
    ${views.map((view, i) => `<section class="l-view" data-view-body="${i}"${i ? " hidden" : ""}>${view.body}</section>`).join("")}`;
}

export function renderLook(el: HTMLElement, state: MoneyState, look: string): void {
  const f = facts(state);
  const body = look === "1" ? letter(state, f) : look === "2" ? year(state, f) : tabs(state, f);
  document.body.classList.add("l-on");
  el.innerHTML = `<nav class="l-pick" aria-label="版面樣張">${LOOKS.map((item) => `<a href="?look=${item.id}"${item.id === look ? ' aria-current="page"' : ""}>樣張 ${item.id}　${item.name}</a>`).join("")}<a href="/money">現在的版本</a></nav><div class="l-root">${body}</div>`;
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-month]")) {
    button.addEventListener("click", () => {
      for (const other of el.querySelectorAll("[data-month]")) other.setAttribute("aria-pressed", String(other === button));
      const panel = el.querySelector(".l-panel");
      if (panel) panel.innerHTML = monthPanel(state, f.rows[Number(button.dataset.month)]);
    });
  }
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    button.addEventListener("click", () => {
      for (const other of el.querySelectorAll("[data-view]")) other.setAttribute("aria-selected", String(other === button));
      for (const view of el.querySelectorAll<HTMLElement>("[data-view-body]")) view.hidden = view.dataset.viewBody !== button.dataset.view;
    });
  }
}
