/**
 * Read-only dashboard for /money. Everything here is derived from MoneyState;
 * nothing is editable and nothing is fetched. Charts are hand-built SVG.
 */
import { formatTaipeiStamp, taipeiParts } from "./format";
import { insuranceBlock, outlookBlock } from "./outlook";
import { livingShare, type MoneyState } from "./schema";

const C = {
  ink: "#14201b",
  mute: "#6b7a73",
  line: "#dfe5e1",
  soft: "#e7efe9",
  green: "#1a4d3a",
  amber: "#b7791f",
  red: "#a3262a",
  blue: "#2f5d8a",
  slate: "#7d8a94",
  card: "#fffdf8",
} as const;

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const num = (value: number): string => Math.round(value).toLocaleString("en-US");
const nt = (value: number): string => `${value < 0 ? "-" : ""}NT$${num(Math.abs(value))}`;

/** Short axis label: 135951 -> 136K, 1935055 -> 194萬. */
function short(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${Math.round(abs / 10_000)}萬`;
  if (abs >= 1_000) return `${Math.round(abs / 1_000)}K`;
  return String(Math.round(abs));
}

function monthLabel(month: string): string {
  const mm = Number(month.slice(5, 7));
  return Number.isFinite(mm) && mm > 0 ? `${mm} 月` : month;
}

function daysInMonth(month: string): number {
  const year = Number(month.slice(0, 4));
  const mm = Number(month.slice(5, 7));
  if (!Number.isFinite(year) || !Number.isFinite(mm)) return 30;
  return new Date(Date.UTC(year, mm, 0)).getUTCDate();
}

interface MonthLoad {
  month: string;
  current: boolean;
  parts: { key: string; label: string; color: string; amount: number }[];
  total: number;
  debtAfter: number;
}

/** What each month asks for, plus the card debt left once that month's plan is paid. */
function buildMonths(state: MoneyState): MonthLoad[] {
  const now = state.currentMonth.month;
  const set = new Set<string>([now]);
  for (const card of state.creditCards) for (const step of card.payoffSchedule) set.add(step.month);
  for (const row of state.savingsHistory) set.add(row.month);
  const months = [...set].filter((month) => month >= now).sort().slice(0, 7);

  const loanMonthly = state.loans.reduce((sum, loan) => sum + loan.monthlyPayment, 0);
  const fixedMonthly = state.fixedExpenses.filter((item) => item.active).reduce((sum, item) => sum + item.amount, 0);
  const gapUnpaid = state.cashGapItems.filter((item) => !item.paid).reduce((sum, item) => sum + item.amount, 0);
  let debt = state.creditCards.reduce((sum, card) => sum + card.currentBalance, 0);

  return months.map((month) => {
    const current = month === now;
    const cardPlan = state.creditCards.reduce(
      (sum, card) =>
        sum + card.payoffSchedule.filter((step) => step.month === month && !step.paid).reduce((s, step) => s + step.plannedAmount, 0),
      0,
    );
    const saving = state.savingsHistory
      .filter((row) => row.month === month && !row.completed)
      .reduce((sum, row) => sum + Math.max(0, row.target - row.actual), 0);
    debt = Math.max(0, debt - cardPlan);
    const parts = [
      // The current month's loan and fixed bills are already listed in the gap items.
      { key: "gap", label: "這個月的缺口", color: C.red, amount: current ? gapUnpaid : 0 },
      { key: "loan", label: "信貸扣款", color: C.blue, amount: current ? 0 : loanMonthly },
      { key: "fixed", label: "固定支出", color: C.slate, amount: current ? 0 : fixedMonthly },
      { key: "card", label: "還卡債", color: C.amber, amount: cardPlan },
      { key: "save", label: "存錢", color: C.green, amount: saving },
    ].filter((part) => part.amount > 0);
    return { month, current, parts, total: parts.reduce((sum, part) => sum + part.amount, 0), debtAfter: debt };
  });
}

/* ---------- charts ---------- */

function gauge(ratio: number, color: string): string {
  const r = 54;
  const len = Math.PI * r;
  const safe = Math.max(0, Math.min(1, ratio));
  return `<svg class="d-mini" viewBox="0 0 128 74" width="72" height="42" aria-hidden="true">
    <path d="M10 66 A54 54 0 0 1 118 66" fill="none" stroke="${C.soft}" stroke-width="13" stroke-linecap="round"/>
    <path d="M10 66 A54 54 0 0 1 118 66" fill="none" stroke="${color}" stroke-width="13" stroke-linecap="round" stroke-dasharray="${len * safe} ${len}"/>
  </svg>`;
}

function ring(ratio: number, color: string, label: string): string {
  const r = 30;
  const len = 2 * Math.PI * r;
  const safe = Math.max(0, Math.min(1, ratio));
  return `<svg class="d-mini" viewBox="0 0 80 80" width="62" height="62" aria-hidden="true">
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="${C.soft}" stroke-width="11"/>
    <circle cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-width="11" stroke-linecap="round" stroke-dasharray="${len * safe} ${len}" transform="rotate(-90 40 40)"/>
    <text x="40" y="46" text-anchor="middle" font-size="17" fill="${C.ink}">${esc(label)}</text>
  </svg>`;
}

function splitBar(parts: { label: string; amount: number; color: string }[]): string {
  const total = parts.reduce((sum, part) => sum + part.amount, 0);
  if (total <= 0) return "";
  const bars = parts
    .map((part) => `<i style="width:${(part.amount / total) * 100}%;background:${part.color}" title="${esc(part.label)}"></i>`)
    .join("");
  const legend = parts
    .map((part) => `<span><i style="background:${part.color}"></i>${esc(part.label)} ${num(part.amount)}</span>`)
    .join("");
  return `<div class="d-split">${bars}</div><div class="d-legend">${legend}</div>`;
}

/** Stacked bars: what each month asks for. Line: card debt left after that month. */
function monthsChart(months: MonthLoad[]): string {
  if (months.length === 0) return `<p class="d-empty">還沒有排程。</p>`;
  const W = 960;
  const H = 400;
  const L = 16;
  const R = 16;
  const T = 56;
  const B = 58;
  const plotH = H - T - B;
  const slot = (W - L - R) / months.length;
  const barW = Math.min(86, slot * 0.56);
  const maxBar = Math.max(...months.map((m) => m.total), 1);
  const cx = (i: number) => L + slot * i + slot / 2;
  const yBar = (v: number) => T + plotH - (v / maxBar) * plotH;

  const bars = months
    .map((m, i) => {
      let top = T + plotH;
      const segs = m.parts
        .map((part) => {
          const h = (part.amount / maxBar) * plotH;
          top -= h;
          const label =
            h >= 26
              ? `<text x="${cx(i)}" y="${top + h / 2 + 5}" text-anchor="middle" font-size="14" fill="#fff">${short(part.amount)}</text>`
              : "";
          return `<rect x="${cx(i) - barW / 2}" y="${top}" width="${barW}" height="${Math.max(h - 2, 1)}" rx="5" fill="${part.color}"><title>${esc(part.label)} ${num(part.amount)}</title></rect>${label}`;
        })
        .join("");
      const frame = m.current
        ? `<rect x="${cx(i) - slot / 2 + 4}" y="${T - 44}" width="${slot - 8}" height="${H - T + 40}" rx="12" fill="none" stroke="${C.ink}" stroke-width="2"/>`
        : "";
      return `${frame}${segs}
        <text x="${cx(i)}" y="${yBar(m.total) - 10}" text-anchor="middle" font-size="17" font-weight="600" fill="${C.ink}">${num(m.total)}</text>
        <text x="${cx(i)}" y="${H - 24}" text-anchor="middle" font-size="17" fill="${C.ink}">${esc(monthLabel(m.month))}${m.current ? "（現在）" : ""}</text>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="往後每個月要拿出多少">
    <line x1="${L}" y1="${T + plotH}" x2="${W - R}" y2="${T + plotH}" stroke="${C.line}"/>
    ${bars}
  </svg>`;
}

/** Card debt left at each month end, drawn on the same columns as the bars above it. */
function debtChart(months: MonthLoad[]): string {
  if (months.length === 0) return "";
  const W = 960;
  const H = 170;
  const L = 16;
  const R = 16;
  const T = 44;
  const B = 14;
  const slot = (W - L - R) / months.length;
  const cx = (i: number) => L + slot * i + slot / 2;
  const max = Math.max(...months.map((m) => m.debtAfter), 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = months.map((m, i) => `${i === 0 ? "M" : "L"}${cx(i)} ${y(m.debtAfter)}`).join(" ");
  const area = `${line} L${cx(months.length - 1)} ${H - B} L${cx(0)} ${H - B} Z`;
  const marks = months
    .map(
      (m, i) => `<circle cx="${cx(i)}" cy="${y(m.debtAfter)}" r="6" fill="${C.card}" stroke="${C.green}" stroke-width="3"/>
        <text x="${cx(i)}" y="${y(m.debtAfter) - 14}" text-anchor="middle" font-size="17" fill="${C.ink}">${num(m.debtAfter)}</text>`,
    )
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="每個月底卡債還剩多少">
    <path d="${area}" fill="${C.soft}"/>
    <path d="${line}" fill="none" stroke="${C.green}" stroke-width="3.5" stroke-linejoin="round"/>
    <line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="${C.line}"/>
    ${marks}
  </svg>`;
}

/** Horizontal bars, largest first. Paid items are faded and struck through. */
function gapChart(state: MoneyState): string {
  const items = [...state.cashGapItems].sort((a, b) => Number(a.paid) - Number(b.paid) || b.amount - a.amount);
  if (items.length === 0) return `<p class="d-empty">這個月沒有待付的項目。</p>`;
  const max = Math.max(...items.map((item) => item.amount), 1);
  return items
    .map(
      (item) => `<div class="d-hbar${item.paid ? " is-paid" : ""}">
        <div class="d-hbar-top"><span>${esc(item.label)}${item.dueDate ? `<em>${esc(item.dueDate.slice(5).replace("-", "/"))} 到期</em>` : ""}</span><b>${num(item.amount)}</b></div>
        <div class="d-track"><i style="width:${(item.amount / max) * 100}%;background:${item.paid ? C.green : C.red}"></i></div>
      </div>`,
    )
    .join("");
}

/** One bar per card: paid installments, planned installments, and what the plan leaves uncovered. */
function cardChart(state: MoneyState): string {
  if (state.creditCards.length === 0) return `<p class="d-empty">沒有卡債。</p>`;
  return state.creditCards
    .map((card) => {
      const paid = card.payoffSchedule.filter((step) => step.paid).reduce((sum, step) => sum + step.plannedAmount, 0);
      const planned = card.payoffSchedule.filter((step) => !step.paid).reduce((sum, step) => sum + step.plannedAmount, 0);
      const uncovered = Math.max(0, card.currentBalance - planned);
      const total = paid + Math.max(card.currentBalance, planned);
      const steps = card.payoffSchedule
        .map(
          (step) =>
            `<i style="width:${(step.plannedAmount / total) * 100}%;background:${step.paid ? C.green : C.amber};opacity:${step.paid ? 1 : 0.9}" title="${esc(monthLabel(step.month))} ${num(step.plannedAmount)}${step.paid ? "（已還）" : ""}"><span>${esc(String(Number(step.month.slice(5, 7))))}月</span></i>`,
        )
        .join("");
      const rest =
        uncovered > 0
          ? `<i class="d-hatch" style="width:${(uncovered / total) * 100}%" title="沒排到 ${num(uncovered)}"></i>`
          : "";
      const last = card.payoffSchedule.filter((step) => !step.paid).at(-1);
      const note =
        uncovered > 0
          ? `<span class="d-pill d-r">還有 ${num(uncovered)} 沒排進計畫</span>`
          : last
            ? `<span class="d-pill d-g">照計畫 ${esc(monthLabel(last.month))}清完</span>`
            : "";
      return `<div class="d-card-row">
        <div class="d-hbar-top"><span>${esc(card.bank)}</span><b>${num(card.currentBalance)}</b></div>
        <div class="d-steps">${steps}${rest}</div>
        <div>${note}</div>
      </div>`;
    })
    .join("");
}

/** Target vs actual per month. */
function savingsChart(state: MoneyState): string {
  const rows = state.savingsHistory.slice(0, 8);
  if (rows.length === 0) return `<p class="d-empty">還沒有存錢紀錄。</p>`;
  const W = 420;
  const H = 190;
  const B = 34;
  const T = 26;
  const max = Math.max(...rows.map((row) => Math.max(row.target, row.actual)), 1);
  const slot = W / rows.length;
  const w = Math.min(34, slot * 0.5);
  const bars = rows
    .map((row, i) => {
      const x = slot * i + slot / 2;
      const ht = (row.target / max) * (H - T - B);
      const ha = (row.actual / max) * (H - T - B);
      return `<rect x="${x - w / 2}" y="${H - B - ht}" width="${w}" height="${ht}" rx="5" fill="none" stroke="${C.green}" stroke-width="1.5" stroke-dasharray="4 4"/>
        <rect x="${x - w / 2}" y="${H - B - ha}" width="${w}" height="${ha}" rx="5" fill="${C.green}"/>
        <text x="${x}" y="${H - 10}" text-anchor="middle" font-size="15" fill="${C.mute}">${esc(monthLabel(row.month))}</text>
        ${row.actual > 0 ? `<text x="${x}" y="${H - B - ha - 6}" text-anchor="middle" font-size="13" fill="${C.ink}">${short(row.actual)}</text>` : ""}`;
    })
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="每月存錢目標與實際">${bars}</svg>`;
}

/** Budget burn-down: the even-pace line against what was actually spent, day by day. */
function paceChart(state: MoneyState): { svg: string; note: string } {
  const month = state.currentMonth.month;
  const cap = state.rules.monthlyLivingCap;
  const days = daysInMonth(month);
  const today = taipeiParts();
  const inMonth = `${today.year}-${today.month}` === month;
  const day = inMonth ? Number(today.day) : days;

  const perDay = new Array<number>(days + 1).fill(0);
  let dated = 0;
  for (const expense of state.expenses) {
    const share = livingShare(expense);
    if (share <= 0) continue;
    const parts = taipeiParts(new Date(expense.createdAt));
    if (`${parts.year}-${parts.month}` !== month) continue;
    const d = Number(parts.day);
    if (d >= 1 && d <= days) {
      perDay[d] = (perDay[d] ?? 0) + share;
      dated += share;
    }
  }
  // Spending entered as a monthly total (no dated record) is placed on day 1.
  const undated = Math.max(0, state.currentMonth.livingSpent - dated);
  perDay[1] = (perDay[1] ?? 0) + undated;

  const W = 420;
  const H = 190;
  const L = 8;
  const R = 8;
  const T = 16;
  const B = 34;
  const x = (d: number) => L + ((d - 1) / Math.max(1, days - 1)) * (W - L - R);
  const top = Math.max(cap, 1);
  const y = (v: number) => T + (1 - Math.max(0, v) / top) * (H - T - B);

  let left = cap;
  const actual: string[] = [`M${x(1)} ${y(cap)}`];
  for (let d = 1; d <= day; d += 1) {
    left -= perDay[d] ?? 0;
    actual.push(`L${x(d)} ${y(left)}`);
  }
  const pace = cap * (1 - day / days);
  const diff = left - pace;
  const note =
    cap <= 0
      ? "還沒設定生活費上限。"
      : diff >= 0
        ? `照平均花法今天應該剩 ${num(pace)}，你比進度多留 ${num(diff)}。`
        : `照平均花法今天應該剩 ${num(pace)}，你比進度多花了 ${num(-diff)}。`;

  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="本月生活費花用節奏">
    <line x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}" stroke="${C.line}"/>
    <line x1="${x(1)}" y1="${y(cap)}" x2="${x(days)}" y2="${y(0)}" stroke="${C.mute}" stroke-width="2" stroke-dasharray="5 6"/>
    <path d="${actual.join(" ")}" fill="none" stroke="${left < 0 ? C.red : C.green}" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>
    <line x1="${x(day)}" y1="${T}" x2="${x(day)}" y2="${H - B}" stroke="${C.line}"/>
    <circle cx="${x(day)}" cy="${y(left)}" r="6" fill="${C.card}" stroke="${left < 0 ? C.red : C.green}" stroke-width="3"/>
    <text x="${x(1)}" y="${H - 10}" font-size="15" fill="${C.mute}">1 號</text>
    <text x="${x(day)}" y="${H - 10}" font-size="15" text-anchor="middle" fill="${C.ink}">${inMonth ? `今天 ${day} 號` : ""}</text>
    <text x="${x(days)}" y="${H - 10}" font-size="15" text-anchor="end" fill="${C.mute}">${days} 號</text>
  </svg>`;
  return { svg, note };
}

function subsBlock(state: MoneyState): string {
  const subs = state.companySubscriptions;
  if (subs.length === 0) return `<p class="d-empty">沒有要改綁的訂閱。</p>`;
  const done = subs.filter((sub) => sub.migratedToCompanyCard);
  const todo = subs.filter((sub) => !sub.migratedToCompanyCard);
  const dots = [...done, ...todo]
    .map((sub) => `<i class="${sub.migratedToCompanyCard ? "is-on" : ""}" title="${esc(sub.service)}"></i>`)
    .join("");
  const list = todo.length
    ? `<p class="d-small">還沒改：${todo.map((sub) => esc(sub.service)).join("、")}</p>`
    : `<p class="d-small">全部改完了。</p>`;
  return `<div class="d-kpi-num">${done.length}<small>／${subs.length} 筆</small></div><div class="d-dots">${dots}</div>${list}`;
}

function incomingBlock(state: MoneyState): string {
  const pending = state.reimbursements.filter((item) => item.status === "pending" && item.amount > 0);
  if (pending.length === 0) return `<div class="d-kpi-num">0</div><p class="d-small">目前沒有等著進來的錢。</p>`;
  const total = pending.reduce((sum, item) => sum + item.amount, 0);
  const rows = pending
    .map((item) => `<div class="d-row"><span>${esc(item.label)}</span><b>${num(item.amount)}</b></div>`)
    .join("");
  return `<div class="d-kpi-num">${nt(total)}</div>${rows}`;
}

/* ---------- page ---------- */

export function renderDashboard(el: HTMLElement, state: MoneyState): void {
  const cap = state.rules.monthlyLivingCap;
  const left = cap - state.currentMonth.livingSpent;
  const ratio = cap > 0 ? left / cap : 0;
  const leftColor = left < 0 ? C.red : ratio < 0.25 ? C.amber : C.green;

  const gapTotal = state.cashGapItems.reduce((sum, item) => sum + item.amount, 0);
  const gapPaidCount = state.cashGapItems.filter((item) => item.paid).length;
  const gapUnpaid = state.cashGapItems.filter((item) => !item.paid).reduce((sum, item) => sum + item.amount, 0);

  const debt = state.creditCards.reduce((sum, card) => sum + card.currentBalance, 0);
  const loanTotal = state.loans.reduce((sum, loan) => sum + loan.remainingBalance, 0);
  const loanMonthly = state.loans.reduce((sum, loan) => sum + loan.monthlyPayment, 0);
  const loanDay = state.loans[0]?.autoDebitDay;

  const months = buildMonths(state);
  const tightest = months.filter((m) => !m.current).sort((a, b) => b.total - a.total)[0];
  const lastMonth = months.at(-1);
  const pace = paceChart(state);
  const partsSeen = new Map<string, { label: string; color: string }>();
  for (const m of months) for (const part of m.parts) partsSeen.set(part.key, part);
  const legend = [...partsSeen.values()].map((part) => `<span><i style="background:${part.color}"></i>${esc(part.label)}</span>`).join("");
  const cardPalette = [C.amber, C.blue, C.slate, C.green];

  el.innerHTML = `
  <div class="d-meta">${esc(state.rules.planName || "私人帳務")}　｜　資料更新於 ${esc(formatTaipeiStamp(state.updatedAt))}　｜　這頁只看，不用填</div>

  <div class="d-grid4">
    <div class="d-box">
      <div class="d-lab">這個月還能花</div>
      <div class="d-kpi-row"><div class="d-kpi-num" style="color:${leftColor}">${left < 0 ? `超出 ${num(-left)}` : nt(left)}</div>${gauge(ratio, leftColor)}</div>
      <div class="d-small">上限 ${num(cap)}，已花 ${num(state.currentMonth.livingSpent)}</div>
    </div>
    <div class="d-box">
      <div class="d-lab">${esc(monthLabel(state.currentMonth.month))}還沒付的</div>
      <div class="d-kpi-row"><div class="d-kpi-num" style="color:${gapUnpaid > 0 ? C.red : C.green}">${nt(gapUnpaid)}</div>${ring(state.cashGapItems.length ? gapPaidCount / state.cashGapItems.length : 1, C.green, `${gapPaidCount}/${state.cashGapItems.length}`)}</div>
      <div class="d-small">共 ${num(gapTotal)}，已付 ${gapPaidCount} 筆</div>
    </div>
    <div class="d-box">
      <div class="d-lab">卡債總額</div>
      <div class="d-kpi-num">${nt(debt)}</div>
      ${splitBar(state.creditCards.map((card, i) => ({ label: card.bank, amount: card.currentBalance, color: cardPalette[i % cardPalette.length] ?? C.amber })))}
    </div>
    <div class="d-box">
      <div class="d-lab">信貸餘額</div>
      <div class="d-kpi-num">${nt(loanTotal)}</div>
      <div class="d-small">${loanMonthly > 0 ? state.loans.length > 1 ? `每月共扣 ${num(loanMonthly)}：${state.loans.map((loan) => `${esc(loan.bank)} ${num(loan.monthlyPayment)}（${loan.autoDebitDay} 號）`).join("、")}` : `每月${loanDay ? ` ${loanDay} 號` : ""}扣 ${num(loanMonthly)}` : "沒有信貸"}</div>
    </div>
  </div>

  <div class="d-box d-mt">
    <div class="d-head"><h3>${state.outlook ? "還債與固定扣款的排程" : "往後每個月要拿出多少"}</h3><div class="d-legend">${legend}</div></div>
    <div class="d-scroll"><div class="d-scroll-in">
      ${monthsChart(months)}
      <div class="d-sublab">月底卡債還剩</div>
      ${debtChart(months)}
    </div></div>
    <div class="d-callouts">
      ${tightest ? `<span class="d-pill d-a">最緊的是${esc(monthLabel(tightest.month))}，要拿出 ${num(tightest.total)}</span>` : ""}
      ${lastMonth ? `<span class="d-pill ${lastMonth.debtAfter > 0 ? "d-r" : "d-g"}">照計畫到${esc(monthLabel(lastMonth.month))}底，卡債${lastMonth.debtAfter > 0 ? `還剩 ${num(lastMonth.debtAfter)}` : "清完"}</span>` : ""}
    </div>
    ${state.outlook ? `<p class="d-small">這張只有卡債、信貸、家用這類固定扣款。把生活費與其他支出全部算進去的，在下面「往後 12 個月」。</p>` : ""}
  </div>

  <div class="d-grid2 d-mt">
    <div class="d-box"><h3>${esc(monthLabel(state.currentMonth.month))}還沒付的，從大到小</h3>${gapChart(state)}</div>
    <div class="d-box"><h3>每張卡的還款計畫</h3>${cardChart(state)}<p class="d-small">一格是一期；斜線是計畫沒涵蓋到的餘額。</p></div>
  </div>

  <div class="d-grid2 d-mt">
    <div class="d-box"><h3>這個月生活費花得快不快</h3>${pace.svg}<p class="d-small">虛線是平均花法，實線是你。${esc(pace.note)}</p></div>
    <div class="d-box"><h3>存錢：目標與實際</h3>${savingsChart(state)}<p class="d-small">虛線框是目標，實心是已存。每月目標 ${num(state.rules.monthlySavingsTarget)}。</p></div>
  </div>

  <div class="d-grid2 d-mt">
    <div class="d-box"><h3>訂閱改綁公司卡</h3>${subsBlock(state)}</div>
    <div class="d-box"><h3>等著進來的錢</h3>${incomingBlock(state)}</div>
  </div>

  ${outlookBlock(state)}
  ${insuranceBlock(state)}`;
}
