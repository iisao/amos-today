export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function taipeiParts(date = new Date()): {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const hour = pick("hour") === "24" ? "00" : pick("hour");
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour,
    minute: pick("minute"),
  };
}

/** Calendar date in Asia/Taipei, `YYYY-MM-DD`. */
export function taipeiDate(date = new Date()): string {
  const parts = taipeiParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/** Calendar month in Asia/Taipei, `YYYY-MM`. */
export function taipeiMonth(date = new Date()): string {
  const parts = taipeiParts(date);
  return `${parts.year}-${parts.month}`;
}

export function formatTaipeiStamp(iso: string): string {
  if (!iso) return "尚無更新";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "尚無更新";
  const parts = taipeiParts(date);
  return `${parts.year}/${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

export function formatTwd(value: number): string {
  const amount = Number.isFinite(value) ? value : 0;
  const hasCents = Math.round(Math.abs(amount) * 100) % 100 !== 0;
  const digits = new Intl.NumberFormat("zh-TW", {
    minimumFractionDigits: hasCents ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(Math.abs(amount));
  return `${amount < 0 ? "-" : ""}NT$${digits}`;
}

export function amountInputValue(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.round(value * 100) % 100 === 0) return String(Math.round(value));
  return value.toFixed(2);
}
