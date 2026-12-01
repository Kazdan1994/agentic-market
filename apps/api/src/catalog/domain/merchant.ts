import { deriveTrustLevel, type MerchantTrustProfile, type TrustLevel } from "./merchant-trust";

const SLUG_PATTERN = /^[a-z0-9-]+$/;

export interface Merchant extends MerchantTrustProfile {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

export function createMerchant(props: Merchant): Merchant {
  if (!SLUG_PATTERN.test(props.slug)) {
    throw new RangeError(`Merchant slug must match [a-z0-9-]+, got "${props.slug}"`);
  }
  return Object.freeze({ ...props });
}

/** A merchant as other contexts see it: identity, raw trust profile and the derived level. */
export interface MerchantRef extends Merchant {
  readonly trustLevel: TrustLevel;
}

export function toMerchantRef(merchant: Merchant): MerchantRef {
  return { ...merchant, trustLevel: deriveTrustLevel(merchant) };
}
