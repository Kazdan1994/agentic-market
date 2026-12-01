import type { ActivityResult } from "./mandate-activity-log";

const REFUSAL_PREFIXES = ["MANDATE_", "OVER_"];
const REFUSAL_CODES = new Set([
  "CATEGORY_NOT_ALLOWED",
  "MERCHANT_NOT_TRUSTED",
  "OUT_OF_STOCK",
  "PRICE_CHANGED",
  "INVALID_REQUEST",
  "VALIDATION_FAILED",
  "IDEMPOTENCY_KEY_REUSED",
]);

/** The activity result for a call that ended with `code`, or with no error when `code` is null. */
export function resultOf(code: string | null): ActivityResult {
  if (code === null) return "ok";
  if (code === "PAYMENT_DECLINED") return "declined";
  if (REFUSAL_CODES.has(code) || REFUSAL_PREFIXES.some((prefix) => code.startsWith(prefix))) return "refused";
  return "error";
}
