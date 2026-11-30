# Data Model: Merchant Trust Guard

## Merchant (catalog) — extended

| Field | Column | Type | Rule |
|---|---|---|---|
| verificationStatus | `verification_status` | enum `merchant_verification` (`verified`,`unverified`) | default `unverified` |
| firstListedAt | `first_listed_at` | timestamptz | backfilled with `min(products.listed_at)` or `now()` |
| deliveredOrderCount | `delivered_order_count` | int ≥ 0 | default 0. Set only by seed or admin |
| disputeRateBp | `dispute_rate_bp` | int 0–10000 | default 0. Set only by seed or admin |

**Derived** `trustLevel: "trusted" | "limited" | "untrusted"` comes from `deriveTrustLevel()` and is never stored (research R3).

`MerchantRef` in `product-repository.ts` gains `trustLevel` plus the raw profile fields, which the agent prompt needs as verified facts.

## Mandate (mandates) — extended

| Field | Column | Type | Rule |
|---|---|---|---|
| minTrustLevel | `min_trust_level` | enum `min_trust_level` (`trusted`,`limited`) | default `trusted`. Existing rows migrate to `trusted`. `untrusted` is not a valid value (FR-003) |

## Price reference (value object, catalog domain, not stored)

`{ itemRef, medianPriceMinor, sampleSize }` exists only when `sampleSize ≥ 3`. Inputs are in-stock offers whose merchant trust is `limited` or above.

`PriceAnomaly = { flagged: boolean, referencePriceMinor: number | null, sampleSize: number }`. An offer is flagged when `priceMinor * 10 < medianPriceMinor * 6`. The flag applies to any offer of the item, including an untrusted one.

## Candidate (agent domain) — extended

Adds `merchantTrustLevel`, `merchantFacts {verificationStatus, deliveredOrderCount, disputeRateBp}`, `priceAnomaly`, and `descriptionFlagged` (computed in the evaluator).

## Offer evaluation

`Evaluation.verdict`: `"kept" | "discarded" | "suspicious"`.

`DiscardReason` adds `merchant_not_trusted` and `price_anomaly`.

Evaluator order:
1. Eligibility (existing).
2. Trust below the mandate's minimum → `merchant_not_trusted`.
3. Anomaly → `price_anomaly`.
4. Cheapest per item among the rest (existing).

Running steps 2 and 3 before step 4 means a flagged offer can never win a price tie (FR-011).

The run log `evaluation` entry's `data` adds `trustLevel`, `priceAnomaly`, and `descriptionFlagged`.

## Agent run — extended enums

`FallbackReason` adds `suspicious_choice`, in the Postgres enum `run_fallback_reason`.

## State transitions

Merchant trust changes only through seed data or `SetMerchantTrustCommand`. A change affects later runs and checkouts only. Orders already placed are immutable.

Run selection:
`AI answer → chosen ∈ suspicious? → yes: rules on (kept \ suspicious) → empty? no_eligible_product`.

## Migration `0009-merchant-trust-guard`

1. Create the enums `merchant_verification` and `min_trust_level`.
2. Add the 4 merchant columns. Backfill `first_listed_at`.
3. Add `mandates.min_trust_level` (default `trusted`).
4. Run `ALTER TYPE run_fallback_reason ADD VALUE 'suspicious_choice'`.

The down migration drops the columns and enums. An enum value cannot be removed, so the down migration recreates the type.
