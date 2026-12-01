---

description: "Task list for spec 004: Third-Party Agent Access (MCP)"
---

# Tasks: Third-Party Agent Access (MCP)

**Input**: Design documents from `/specs/004-mcp-agent-access/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/mcp-tools.md, contracts/http-endpoints.md, quickstart.md

**Tests**: Included. Constitution Principle II (test-first) requires failing tests before code in each slice.

**Organization**: Tasks are grouped by user story. The `Slice` note on each phase maps to the stacked PR cut in plan.md.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1, US2 or US3 from spec.md
- API root: `apps/api/src/`. API tests: `apps/api/test/contract/`, `apps/api/test/integration/`, unit specs next to the source file.
- Web root: `apps/web/src/`.

## Gates (from plan.md open questions)

All gates approved by the user on 2026-12-01.

- G1: new dependency `@modelcontextprotocol/sdk` 1.32.2 (T021).
- G2: new folder `apps/api/src/mcp/` (T024).
- G3: new web route `/agents/:agentId` (T041).
- G4: `apps/api/package.json` edit for the `mcp-demo` script (T030).
- G5: branch `004-mcp-agent-access` from `main` (T001).

---

## Phase 1: Setup

**Purpose**: branch and baseline.

- [X] T001 Create branch `004-mcp-agent-access` from `main` (gate G5). Do not stage `apps/api/.vitest/`.
- [X] T002 Run baseline `npm run typecheck -w apps/api && npm run test -w apps/api` and `npm run typecheck -w apps/web && npm run test -w apps/web`. Record the output. If the baseline is red, stop and report it as pre-existing breakage.

---

## Phase 2: Foundational (Slice 1: key storage)

**Purpose**: `last_used_at`, the key repository port and adapter, and the guard touch. US1 and US2 need these.

- [X] T003 [P] Write failing unit tests for `MandateKey.lastUsedAt` (`Date | null`, default `null`) and for idempotent revoke ("A revoked key stays revoked") in `apps/api/src/mandates/domain/mandate-key.spec.ts`
- [X] T004 [P] Write failing integration test for the key repository in `apps/api/test/integration/mandate-key-repository.spec.ts`: `listExternal` returns external keys only, newest first; `createExternal` refuses the 6th active external key; `revoke` sets `revoked_at` and is idempotent; `touch` sets `last_used_at`
- [X] T005 Create migration `apps/api/src/database/migrations/0010-mandate-key-last-used.ts`: add `mandate_keys.last_used_at timestamptz NULL`; add index `mandate_keys_active_external_idx ON mandate_keys (mandate_id) WHERE kind = 'external' AND revoked_at IS NULL`. Register it in `apps/api/src/database/migrations/index.ts`
- [X] T006 Add `lastUsedAt: Date | null` to `MandateKey` in `apps/api/src/mandates/domain/mandate-key.ts` and to the column map in `apps/api/src/mandates/infrastructure/mandate-key.entity.ts`
- [X] T007 Create port `MandateKeyRepository` in `apps/api/src/mandates/domain/mandate-key-repository.ts` with `listExternal(mandateId)`, `createExternal(mandateId, key)`, `revoke(keyId, at)`, `touch(keyId, at)`
- [X] T008 Implement `TypeormMandateKeyRepository` in `apps/api/src/mandates/infrastructure/typeorm-mandate-key-repository.ts`. `createExternal` locks the mandate row with `SELECT ... FOR UPDATE`, counts external keys with `revoked_at IS NULL`, and refuses at 5 with `INVALID_REQUEST`, `details: { reason: "KEY_LIMIT_REACHED", limit: 5 }`. Built-in keys are not counted. Bind the port in `apps/api/src/mandates/mandates.module.ts`
- [X] T009 In `apps/api/src/mandates/infrastructure/http/mandate-key.guard.ts`, call `MandateKeyRepository.touch(keyId, now)` after a successful key match. Keep the identical `UNAUTHORIZED` answer for missing, unknown and revoked keys. Extend `apps/api/test/contract/mandate-key-auth.contract.spec.ts` to assert `last_used_at` is set after a valid call
- [X] T010 Checkpoint: T003, T004 and the auth contract test pass; `tsc --noEmit` clean for `apps/api`

**Checkpoint**: slice 1 is safe alone. No behavior change except `last_used_at`.

---

## Phase 3: User Story 1 - Create and revoke an access key (P1) (Slice 2) MVP

**Goal**: a signed-in user creates, lists and revokes outside-agent keys for an own mandate.

**Independent Test**: create a key (secret shown once), list it (hint only), revoke it, then call `GET /v1/mandate` with the revoked key and get 401 `UNAUTHORIZED`.

### Tests for User Story 1

- [X] T011 [P] [US1] Write failing handler tests with in-memory ports in `apps/api/src/mandates/application/create-mandate-key.handler.spec.ts`: refuses non-active mandate with `MANDATE_NOT_ACTIVE` and `details.status`; refuses 6th key with `KEY_LIMIT_REACHED`; returns `secret` starting `amk_`; writes audit `mandate_key.created` with key id and hint, never the secret
- [X] T012 [P] [US1] Write failing handler tests in `apps/api/src/mandates/application/revoke-mandate-key.handler.spec.ts`: sets `revokedAt`; idempotent; `NOT_FOUND` if the key is not an external key of this mandate; writes audit `mandate_key.revoked`
- [X] T013 [P] [US1] Write failing contract test `apps/api/test/contract/mandate-keys.contract.spec.ts` for `GET/POST /v1/mandates/{mandateId}/keys` and `POST .../keys/{keyId}/revoke`: 201 shape `{ id, hint, label, createdAt, lastUsedAt, revokedAt, secret }`; list omits `secret` and built-in keys, newest first; `label` must be 1..60 chars; 409 `MANDATE_NOT_ACTIVE`; 422 `INVALID_REQUEST` `{ reason: "KEY_LIMIT_REACHED", limit: 5 }`; user B gets 404 `NOT_FOUND` on user A's mandate (same as a missing mandate); revoked key gets 401 on next request; no response or log line holds the full secret except the 201 body

### Implementation for User Story 1

- [X] T014 [P] [US1] Implement `CreateMandateKeyCommand` and handler in `apps/api/src/mandates/application/create-mandate-key.handler.ts`. Use `MandateKeySecrets.generateExternal()`. Store only the SHA-256 hash (FR-013)
- [X] T015 [P] [US1] Implement `RevokeMandateKeyCommand` and handler in `apps/api/src/mandates/application/revoke-mandate-key.handler.ts`
- [X] T016 [P] [US1] Implement `ListMandateKeysQuery` and handler in `apps/api/src/mandates/application/list-mandate-keys.handler.ts`. Return external keys only, newest first
- [X] T017 [US1] Implement `MandateKeysController` in `apps/api/src/mandates/infrastructure/http/mandate-keys.controller.ts` with `UserAuthGuard`. Load the mandate through its agent and compare `user_id`. Return 404 `NOT_FOUND` for a missing mandate and for another user's mandate. Add zod/DTO for body `{ label?: string (1..60) }` and OpenAPI decorators (`listMandateKeys`, `createMandateKey`, `revokeMandateKey`)
- [X] T018 [US1] Register the three handlers and the controller in `apps/api/src/mandates/mandates.module.ts`
- [X] T019 [US1] Checkpoint: T011 to T013 pass; `tsc --noEmit` clean; `npm run export:openapi -w apps/api` shows the three operations with `lastUsedAt`

**Checkpoint**: US1 API works with curl. UI comes in Phase 6.

---

## Phase 4: User Story 2 - Outside agent shops through MCP (P1) (Slices 4 and 5)

**Goal**: `POST /mcp` exposes 4 tools that dispatch existing CQRS handlers and log one activity row per tool call.

**Independent Test**: `npm run mcp-demo -w apps/api` with only `MCP_URL` and `MCP_KEY` lists 4 tools, buys one eligible product, and exits 0.

### Tests for User Story 2

- [X] T020 [P] [US2] Write failing contract test `apps/api/test/contract/mcp-tools.contract.spec.ts` with the MCP SDK client. Cover the 9 tests of contracts/mcp-tools.md: (1) `tools/list` returns exactly `search_catalog`, `get_product`, `get_mandate`, `checkout` with `.strict()` schemas; (2) missing, unknown and revoked keys get HTTP 401 with identical body `{ "error": { "code": "UNAUTHORIZED", "message": "Invalid or missing access key." } }`; (3) each tool succeeds and writes 1 activity row; (4) over cap: `OVER_PER_PURCHASE_CAP`, 0 orders, 0 payments; (5) replay same `idempotencyKey`: same order id, 1 payment row; (6) same `idempotencyKey`, other `productId`: `IDEMPOTENCY_KEY_REUSED`; (7) expired mandate: `tools/list` works, `search_catalog` returns `MANDATE_EXPIRED`; (8) schema-invalid input: `VALIDATION_FAILED`, nothing changed, 1 row `refused`; (9) two concurrent checkouts with different keys over budget: one order. Also assert `GET /mcp` and `DELETE /mcp` return 405, and `tools/list` writes no activity row

### Implementation for User Story 2

- [X] T021 [US2] Add `@modelcontextprotocol/sdk` 1.32.2 to `apps/api/package.json` (gate G1). Stage the lockfile change only with this task
- [X] T022 [P] [US2] Move the result mapping of `ActivityInterceptor` into `apps/api/src/mandates/domain/activity-result.ts` as `resultOf(code)`: success `ok`; `PAYMENT_DECLINED` `declined`; `MANDATE_*`, `OVER_*`, `CATEGORY_NOT_ALLOWED`, `MERCHANT_NOT_TRUSTED`, `OUT_OF_STOCK`, `PRICE_CHANGED`, `INVALID_REQUEST`, `VALIDATION_FAILED`, `IDEMPOTENCY_KEY_REUSED` `refused`; else `error`. Add unit spec `apps/api/src/mandates/domain/activity-result.spec.ts`. Update `apps/api/src/mandates/infrastructure/http/activity.interceptor.ts` to import it
- [X] T023 [P] [US2] Add `@AllowInactiveMandate()` metadata decorator in `apps/api/src/mandates/infrastructure/http/mandate-key.guard.ts`. When present, the guard authenticates the key and skips the mandate status check. Add a case to `apps/api/test/contract/mandate-key-auth.contract.spec.ts`
- [X] T024 [US2] Create `apps/api/src/mcp/tools.ts` (gate G2): 4 tool definitions with zod 4 `.strict()` input schemas matching specs/001 mcp-tools tables. Each description states: money is integer minor units (cents), currency EUR; limits come from the caller's mandate, see `get_mandate`; for `checkout`, send the seen price as `expectedPriceMinor`, reuse the same `idempotencyKey` on retry, a reused key with other inputs is refused. `search_catalog` items carry `eligibility: { eligible, reasonCode }` with `reasonCode` in `merchant_not_trusted | over_budget | category_not_allowed | out_of_stock | null`, plus `priceAnomaly`
- [X] T025 [US2] Create `apps/api/src/mcp/mcp-server.factory.ts`: build one `McpServer` (name `agentic-market`, version `1.0.0`) per request, bound to the authenticated mandate and key. Each tool checks mandate status first (`get_mandate` included) and returns `MANDATE_*` as a tool error. Dispatch via `QueryBus`/`CommandBus`: `SearchCatalogQuery`, `GetProductQuery`, `GetMandateQuery`, `CheckoutCommand` (with `keyKind`) then `GetOrderQuery`. Success: `structuredContent` plus same JSON as one text item. Refusal: `isError: true`, `structuredContent: { error: { code, message, details } }`. Schema-invalid input: `VALIDATION_FAILED`. After each `tools/call`, call `MandateActivityLog.append` once with `resultOf(code)`. Never put the full key in `detail` or logs
- [X] T026 [US2] Create `apps/api/src/mcp/mcp.controller.ts`: `POST /mcp` with `MandateKeyGuard` and `@AllowInactiveMandate()`, `StreamableHTTPServerTransport` stateless (`sessionIdGenerator: undefined`), JSON responses; `GET /mcp` and `DELETE /mcp` return 405. Log mandate id, key id, key kind, action, result and correlation id per call
- [X] T027 [US2] Create `apps/api/src/mcp/mcp.module.ts` and import it in `apps/api/src/app.module.ts`. Check `apps/api/src/configure-app.ts` so the `/mcp` route is not under the `/v1` prefix
- [X] T028 [US2] Checkpoint: T020, T022, T023 pass; existing interceptor contract tests stay green; `tsc --noEmit` clean

### Scripted client (Slice 5, SC-001)

- [X] T029 [P] [US2] Create `apps/api/src/scripts/mcp-demo.ts`: read `MCP_URL` and `MCP_KEY` from env and fail with a clear message if one is missing. List tools (print 4), search, view a product, read the mandate, buy one eligible product, retry with the same `idempotencyKey` and assert the same order id, try a product above the cap and assert `OVER_PER_PURCHASE_CAP`. Exit 0 on success, 1 otherwise. Never print the key
- [X] T030 [US2] Add script `"mcp-demo"` to `apps/api/package.json` (gate G4). Run quickstart S2 against the local stack and record the output

**Checkpoint**: US2 works end to end from a scripted agent.

---

## Phase 5: User Story 3 - See what the outside agent did (P2) (Slice 3)

**Goal**: `GET /v1/mandates/{mandateId}/activity` returns the shared log, newest first, with actor.

**Independent Test**: after the demo script, the endpoint returns one entry per tool call, newest first, with the refused checkout showing `OVER_PER_PURCHASE_CAP`.

Note: this phase does not depend on Phase 4. It can ship as slice 3, before slice 4, as plan.md orders it.

### Tests for User Story 3

- [X] T031 [P] [US3] Write failing integration test `apps/api/test/integration/mandate-activity-read-model.spec.ts`: join `mandate_keys` for `kind` and `hint`; `actor` is `builtin_agent` for kind `builtin`, else `outside_agent`; order `at DESC, id DESC`; limit 200; `code` is `detail.code` or null; `actor` filter works
- [X] T032 [P] [US3] Write failing contract test `apps/api/test/contract/mandate-activity.contract.spec.ts`: 200 shape `ActivityEntry[]` `{ id, at, actor, keyHint, action, result, code }`; query `actor?: builtin_agent | outside_agent`; user B gets 404 `NOT_FOUND` on user A's mandate

### Implementation for User Story 3

- [X] T033 [US3] Create port `MandateActivityReadModel` with `list(mandateId, limit, actor?)` in `apps/api/src/mandates/application/list-mandate-activity.handler.ts` together with `ListMandateActivityQuery` and its handler. Implement the adapter in `apps/api/src/mandates/infrastructure/typeorm-mandate-activity-read-model.ts`
- [X] T034 [US3] Create `MandateActivityController` in `apps/api/src/mandates/infrastructure/http/mandate-activity.controller.ts` with `UserAuthGuard` and the same ownership check as T017 (`listMandateActivity` OpenAPI operation). Register query, adapter and controller in `apps/api/src/mandates/mandates.module.ts`. Checkpoint: T031, T032 pass; `tsc --noEmit` clean

**Checkpoint**: US3 API works with curl.

---

## Phase 6: Web screens for US1 and US3 (Slice 6)

**Goal**: agent detail page with keys panel, interface address and activity log.

**Independent Test**: quickstart S1 and S3 pass in the browser.

Before this phase: read `apps/web/src/features/agents/useAgentActivity/useAgentActivity.ts` and `apps/web/src/features/agents/MandateSlip/MandateSlip.tsx`. If `useAgentActivity` already covers the activity call, reuse it instead of T037.

- [X] T035 [P] [US1] Regenerate the web API client in `apps/web/src/api/` from the exported OpenAPI document (keys and activity operations)
- [X] T036 [P] [US1] Create `apps/web/src/features/agents/useMandateKeys.ts` (TanStack Query: list, create, revoke; invalidate the list after create and revoke) with test `apps/web/src/features/agents/useMandateKeys.test.tsx`
- [X] T037 [P] [US3] Create `apps/web/src/features/agents/useMandateActivity.ts` with test `apps/web/src/features/agents/useMandateActivity.test.tsx`
- [X] T038 [US1] Create keys panel inside `apps/web/src/features/agents/AgentDetailPage/AgentDetailPage.tsx`: create button with optional label (1..60 chars); show the full secret once with a copy action; list shows hint, created time, last use ("never used" when null) and revoked state; revoke action; show `KEY_LIMIT_REACHED` and `MANDATE_NOT_ACTIVE` errors; show the interface address `${window.location.origin}/mcp` next to the key (FR-014)
- [X] T039 [US3] Add the activity log to `apps/web/src/features/agents/AgentDetailPage/AgentDetailPage.tsx`: newest first; each row shows time, actor ("Built-in agent" or "Outside agent"), action, key hint, result and refusal code
- [X] T040 [P] [US1] Write `apps/web/src/features/agents/AgentDetailPage/AgentDetailPage.test.tsx`: secret shown once then masked after refetch; revoke updates the row; activity rows render with actor labels
- [X] T041 [US1] Add route `{ path: "/agents/:agentId", element: <AgentDetailPage /> }` in `apps/web/src/routes.tsx` (gate G3). Keep the Agents nav item active on this path. Add a link from `apps/web/src/features/agents/MandateSlip/MandateSlip.tsx` to the detail page
- [X] T042 [US1] Checkpoint: `npm run typecheck -w apps/web && npm run test -w apps/web` pass

---

## Phase 7: Polish and cross-cutting

- [X] T043 [P] Grep API logs from a full quickstart run for `amk_`. Expect zero matches outside the 201 response (FR-013)
- [X] T044 [P] Update `README.md` (root): remove "MCP tool interface not yet built"; add the `mcp-demo` command and the interface address
- [X] T045 Run quickstart S1 to S4 end to end and record the results
- [X] T046 Run full verification: `npm run typecheck -w apps/api && npm run test -w apps/api` and `npm run typecheck -w apps/web && npm run test -w apps/web`. Paste output verbatim

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 (blocks all stories).
- US1 (Phase 3) needs Phase 2.
- US3 API (Phase 5) needs Phase 2 only. It reads rows that the built-in agent already writes.
- US2 (Phase 4) needs Phase 2. Contract test (3) and activity assertions read rows directly, so it does not need Phase 5. It needs Phase 3 only to create external keys in tests; a test fixture can insert keys instead.
- Phase 6 needs Phases 3 and 5.
- Phase 7 needs all.

Slice order (stacked PRs, plan.md): Phase 2 → Phase 3 → Phase 5 → Phase 4 (T020-T028) → T029-T030 → Phase 6. Task IDs follow story priority; slices follow plan.md.

## Parallel Examples

- Phase 2: T003 and T004 together.
- US1: T011, T012, T013 together; then T014, T015, T016 together.
- US2: T020, T022, T023 together (after T021).
- US3: T031 and T032 together.
- Web: T035, T036, T037 together; T040 alongside T038/T039.
- Across stories: after Phase 2, one dev on US1 and one on US3 API.

## Implementation Strategy

- **MVP**: Phases 1-3 (US1 API). Users can manage keys with curl; the guard already serves the built-in HTTP API with external keys.
- **Increment 2**: Phase 5 (activity API).
- **Increment 3**: Phase 4 (MCP + demo). This proves the core product claim (SC-001).
- **Increment 4**: Phase 6 (UI) and Phase 7.
- Each slice stays under 19 files and 400 lines. If `git diff --stat` crosses the ceiling, stop and propose a cut.
