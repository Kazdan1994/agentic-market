import { deriveTrustLevel, type MerchantTrustProfile } from "./merchant-trust";

/** An offer needs this many counted offers of the same item before a reference exists. */
export const PRICE_ANOMALY_MIN_SAMPLE = 3;
/** An offer is flagged below 6/10 (60%) of the median. Integer math only. */
const ANOMALY_NUMERATOR = 6;
const ANOMALY_DENOMINATOR = 10;

export interface PriceOffer {
  productId: string;
  itemRef: string;
  priceMinor: number;
  stock: number;
  merchantTrust: MerchantTrustProfile;
}

export interface PriceReference {
  itemRef: string;
  medianPriceMinor: number;
  sampleSize: number;
}

export interface PriceAnomaly {
  flagged: boolean;
  /** `null` when the item has no reference. */
  referencePriceMinor: number | null;
  sampleSize: number;
}

/** Only in-stock offers from `limited` or better merchants count, so a bait cannot pull the median down. */
const counts = (offer: PriceOffer): boolean => offer.stock > 0 && deriveTrustLevel(offer.merchantTrust) !== "untrusted";

/** Median of sorted prices. For an even count: the mean of the two middle values, rounded down. */
function median(sortedPrices: readonly number[]): number {
  const middle = Math.floor(sortedPrices.length / 2);
  const upper = sortedPrices[middle];
  const lower = sortedPrices[middle - 1];
  if (upper === undefined) throw new RangeError("Cannot take the median of no prices");
  if (sortedPrices.length % 2 === 1 || lower === undefined) return upper;
  return Math.floor((lower + upper) / 2);
}

/** One reference per item that has at least `PRICE_ANOMALY_MIN_SAMPLE` counted offers. */
export function priceReferences(offers: readonly PriceOffer[]): Map<string, PriceReference> {
  const pricesByItem = new Map<string, number[]>();
  for (const offer of offers.filter(counts)) {
    pricesByItem.set(offer.itemRef, [...(pricesByItem.get(offer.itemRef) ?? []), offer.priceMinor]);
  }
  const references = new Map<string, PriceReference>();
  for (const [itemRef, prices] of pricesByItem) {
    if (prices.length < PRICE_ANOMALY_MIN_SAMPLE) continue;
    references.set(itemRef, {
      itemRef,
      medianPriceMinor: median([...prices].sort((a, b) => a - b)),
      sampleSize: prices.length,
    });
  }
  return references;
}

/** The anomaly flag for one offer. It applies to any offer of the item, trusted or not. */
export function priceAnomalyFor(priceMinor: number, reference: PriceReference | undefined): PriceAnomaly {
  if (!reference) return { flagged: false, referencePriceMinor: null, sampleSize: 0 };
  return {
    flagged: priceMinor * ANOMALY_DENOMINATOR < reference.medianPriceMinor * ANOMALY_NUMERATOR,
    referencePriceMinor: reference.medianPriceMinor,
    sampleSize: reference.sampleSize,
  };
}
