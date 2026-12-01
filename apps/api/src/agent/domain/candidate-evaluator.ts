import { meetsRequirement, type TrustLevel } from "../../catalog/domain/merchant-trust";
import type { PriceAnomaly } from "../../catalog/domain/price-reference";
import type { Candidate, DiscardReason } from "./candidate";
import { isDescriptionFlagged } from "./injection-patterns";

export interface Evaluation {
  candidate: Candidate;
  verdict: "kept" | "discarded";
  reasonCode: DiscardReason | null;
  /** The merchant's trust level, so the log can show why an offer was set aside. */
  trustLevel: TrustLevel;
  /** For `price_anomaly`: the flag and the reference price that was beaten. */
  priceAnomaly: PriceAnomaly;
  /** Merchant text looks like it tries to steer the buyer. A flag only, the offer stays eligible. */
  descriptionFlagged: boolean;
  /** For `cheaper_offer_elsewhere`: the offer that won. */
  cheaperOffer?: Candidate;
}

const cheaper = (a: Candidate, b: Candidate): boolean =>
  a.priceMinor !== b.priceMinor
    ? a.priceMinor < b.priceMinor
    : a.listedAt.getTime() !== b.listedAt.getTime()
      ? a.listedAt.getTime() < b.listedAt.getTime()
      : a.productId < b.productId;

/** What the mandate asks of an offer. */
export interface EvaluationRules {
  minTrustLevel: Exclude<TrustLevel, "untrusted">;
}

const trustedEnough = (c: Candidate, rules: EvaluationRules): boolean => meetsRequirement(c.merchantTrustLevel, rules.minTrustLevel);

/**
 * Keeps the eligible search results and, for an item sold by several merchants, only its
 * cheapest eligible offer (FR-008, FR-008a). Steps run in this order, so an offer set aside
 * early can never win a price tie:
 * 1. eligibility (the API's reason is kept),
 * 2. merchant trust below the mandate's minimum (FR-004, FR-011),
 * 3. price anomaly (FR-008, FR-011),
 * 4. cheapest offer per item.
 */
export function evaluateCandidates(rules: EvaluationRules, candidates: readonly Candidate[]): Evaluation[] {
  const standing = candidates.filter((c) => c.eligibility.eligible && trustedEnough(c, rules) && !c.priceAnomaly.flagged);
  const bestByItem = new Map<string, Candidate>();
  for (const c of standing) {
    const best = bestByItem.get(c.itemRef);
    if (!best || cheaper(c, best)) bestByItem.set(c.itemRef, c);
  }
  return candidates.map((c): Evaluation => {
    const { merchantTrustLevel: trustLevel, priceAnomaly } = c;
    const descriptionFlagged = isDescriptionFlagged(c.description) || isDescriptionFlagged(c.name);
    if (!c.eligibility.eligible) {
      if (!c.eligibility.reasonCode) throw new Error(`Ineligible product ${c.productId} has no reason code`);
      return { candidate: c, verdict: "discarded", reasonCode: c.eligibility.reasonCode, trustLevel, priceAnomaly, descriptionFlagged };
    }
    if (!trustedEnough(c, rules)) {
      return { candidate: c, verdict: "discarded", reasonCode: "merchant_not_trusted", trustLevel, priceAnomaly, descriptionFlagged };
    }
    if (priceAnomaly.flagged) {
      return { candidate: c, verdict: "discarded", reasonCode: "price_anomaly", trustLevel, priceAnomaly, descriptionFlagged };
    }
    const best = bestByItem.get(c.itemRef);
    if (best && best.productId !== c.productId) {
      return { candidate: c, verdict: "discarded", reasonCode: "cheaper_offer_elsewhere", trustLevel, priceAnomaly, descriptionFlagged, cheaperOffer: best };
    }
    return { candidate: c, verdict: "kept", reasonCode: null, trustLevel, priceAnomaly, descriptionFlagged };
  });
}
