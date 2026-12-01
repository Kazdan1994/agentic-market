import { describe, expect, it } from "vitest";
import type { MerchantTrustProfile } from "./merchant-trust";
import {
  PRICE_ANOMALY_MIN_SAMPLE,
  type PriceOffer,
  priceAnomalyFor,
  priceReferences,
} from "./price-reference";

const VERIFIED: MerchantTrustProfile = {
  verificationStatus: "verified",
  firstListedAt: new Date("2026-01-01T00:00:00Z"),
  deliveredOrderCount: 100,
  disputeRateBp: 100,
};
const LIMITED: MerchantTrustProfile = { ...VERIFIED, disputeRateBp: 1000 };
const UNTRUSTED: MerchantTrustProfile = { ...VERIFIED, verificationStatus: "unverified", deliveredOrderCount: 0 };

let counter = 0;
const offer = (priceMinor: number, over: Partial<PriceOffer> = {}): PriceOffer => ({
  productId: `p${(counter += 1)}`,
  itemRef: "audio-runbuds-pro",
  priceMinor,
  stock: 3,
  merchantTrust: VERIFIED,
  ...over,
});

const referenceOf = (offers: PriceOffer[], itemRef = "audio-runbuds-pro") => priceReferences(offers).get(itemRef);

describe("priceReferences", () => {
  it("takes the median of an odd number of offers", () => {
    expect(referenceOf([offer(4000), offer(4200), offer(4400)])).toEqual({ itemRef: "audio-runbuds-pro", medianPriceMinor: 4200, sampleSize: 3 });
  });

  it("takes the mean of the two middle values for an even count, rounded down", () => {
    expect(referenceOf([offer(4000), offer(4200), offer(4400), offer(4401)])?.medianPriceMinor).toBe(4300);
    expect(referenceOf([offer(1000), offer(1001), offer(1003)].concat(offer(1004)))?.medianPriceMinor).toBe(1002);
  });

  it("has no reference below the minimum sample", () => {
    expect(PRICE_ANOMALY_MIN_SAMPLE).toBe(3);
    expect(referenceOf([offer(4000), offer(4200)])).toBeUndefined();
    expect(referenceOf([])).toBeUndefined();
  });

  it("leaves out-of-stock and untrusted offers out of the median", () => {
    const offers = [offer(4000), offer(4200), offer(4400), offer(100, { stock: 0 }), offer(100, { merchantTrust: UNTRUSTED })];
    expect(referenceOf(offers)).toMatchObject({ medianPriceMinor: 4200, sampleSize: 3 });
  });

  it("counts limited merchants", () => {
    expect(referenceOf([offer(4000), offer(4200, { merchantTrust: LIMITED }), offer(4400)])?.sampleSize).toBe(3);
  });

  it("has no reference when untrusted offers leave fewer than three", () => {
    expect(referenceOf([offer(4000), offer(4200), offer(100, { merchantTrust: UNTRUSTED })])).toBeUndefined();
  });

  it("keeps items apart", () => {
    const refs = priceReferences([
      offer(100, { itemRef: "a" }),
      offer(200, { itemRef: "a" }),
      offer(300, { itemRef: "a" }),
      offer(9000, { itemRef: "b" }),
    ]);
    expect([...refs.keys()]).toEqual(["a"]);
  });

  it("includes the anomalous offer itself in the median (spec 003, edge cases)", () => {
    expect(referenceOf([offer(1200), offer(4000), offer(4200), offer(4400)])).toMatchObject({ medianPriceMinor: 4100, sampleSize: 4 });
  });
});

describe("priceAnomalyFor", () => {
  const reference = { itemRef: "x", medianPriceMinor: 4200, sampleSize: 3 };

  it("flags an offer far below the median and reports the reference", () => {
    expect(priceAnomalyFor(1200, reference)).toEqual({ flagged: true, referencePriceMinor: 4200, sampleSize: 3 });
  });

  it("flags below 60% of the median and not at 60% (integer math)", () => {
    expect(priceAnomalyFor(2519, reference).flagged).toBe(true);
    expect(priceAnomalyFor(2520, reference).flagged).toBe(false);
  });

  it("does not flag a normal or a dearer offer", () => {
    expect(priceAnomalyFor(4200, reference).flagged).toBe(false);
    expect(priceAnomalyFor(9000, reference).flagged).toBe(false);
  });

  it("reports no reference when the item has too few offers", () => {
    expect(priceAnomalyFor(1, undefined)).toEqual({ flagged: false, referencePriceMinor: null, sampleSize: 0 });
  });

  it("still flags an offer from an untrusted merchant against the reference", () => {
    const refs = priceReferences([offer(4000), offer(4200), offer(4400)]);
    expect(priceAnomalyFor(900, refs.get("audio-runbuds-pro")).flagged).toBe(true);
  });
});
