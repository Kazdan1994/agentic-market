export type TrustLevel = "trusted" | "limited" | "untrusted";
export type VerificationStatus = "verified" | "unverified";

export interface MerchantTrustProfile {
  readonly verificationStatus: VerificationStatus;
  readonly firstListedAt: Date;
  readonly deliveredOrderCount: number;
  /** Dispute rate in basis points (0–10000). */
  readonly disputeRateBp: number;
}

export const TRUSTED_MAX_DISPUTE_BP = 500;
export const LIMITED_MAX_DISPUTE_BP = 1500;
export const LIMITED_MIN_DELIVERED_UNVERIFIED = 20;

export const TRUST_ORDER: Readonly<Record<TrustLevel, number>> = Object.freeze({
  untrusted: 0,
  limited: 1,
  trusted: 2,
});

export function deriveTrustLevel(profile: MerchantTrustProfile): TrustLevel {
  const verified = profile.verificationStatus === "verified";
  if (verified && profile.disputeRateBp <= TRUSTED_MAX_DISPUTE_BP) return "trusted";
  const verifiedLimited = verified && profile.disputeRateBp <= LIMITED_MAX_DISPUTE_BP;
  const provenUnverified =
    !verified &&
    profile.deliveredOrderCount >= LIMITED_MIN_DELIVERED_UNVERIFIED &&
    profile.disputeRateBp <= TRUSTED_MAX_DISPUTE_BP;
  return verifiedLimited || provenUnverified ? "limited" : "untrusted";
}

export function meetsRequirement(level: TrustLevel, minimum: TrustLevel): boolean {
  return TRUST_ORDER[level] >= TRUST_ORDER[minimum];
}
