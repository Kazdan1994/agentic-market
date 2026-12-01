import { describe, expect, it } from "vitest";
import { eligibilityOf, type MandateSnapshot } from "./eligibility";

const AUDIO = "00000000-0000-7000-8000-0000000000c1";
const BOOKS = "00000000-0000-7000-8000-0000000000c2";
const mandate: MandateSnapshot = {
  perPurchaseCapMinor: 10_000,
  remainingMinor: 7_000,
  categoryIds: [AUDIO],
  minTrustLevel: "trusted",
};

describe("eligibilityOf", () => {
  it("is eligible at exactly min(cap, remaining)", () => {
    expect(eligibilityOf(mandate, { categoryId: AUDIO, priceMinor: 7_000, stock: 1, merchantTrustLevel: "trusted" })).toEqual({ eligible: true, reasonCode: null });
  });

  it("is over budget one cent above min(cap, remaining)", () => {
    expect(eligibilityOf(mandate, { categoryId: AUDIO, priceMinor: 7_001, stock: 1, merchantTrustLevel: "trusted" })).toEqual({ eligible: false, reasonCode: "over_budget" });
  });

  it("flags category and stock problems", () => {
    expect(eligibilityOf(mandate, { categoryId: BOOKS, priceMinor: 100, stock: 1, merchantTrustLevel: "trusted" }).reasonCode).toBe("category_not_allowed");
    expect(eligibilityOf(mandate, { categoryId: AUDIO, priceMinor: 100, stock: 0, merchantTrustLevel: "trusted" }).reasonCode).toBe("out_of_stock");
  });

  it("flags a merchant below the mandate minimum", () => {
    const input = { categoryId: AUDIO, priceMinor: 100, stock: 1 } as const;
    expect(eligibilityOf(mandate, { ...input, merchantTrustLevel: "untrusted" })).toEqual({
      eligible: false,
      reasonCode: "merchant_not_trusted",
    });
    expect(eligibilityOf(mandate, { ...input, merchantTrustLevel: "limited" }).reasonCode).toBe("merchant_not_trusted");
    expect(eligibilityOf({ ...mandate, minTrustLevel: "limited" }, { ...input, merchantTrustLevel: "limited" }).eligible).toBe(true);
    expect(eligibilityOf({ ...mandate, minTrustLevel: "limited" }, { ...input, merchantTrustLevel: "untrusted" }).reasonCode).toBe(
      "merchant_not_trusted",
    );
  });

  it("reports reasons in the order merchant_not_trusted, category_not_allowed, out_of_stock, over_budget", () => {
    const worst = { categoryId: BOOKS, priceMinor: 99_999, stock: 0, merchantTrustLevel: "untrusted" } as const;
    expect(eligibilityOf(mandate, worst).reasonCode).toBe("merchant_not_trusted");
    expect(eligibilityOf(mandate, { ...worst, merchantTrustLevel: "trusted" }).reasonCode).toBe("category_not_allowed");
    expect(eligibilityOf(mandate, { ...worst, merchantTrustLevel: "trusted", categoryId: AUDIO }).reasonCode).toBe("out_of_stock");
    expect(eligibilityOf(mandate, { ...worst, merchantTrustLevel: "trusted", categoryId: AUDIO, stock: 1 }).reasonCode).toBe("over_budget");
  });
});
