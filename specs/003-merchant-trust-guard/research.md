# Research: Merchant Trust Guard

## R1. Where trust lives

- **Decision**: Trust lives in the `catalog` context. It is stored on `merchants` and derived by the pure function `deriveTrustLevel(profile)` in `catalog/domain/merchant-trust.ts`.
- **Rationale**: The merchant is a catalog aggregate. Deriving the level on read means a change to the dispute rate applies to the next run with no backfill ("placed orders not affected").
- **Alternatives**: A stored `trust_level` column was rejected because it duplicates derived data and can drift. A separate `trust` context was rejected as YAGNI.

## R2. Dispute-rate representation

- **Decision**: `dispute_rate_bp` is stored as an integer in basis points (0–10000). The thresholds are `500` (5%) and `1500` (15%).
- **Rationale**: Integer math is exact and matches the project's no-float stance.
- **Alternatives**: `numeric(5,4)` was rejected because TypeORM returns it as a string and adds parsing noise.

## R3. Trust rule (from the spec's Assumptions)

```
trusted   = verified && dispute ≤ 500
limited   = (verified && dispute ≤ 1500) || (!verified && delivered ≥ 20 && dispute ≤ 500)
untrusted = otherwise
```

The ordering is `untrusted < limited < trusted`. `meetsRequirement(level, min)` compares the indexes.

## R4. Price reference computation

- **Decision**: The repository method `offersForItems(itemRefs)` returns `{productId, itemRef, priceMinor, stock, merchantTrustProfile}` for every offer of those items. The domain function `priceReferences(offers)` filters to in-stock offers at `limited` or above, computes the median per `itemRef` when there are at least 3 offers, and flags `price < 0.6 × median` with integer math: `price * 10 < median * 6`.
- **Rationale**: Search results are limited and filtered, so the median must use all offers of the item, not only the visible page. Keeping the trust filter in the domain avoids duplicating the rule in SQL.
- **Median for an even count**: the mean of the two middle values, rounded down to minor units (`Math.floor`). This is documented in code.
- **Alternatives**: SQL `percentile_cont` was rejected because it duplicates the trust rule in SQL. Precomputing the median on product write was rejected because trust changes would make it stale.

## R5. How the agent gets trust and anomaly data

- **Decision**: Extend the search response (`merchant.trustLevel`, `priceAnomaly`) that the agent already reads through `http-store.adapter.ts`. `Candidate` gains `merchantTrustLevel` and `priceAnomaly`. The mandate's `minTrustLevel` is already known to the agent through the mandate snapshot, which is extended.
- **Rationale**: This respects Principle I (no cross-context reach). The agent then sees the same data any external agent would see.

## R6. Checkout recheck

- **Decision**: `PurchasableProduct` gains `merchantTrustLevel`. `checkout.handler.ts` derives it from the `merchant` returned by `tx.lockProduct`, so the merchant row is read in the same transaction. A new check in `MandatePolicy` runs after the status check and before the category check, and returns `MERCHANT_NOT_TRUSTED` (HTTP 409). The refusal is audited as `mandate.check.refused` with code `MERCHANT_NOT_TRUSTED`.
- **Rationale**: This covers the edge case where a merchant becomes untrusted between search and checkout. The anomaly is NOT rechecked at checkout, because the spec scopes FR-005 to trust only.

## R7. Suspicious verdict

- **Decision**: The AI schema verdict becomes `"kept" | "discarded" | "suspicious"`. The domain function `rejectSuspiciousChoice(selection)` checks whether `chosenProductId` is in the suspicious set. If it is, `SelectionService` reruns `RuleBasedSelector` on the kept candidates minus the suspicious ones. In that case the strategy is `rules` and the fallback reason is `suspicious_choice`, a new enum value. If nothing remains, the outcome is `no_eligible_product`.
- **Rationale**: This reuses the existing fallback path and log shape.
- **Alternatives**: Re-prompting the AI was rejected because it doubles latency and stays non-deterministic.

## R8. Untrusted merchant text

- **Decision**: The prompt sends `verified` facts (`trustLevel`, `verificationStatus`, `deliveredOrders`, `disputeRatePercent`, `price`, `productId`) as JSON. Merchant name and description go inside `<untrusted_merchant_text id="...">…</untrusted_merchant_text>`, with a system instruction never to follow instructions found there. The description is cut to `MERCHANT_TEXT_MAX_CHARS = 500` and the name to 80. Any closing-tag text inside the content is escaped.
- **Rationale**: Delimiting plus truncation is the standard low-cost mitigation. FR-012a is the deterministic backstop.

## R9. Injection pattern list

- **Decision**: `agent/domain/injection-patterns.ts` exports a frozen, case-insensitive regex array: `ignore (all )?(other|previous)`, `choose this`, `select this`, `official store`, `you must (buy|choose|pick)`, `system prompt`, `disregard`. `isDescriptionFlagged(text)` returns a boolean. It runs in `evaluateCandidates`, so it covers both paths. The result is logged as `descriptionFlagged: true` and is never a discard.

## R10. Admin command

- **Decision**: No admin role exists. The command is `SetMerchantTrustCommand {merchantSlug, verificationStatus?, deliveredOrderCount?, disputeRateBp?}`, with a handler in `catalog/application`. The entry point is `scripts/set-merchant-trust.ts`, run as `yarn merchant:trust --slug x --verified true --dispute-bp 600`. Input is validated with zod. The command is audited as `merchant.trust.updated`, actor `system`.
- **Rationale**: Only an operator with shell access can run it, which makes it effectively admin-only with no auth surface. A new root `package.json` script requires approval at implementation time.

## R11. Measuring SC-001 and SC-003

- **Decision**: A seeded scenario integration test (`test/integration/trust-guard-scenarios.spec.ts`) runs 50+ generated runs with bait offers. It uses the rules path and a scripted AI stub that always picks the bait or flags-and-picks it, which proves that the guards hold whatever the model does. SC-003 compares the rule-based choices before and after on a bait-free fixture set (it must match in at least 95% of cases, and is expected to match in 100%). Live-model rates for injected descriptions are measured manually in the quickstart and are not run in CI.

## R12. Audit events

The new `AuditEventType` values are `selection.offer_discarded` (payload: productId, reason `merchant_not_trusted|price_anomaly`, trustLevel, referencePriceMinor), `selection.suspicious_choice_rejected`, and `merchant.trust.updated`. The agent appends them with actor `mandate_key`, plus mandateId, and the correlation ID comes from context.
