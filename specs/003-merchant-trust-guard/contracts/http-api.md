# HTTP API changes (additive, v1)

All changes are additive, and OpenAPI is regenerated with `yarn export:openapi`.

## `GET /v1/catalog/search` — `SearchResultResponse.items[]`

```jsonc
{
  "merchant": {
    "id": "…", "slug": "…", "name": "…",
    "trustLevel": "trusted" | "limited" | "untrusted",
    "verificationStatus": "verified" | "unverified",
    "deliveredOrderCount": 42,
    "disputeRateBp": 120
  },
  "priceAnomaly": { "flagged": true, "referencePriceMinor": 4200, "sampleSize": 3 },
  "eligibility": { "eligible": false, "reasonCode": "merchant_not_trusted" }
}
```

- `priceAnomaly.referencePriceMinor` is `null` and `sampleSize` is less than 3 when no reference exists.
- `eligibility.reasonCode` adds `merchant_not_trusted`. The order of precedence is `category_not_allowed`, then `merchant_not_trusted`, then `out_of_stock`, then `over_budget`. The anomaly is reported only through `priceAnomaly`, not through eligibility.

## `POST /v1/agents` — `CreateAgentDto`

The DTO adds an optional `minTrustLevel: "trusted" | "limited"`, which defaults to `trusted`. Any other value returns `400 VALIDATION_FAILED`.

The agent and mandate responses expose `minTrustLevel`.

## `POST /v1/checkout`

The endpoint adds the error `409 MERCHANT_NOT_TRUSTED`: "The merchant of this product does not meet the mandate's trust requirement." No payment is attempted. This applies to agent-initiated (mandate) checkouts only.

## Run log — `LogEntryResponse.data` (evaluation step)

```jsonc
{
  "evaluations": [{
    "productId": "…",
    "verdict": "kept" | "discarded" | "suspicious",
    "reasonCode": "merchant_not_trusted" | "price_anomaly" | "weaker_match" | "cheaper_offer_elsewhere" | "over_budget" | "category_not_allowed" | "out_of_stock" | null,
    "reason": "string",
    "trustLevel": "trusted" | "limited" | "untrusted",
    "priceAnomaly": { "flagged": false, "referencePriceMinor": null, "sampleSize": 2 },
    "descriptionFlagged": false
  }]
}
```

`RunResponse.fallbackReason` adds `suspicious_choice`.

## Contract tests

- `test/contract/catalog-search.contract.spec.ts`: trust and anomaly fields, plus the new reason code.
- `test/contract/checkout.contract.spec.ts`: `MERCHANT_NOT_TRUSTED` returns 409 with no order and no payment.
- `test/contract/agents.contract.spec.ts`: `minTrustLevel` default and validation.
- `test/contract/runs.contract.spec.ts`: evaluation data shape and `suspicious_choice`.
