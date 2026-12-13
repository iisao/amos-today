import { roundMoney } from "./format";
import type { ExpenseCategory, PaymentMethod } from "./schema";

export type GuardLight = "green" | "yellow" | "red";

export function evaluateGuard(input: {
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PaymentMethod;
  livingSpent: number;
  monthlyLivingCap: number;
  guardThreshold: number;
}): { light: GuardLight; remaining: number; reasons: string[] } {
  const amount = Number.isFinite(input.amount) ? input.amount : 0;
  const remaining = roundMoney(input.monthlyLivingCap - input.livingSpent - amount);
  const reasons: string[] = [];
  if (amount >= input.guardThreshold) reasons.push("金額達到把關門檻");
  if (input.paymentMethod === "ctbc_card" || input.paymentMethod === "esun_card") {
    reasons.push("使用個人信用卡");
  }
  if (input.category === "subscription") reasons.push("類別為訂閱或分期");
  const light: GuardLight = remaining < 0 ? "red" : reasons.length > 0 ? "yellow" : "green";
  return { light, remaining, reasons };
}
