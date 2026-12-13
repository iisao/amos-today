import type { ExpenseCategory, PaymentMethod } from "./schema";

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  living: "生活費",
  reimbursement: "公司代墊",
  subscription: "訂閱或分期",
  social: "社交聚餐",
  fixed: "固定帳單",
};

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  cash_transfer: "現金或轉帳",
  ctbc_card: "中信卡",
  esun_card: "玉山卡",
  company_card: "公司卡",
  other: "其他",
};

export const PERSONAL_CARDS = ["ctbc_card", "esun_card"] as const;
