import type { IneligibilityReason } from "../../catalog/domain/eligibility";
import type { TrustLevel, VerificationStatus } from "../../catalog/domain/merchant-trust";
import type { PriceAnomaly } from "../../catalog/domain/price-reference";

/** Verified facts about the merchant, as the catalog reports them. */
export interface MerchantFacts {
  verificationStatus: VerificationStatus;
  deliveredOrderCount: number;
  disputeRateBp: number;
}

/** A search result as the agent reads it from the public API (research R8). */
export interface Candidate {
  productId: string;
  itemRef: string;
  name: string;
  description: string;
  categoryName: string;
  merchantName: string;
  merchantTrustLevel: TrustLevel;
  merchantFacts: MerchantFacts;
  priceMinor: number;
  currency: string;
  listedAt: Date;
  eligibility: { eligible: boolean; reasonCode: IneligibilityReason | null };
  priceAnomaly: PriceAnomaly;
}

export type DiscardReason = IneligibilityReason | "price_anomaly" | "weaker_match" | "cheaper_offer_elsewhere";
