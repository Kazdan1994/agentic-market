# Implementation Plan: Merchant Trust Guard

**Branch**: `003-merchant-trust-guard` | **Date**: 2026-11-30 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/003-merchant-trust-guard/spec.md`

## Summary

Stop shopping agents from buying bait offers. Each merchant gets a stored trust profile, and a pure domain function derives a trust level from it: `trusted`, `limited` or `untrusted`. Each mandate carries a minimum trust level, `trusted` by default. Offers below that level are dropped in three places: the agent's candidate evaluation, the catalog search hint, and checkout. Checkout refuses with `MERCHANT_NOT_TRUSTED`. Price anomalies are computed per `item_ref` against the median price of in-stock offers from merchants at `limited` or above, and flagged offers are dropped before selection. The AI answer schema gets a `suspicious` verdict. If the AI picks an offer it also flags, the choice is rejected and the rule-based selector runs on what remains. Merchant text goes to the model inside a fenced, truncated "untrusted" block, separate from verified facts. A fixed regex list flags injection attempts in the log.

## Technical Context

**Language/Version**: TypeScript (strict), Node per `.nvmrc`

**Primary Dependencies**: NestJS + `@nestjs/cqrs`, TypeORM, zod (AI answer schema), Vite + React (web). No new dependency.

**Storage**: PostgreSQL. One migration (`0009-merchant-trust-guard.ts`) adds merchant trust columns, `mandates.min_trust_level`, and a new `run_fallback_reason` enum value.

**Testing**: vitest (`unit` = `*.spec.ts` beside source; `integration` and `contract` under `apps/api/test/`). Web: `*.test.tsx`.

**Target Platform**: Local Docker Compose stack, with optional host Ollama.

**Project Type**: Web service + web app (modular monolith).

**Performance Goals**: The price-reference lookup adds one query per search or run (grouped by `item_ref`). No measurable change in run latency is expected.

**Constraints**: Money is in integer minor units. The dispute rate is stored as integer basis points (no float). Refusals are typed and never clamped (Principle IV).

**Scale/Scope**: Demo catalog (tens of merchants, hundreds of products).

## Constitution Check

*Pre-design and post-design: PASS.*

| Principle | Check | Status |
|---|---|---|
| I. Hexagonal/CQRS | Trust derivation, median, anomaly, injection patterns and suspicious-choice rule are pure domain functions. Persistence changes stay in the TypeORM entities and mappers. The agent reads trust through the store HTTP API and does not reach into `catalog`. Checkout reads the trust level already derived on the `lockProduct` record and never calls `deriveTrustLevel`. Mandates define their own `MinTrustLevel`. See Complexity Tracking for the existing `ProductRecord` import. | PASS (with tracked deviation) |
| II. Test-first | Each slice starts with failing unit tests (domain), handler tests (in-memory ports), Postgres integration tests (migration and repository), and contract tests (new fields, `MERCHANT_NOT_TRUSTED`). | PASS |
| III. API-first | New fields in the search, run-log and agent-creation DTOs regenerate OpenAPI. The changes are additive, so no version bump. The admin command uses the CLI, not HTTP, so the UI gets no private endpoint. | PASS |
| IV. Security & money | Checkout rechecks trust under the product lock and refuses with a typed error. Discards and rejections go to the append-only audit log. Admin trust edits are audited with `actorType: "system"`. | PASS |
| V. Observability | Audit events carry the correlation ID. Run log entries carry the trust level and anomaly data. | PASS |
| VI. Simplicity | Thresholds are constants. No rules engine. The admin path is a script, not a role system. The work is split into 7 slices under the PR ceiling. | PASS |

## Project Structure

### Documentation (this feature)

```text
specs/003-merchant-trust-guard/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── http-api.md
│   └── ai-selection.md
└── tasks.md   (/speckit-tasks)
```

### Source Code (touched areas)

```text
apps/api/src/
├── catalog/
│   ├── domain/merchant.ts                 # + trust profile
│   ├── domain/merchant-trust.ts           # NEW deriveTrustLevel(), TRUST_ORDER
│   ├── domain/price-reference.ts          # NEW median + anomaly (60%, ≥3)
│   ├── domain/eligibility.ts              # + "merchant_not_trusted"
│   ├── domain/product-repository.ts       # MerchantRef + trust; offersForItems()
│   ├── application/product-view.ts        # trust + priceAnomaly in view
│   ├── application/set-merchant-trust.handler.ts   # NEW admin command
│   └── infrastructure/{catalog.entities,typeorm-product-repository}.ts, http/catalog.dto.ts
├── mandates/
│   ├── domain/mandate.ts                  # + minTrustLevel
│   ├── domain/mandate-policy.ts           # + MERCHANT_NOT_TRUSTED
│   └── infrastructure/{mandate.entity,mandate.mapper}.ts, http/create-agent.dto.ts
├── checkout/application/checkout.handler.ts        # pass merchant trust to policy
├── agent/
│   ├── domain/candidate.ts                # + merchantTrustLevel, priceAnomaly, descriptionFlagged
│   ├── domain/candidate-evaluator.ts      # trust/anomaly discards first
│   ├── domain/injection-patterns.ts       # NEW fixed regex list
│   ├── domain/suspicious-choice.ts        # NEW rejection rule
│   ├── application/selection.service.ts   # suspicious → rules fallback
│   └── infrastructure/ai/{prompt,ai-selection.schema}.ts
├── shared/audit/audit-log.ts              # + 3 event types
├── shared/errors/error-codes.ts           # + MERCHANT_NOT_TRUSTED (409)
└── database/migrations/0009-merchant-trust-guard.ts, seed/seed-catalog.ts
scripts/set-merchant-trust.ts              # NEW CLI entry (yarn merchant:trust)
apps/web/src/features/runs/{run-labels.ts, DecisionLog/DecisionLog.tsx}
apps/web/src/features/catalog/...          # trust/anomaly badge on search results
```

**Structure Decision**: Use the existing bounded contexts. Trust belongs to `catalog`, because the merchant lives there. Mandates reference only the level (an enum value). The agent consumes trust as data from the store API.

## Delivery Slices (stacked PRs)

1. **Merchant trust profile**: migration (merchant columns), domain `deriveTrustLevel`, entity and mapper, seed update. Every seeded merchant that the demo needs is marked verified.
2. **Admin command**: `SetMerchantTrust` handler, CLI script, audit event `merchant.trust.updated`.
3. **Mandate requirement and checkout refusal**: `min_trust_level` column, DTO field, `MandatePolicy` rule, error code, contract test (US1-AS3, SC-005).
4. **Catalog hints**: `merchant_not_trusted` eligibility reason, price reference and anomaly in search results (US1-AS4, US2-AS3).
5. **Agent evaluation**: trust and anomaly discards in `evaluateCandidates` (both paths), run-log data, audit events (US1, US2, FR-011, FR-013, FR-014).
6. **Suspicious verdict and untrusted text**: schema `suspicious`, rejection plus rules fallback, fenced prompt, truncation, injection flag (US3, US4).
7. **Web**: labels and badges in DecisionLog and catalog results (SC-004).

Each slice compiles and passes the gate on its own. Slices 1 and 2 have no effect on behavior until slice 3 lands.

## Complexity Tracking

| Deviation | Why | Simpler alternative rejected |
|---|---|---|
| `checkout` port types `ProductRecord` from `catalog/domain` (pre-existing) | Lock and read in one transaction | A separate query breaks the lock (R6) |
