import type { MerchantRef } from "./merchant";
import type { MerchantTrustProfile } from "./merchant-trust";
import type { PriceOffer } from "./price-reference";
import type { Product } from "./product";

export type { MerchantRef };

export interface CategoryRef {
  id: string;
  slug: string;
  name: string;
}

/** A product with its merchant and category, as agents see it (FR-025b). */
export interface ProductRecord {
  product: Product;
  merchant: MerchantRef;
  category: CategoryRef;
}

export interface ProductSearchOptions {
  categorySlug?: string;
  limit: number;
}

/** Fields an operator can change on a merchant trust profile. */
export type MerchantTrustPatch = Partial<Pick<MerchantTrustProfile, "verificationStatus" | "deliveredOrderCount" | "disputeRateBp">>;

export interface MerchantTrustUpdate {
  merchantId: string;
  before: MerchantTrustProfile;
  after: MerchantTrustProfile;
}

export interface ProductRepository {
  /** Ranked by `rankByRelevance`; products with no matching word are left out. */
  search(query: string, options: ProductSearchOptions): Promise<ProductRecord[]>;
  findById(productId: string): Promise<ProductRecord | null>;
  /** Every offer of the given items, whatever the search page shows. One grouped query. */
  offersForItems(itemRefs: readonly string[]): Promise<PriceOffer[]>;
  /** Applies the patch in one transaction. Returns null when no merchant has this slug. */
  updateMerchantTrust(merchantSlug: string, patch: MerchantTrustPatch): Promise<MerchantTrustUpdate | null>;
}

export const PRODUCT_REPOSITORY = Symbol("ProductRepository");
