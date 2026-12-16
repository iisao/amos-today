/**
 * Two read-only blocks for /money: the next twelve months (money in against money out)
 * and the insurance overview. All amounts and wording come from MoneyState, never from this file.
 */
import { taipeiDate } from "./format";
import type { Insurance, MoneyState, Outlook, OutlookItem } from "./schema";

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

const HORIZON = 12;

function esc(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const num = (value: number): string => Math.round(value).toLocaleString("en-US");

/** 276258 -> 27.6萬, 5000000 -> 500萬. */
function wan(value: number): string {
  const n = Math.abs(value) / 10_000;
  return `${value < 0 ? "-" : ""}${n >= 100 ? Math.round(n) : Number(n.toFixed(1))}萬`;
}

function addMonths(month: string, step: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + step;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function longMonth(month: string): string {
  return `${month.slice(0, 4)} 年 ${Number(month.slice(5, 7))} 月`;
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

function flowChart(rows: OutlookMonth[]): string {
  const W = 960;
  const H = 400;
  const T = 40;
  const B = 44;
  const plotH = H - T - B;
  const slot = W / rows.length;
  const barW = slot * 0.62;
  const max = Math.max(...rows.map((row) => Math.max(row.out, row.income, row.plan ?? 0)), 1);
  const x = (i: number) => slot * i + slot / 2;
  const y = (v: number) => T + plotH - (v / max) * plotH;
  const bars = rows
    .map((row, i) => {
      let top = T + plotH;
      const segs = [
        { label: "貸款與代墊", color: C.blue, amount: row.debt },
        { label: "生活與固定", color: C.slate, amount: row.living },
        { label: "還卡債", color: C.amber, amount: row.card },
        { label: "存錢", color: C.green, amount: row.save },
      ]
        .filter((part) => part.amount > 0)
        .map((part) => {
          const h = (part.amount / max) * plotH;
          top -= h;
          // Keep the number clear of the income line that crosses the bars.
          const lineY = y(row.income);
          let labelY = top + h / 2 + 5;
          if (Math.abs(labelY - 5 - lineY) < 16) labelY = lineY + 26 < top + h ? lineY + 22 : lineY - 10;
          const label =
            h >= 24
              ? `<text x="${x(i)}" y="${labelY}" text-anchor="middle" font-size="14" fill="#fff">${wan(part.amount)}</text>`
              : "";
          return `<rect x="${x(i) - barW / 2}" y="${top}" width="${barW}" height="${Math.max(h - 2, 1)}" rx="4" fill="${part.color}"><title>${part.label} ${num(part.amount)}</title></rect>${label}`;
        })
        .join("");
      return `${segs}
        <text x="${x(i)}" y="${y(row.out) - 9}" text-anchor="middle" font-size="17" font-weight="600" fill="${C.ink}">${wan(row.out)}</text>
        <text x="${x(i)}" y="${H - 14}" text-anchor="middle" font-size="17" fill="${C.ink}">${Number(row.month.slice(5))} 月</text>`;
    })
    .join("");
  const incomeY = y(rows[0]?.income ?? 0);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="往後十二個月的支出，對照目前薪資">
    <line x1="0" y1="${T + plotH}" x2="${W}" y2="${T + plotH}" stroke="${C.line}"/>
    ${bars}
    <line x1="0" y1="${incomeY}" x2="${W}" y2="${incomeY}" stroke="${C.card}" stroke-width="7"/>
    <line x1="0" y1="${incomeY}" x2="${W}" y2="${incomeY}" stroke="${C.ink}" stroke-width="3.5" stroke-dasharray="10 6"/>
  </svg>`;
}

function itemRows(items: OutlookItem[]): string {
  return items
    .map((item) => {
      const when = item.months ? `${item.months.length} 次` : "每月";
      return `<div class="d-row"><span>${esc(item.label)}<em class="o-tag">${when}</em>${item.confirmed ? "" : `<em class="o-tag o-warn">待確認</em>`}${
        item.note ? `<span class="o-note">${esc(item.note)}</span>` : ""
      }</span><b>${num(item.amount)}</b></div>`;
    })
    .join("");
}

function findings(rows: { title: string; text: string }[]): string {
  return `<div class="o-finds">${rows
    .map((row, i) => `<div class="o-find"><b>${i + 1}</b><div><strong>${esc(row.title)}</strong><p>${esc(row.text)}</p></div></div>`)
    .join("")}</div>`;
}

function bullets(rows: string[]): string {
  return `<ul class="o-list">${rows.map((row) => `<li>${esc(row)}</li>`).join("")}</ul>`;
}

export function outlookBlock(state: MoneyState): string {
  const outlook = state.outlook;
  if (!outlook) return "";
  const rows = buildOutlook(state, outlook);
  const total = rows.reduce((sum, row) => sum + row.gap, 0);
  const worst = [...rows].sort((a, b) => a.gap - b.gap)[0]!;
  const best = [...rows].sort((a, b) => b.gap - a.gap)[0]!;
  const planRows = rows.filter((row) => row.planGap !== null);
  const planTotal = planRows.reduce((sum, row) => sum + (row.planGap ?? 0), 0);
  const plan = outlook.incomePlan;
  const tone = (value: number) => (value < 0 ? C.red : C.green);
  const word = (value: number) => (value < 0 ? `缺 ${num(-value)}` : `剩 ${num(value)}`);

  return `<h2 class="o-h2">往後 12 個月，錢夠不夠</h2>
  <div class="d-grid2">
    <div class="d-box">
      <div class="d-lab">${esc(outlook.incomeLabel)} ${num(outlook.monthlyIncome)}</div>
      <div class="d-kpi-num" style="color:${tone(total)}">12 個月${word(total)}</div>
      <div class="d-small">最緊 ${esc(longMonth(worst.month))}，${word(worst.gap)}；最鬆 ${esc(longMonth(best.month))}，${word(best.gap)}</div>
    </div>
    ${
      plan && planRows.length
        ? `<div class="d-box">
      <div class="d-lab">${esc(plan.label)}${plan.confirmed ? "" : `<em class="o-tag o-warn">還沒定案</em>`}</div>
      <div class="d-kpi-num" style="color:${tone(planTotal)}">${planRows.length} 個月${word(planTotal)}</div>
      <div class="d-small">${esc(plan.note ?? "")}</div>
    </div>`
        : ""
    }
  </div>
  <div class="d-box d-mt">
    <div class="d-head"><h3>每個月要花的，對照薪資</h3><div class="d-legend">
      <span><i style="background:${C.blue}"></i>貸款與代墊</span><span><i style="background:${C.slate}"></i>生活與固定</span><span><i style="background:${C.amber}"></i>還卡債</span><span><i style="background:${C.green}"></i>存錢</span><span><i class="o-dash"></i>${esc(outlook.incomeLabel)}</span>
    </div></div>
    <div class="d-scroll"><div class="d-scroll-in o-wide">${flowChart(rows)}
      <div class="d-sublab">扣掉薪資後，每個月缺多少</div>
      <div class="o-gaps" style="grid-template-columns:repeat(${rows.length},1fr)">${rows.map((row) => `<span style="color:${tone(row.gap)}">${wan(row.gap)}</span>`).join("")}</div>
    </div></div>
    <p class="d-small">虛線以上就是薪資付不到的部分。</p>
  </div>
  <div class="d-grid2 d-mt">
    <div class="d-box"><h3>西西的判斷</h3>${findings(outlook.findings)}</div>
    <div class="d-box"><h3>除了卡債、信貸、家用，還算進這些</h3>${itemRows(outlook.items)}</div>
  </div>
  <div class="d-box d-mt"><h3>這份預測怎麼算的</h3>${bullets(outlook.notes)}<p class="d-small">底稿日期 ${esc(outlook.asOf)}。</p></div>`;
}

function policyChart(insurance: Insurance): string {
  const today = taipeiDate();
  const year = (date: string) => Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) - 1) / 12;
  const start = year(today);
  const end = Math.max(...insurance.policies.map((row) => year(row.endDate)), start + 1);
  return insurance.policies
    .map((row) => {
      const left = Math.max(0, year(row.endDate) - start);
      return `<div class="o-policy">
        <div class="d-hbar-top"><span>${esc(row.name)}</span><b>${wan(row.coverage)}</b></div>
        <div class="d-track"><i style="width:${(left / (end - start)) * 100}%;background:${C.green}"></i></div>
        <div class="o-policy-meta"><span>月繳 ${num(row.monthlyPremium)}</span><span>到 ${esc(longMonth(row.endDate))}，還有 ${left.toFixed(1)} 年</span><span>受益人：${esc(row.beneficiary)}</span></div>
        ${row.note ? `<p class="d-small">${esc(row.note)}</p>` : ""}
      </div>`;
    })
    .join("");
}

export function insuranceBlock(state: MoneyState): string {
  const insurance = state.insurance;
  if (!insurance) return "";
  const mine = insurance.policies.length;
  const premium = insurance.policies.reduce((sum, row) => sum + row.monthlyPremium, 0);
  const top = [...insurance.policies].sort((a, b) => b.coverage - a.coverage)[0];
  const debt =
    state.creditCards.reduce((sum, row) => sum + row.currentBalance, 0) + state.loans.reduce((sum, row) => sum + row.remainingBalance, 0);
  const max = Math.max(top?.coverage ?? 0, debt, 1);
  const dots = Array.from({ length: mine + insurance.others.count }, (_, i) => `<i class="${i < mine ? "is-on" : ""}"></i>`).join("");
  const bar = (label: string, value: number, color: string) => `<div class="d-hbar">
      <div class="d-hbar-top"><span>${esc(label)}</span><b>${wan(value)}</b></div>
      <div class="d-track"><i style="width:${(value / max) * 100}%;background:${color}"></i></div></div>`;

  return `<h2 class="o-h2">保單</h2>
  <div class="d-grid2">
    <div class="d-box"><h3>我能作主的 ${mine} 張</h3>${policyChart(insurance)}<p class="d-small">兩條線的長度是還保多久。合計月繳 ${num(premium)}。</p></div>
    <div class="d-box"><h3>保我的一共 ${mine + insurance.others.count} 張</h3>
      <div class="d-dots">${dots}</div>
      <p class="d-small">實心 ${mine} 張是我當要保人。空心 ${insurance.others.count} 張：${esc(insurance.others.label)}</p>
      ${top ? `<h3 class="o-gap">最大一張的保額，對照這頁的負債</h3>${bar(top.name, top.coverage, C.green)}${bar("卡債加信貸", debt, C.red)}` : ""}
      ${insurance.debtNote ? `<p class="d-small">${esc(insurance.debtNote)}</p>` : ""}
    </div>
  </div>
  <div class="d-grid2 d-mt">
    <div class="d-box"><h3>西西的判斷</h3>${findings(insurance.findings)}</div>
    <div class="d-box"><h3>還沒弄清楚的</h3>${bullets(insurance.questions)}<p class="d-small">${esc(insurance.source)}</p></div>
  </div>`;
}
