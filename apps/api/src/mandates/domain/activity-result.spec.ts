import { describe, expect, it } from "vitest";
import { resultOf } from "./activity-result";

describe("resultOf", () => {
  it("maps no error code to ok", () => {
    expect(resultOf(null)).toBe("ok");
  });

  it("maps a declined payment to declined", () => {
    expect(resultOf("PAYMENT_DECLINED")).toBe("declined");
  });

  it.each([
    "MANDATE_REVOKED",
    "MANDATE_EXPIRED",
    "MANDATE_EXHAUSTED",
    "MANDATE_NOT_ACTIVE",
    "OVER_PER_PURCHASE_CAP",
    "OVER_REMAINING_BUDGET",
    "CATEGORY_NOT_ALLOWED",
    "MERCHANT_NOT_TRUSTED",
    "OUT_OF_STOCK",
    "PRICE_CHANGED",
    "INVALID_REQUEST",
    "VALIDATION_FAILED",
    "IDEMPOTENCY_KEY_REUSED",
  ])("maps %s to refused", (code) => {
    expect(resultOf(code)).toBe("refused");
  });

  it.each(["NOT_FOUND", "INTERNAL_ERROR", "SOMETHING_NEW"])("maps %s to error", (code) => {
    expect(resultOf(code)).toBe("error");
  });
});
