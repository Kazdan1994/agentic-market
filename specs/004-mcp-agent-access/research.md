# Research: Third-Party Agent Access (MCP)

**Feature**: 004-mcp-agent-access | **Date**: 2026-12-01

Each item below states what was verified in code and what was read in docs.

## R0. Existing code (verified in code, 2026-12-01)

- `mandates/domain/mandate-key.ts`: `MandateKey`, kinds `builtin | external`, SHA-256 hash,
  4-character hint, `MandateKeySecrets.generateExternal()`. Already implemented.
- `mandate_keys` table (migration 0005): `id, mandate_id, kind, key_hash UNIQUE, hint,
  label, created_at, revoked_at`. It has no `last_used_at` column.
- `mandate_activity` table (migration 0005): append-only trigger, `key_id` FK,
  `action` and `result` enums, `detail jsonb`, `correlation_id`.
- `MandateKeyGuard`: same `UNAUTHORIZED` answer for missing, unknown and revoked keys.
  It refuses inactive mandates with `MANDATE_REVOKED | MANDATE_EXPIRED | MANDATE_EXHAUSTED`.
- `ActivityInterceptor`: writes one activity row per key-authenticated HTTP request on
  routes tagged with `@MandateAction`.
- The built-in agent calls the public HTTP API with its own `builtin` key
  (`agent/infrastructure/http-store.adapter.ts`). Its actions therefore already land in
  `mandate_activity`. FR-011 "one shared log" is already true in storage.
- `CheckoutCommand` takes `keyKind`. It already handles idempotency reuse and sets
  `placedBy`.
- Not implemented: key endpoints, activity endpoint, MCP server, mandate revoke endpoint.
  The key and activity endpoints are already described in
  `specs/001-agent-mandate-checkout/contracts/openapi.yaml`.
- The web proxies `/mcp` to the API (`apps/web/vite.config.ts`, `apps/web/nginx.conf`).
- The web has no agent detail route. `/agents` shows `AgentsPage` with one `MandateSlip`
  per agent.

## R1. MCP library and transport

- **Decision**: `@modelcontextprotocol/sdk` 1.32.2 (`npm view`, 2026-12-01). Use
  `McpServer` with `StreamableHTTPServerTransport` in stateless mode
  (`sessionIdGenerator: undefined`). Create one server and one transport per request.
  Mount them on `POST /mcp` in a NestJS controller. `GET /mcp` and `DELETE /mcp` return 405.
- **Rationale**: spec 001 research R10 selected this library. The peer range of zod is
  `^3.25 || ^4.0`, so the existing zod 4.6.5 works. Stateless mode needs no session store.
- **Alternatives considered**: a hand-written JSON-RPC handler (it must re-implement the
  protocol and `tools/list`); a stateful session (each call carries the key, so state
  adds nothing).
- **Gate**: this is a new runtime dependency. The user must approve it before the MCP slice.

## R2. Tool dispatch path

- **Decision**: each tool dispatches the same CQRS query or command as its HTTP endpoint
  through `QueryBus` and `CommandBus`: `SearchCatalogQuery`, `GetProductQuery`,
  `GetMandateQuery`, `CheckoutCommand` then `GetOrderQuery`.
- **Rationale**: Principle III allows MCP as an adapter over the same handlers. FR-007 is
  satisfied because the handlers hold every rule.
- **Alternatives considered**: tools that call the HTTP API over loopback, like the
  built-in agent. Rejected: it adds a network hop and a second auth pass for no benefit.

## R3. Authentication and inactive mandates

- **Decision**: add a key authentication step that stops before the mandate status check.
  Refactor `MandateKeyGuard` so that the status check can be skipped by route metadata
  `@AllowInactiveMandate()`. The MCP controller uses that metadata. Each tool then checks
  the status itself and returns the `MANDATE_*` code as a tool error.
- **Rationale**: spec edge case: `tools/list` must work with a valid key on an inactive
  mandate. FR-009: an invalid key is refused with HTTP 401 before any MCP processing.
- `get_mandate` is refused on an inactive mandate, because `GET /v1/mandate` is refused
  too (FR-007).
- **Alternatives considered**: a second guard class (duplicates the key lookup).

## R4. Activity logging for tool calls

- **Decision**: the MCP adapter calls `MandateActivityLog.append` once per tool call,
  after the tool result is known. It reuses the result mapping of `ActivityInterceptor`
  (`resultOf`), moved to a shared function in `mandates/domain` or the interceptor file.
  `tools/list` writes no entry.
- **Rationale**: the interceptor works per HTTP route. One `POST /mcp` route serves four
  tools, so per-tool logging must be explicit. `tools/list` is not an action on the
  mandate (spec "Activity entry" lists search, product view, mandate view, checkout).
- **Detail**: refusal by status inside a tool writes `result: refused` and the code.
  Validation failure writes `result: refused`, code `VALIDATION_FAILED`. This adds
  `VALIDATION_FAILED` to the refusal set for MCP only.

## R5. Last-use time

- **Decision**: add `last_used_at timestamptz NULL` to `mandate_keys` (migration 0010).
  The guard updates it after a successful key match, with one `UPDATE` per request.
- **Rationale**: FR-001 requires a last-use time. The scale is one machine and a few users.
- **Alternatives considered**: derive it from `MAX(mandate_activity.at)`. Rejected: a
  `tools/list` call is a use but writes no activity row.

## R6. Five active keys per mandate

- **Decision**: `CreateMandateKeyCommand` locks the mandate row (`SELECT ... FOR UPDATE`),
  counts external keys with `revoked_at IS NULL`, and refuses at 5 with
  `INVALID_REQUEST`, detail `{ reason: "KEY_LIMIT_REACHED", limit: 5 }`.
- **Rationale**: the lock serializes two concurrent creates. FR-010 requires an existing
  error code, so no new code is added.
- The built-in key is not counted (FR-003 says "outside-agent keys").

## R7. Ownership and probing

- **Decision**: key and activity endpoints load the mandate through its agent and compare
  `user_id`. A mandate of another user returns `NOT_FOUND`, the same as a missing one.
- **Rationale**: acceptance scenario 1.4: reveal nothing about user B's mandate.

## R8. Activity read model

- **Decision**: `ListMandateActivityQuery` reads `mandate_activity` joined with
  `mandate_keys` for `kind` and `hint`. Order: `at DESC, id DESC`. Limit 200.
- **Rationale**: spec 004 says newest first. This overrides "oldest first" in the 001
  OpenAPI draft. Hint and kind come from the key row, so no activity column is added.
- The 2-second target (SC-004) holds because the row is written in the request path.

## R9. Interface address in the UI

- **Decision**: the web shows `${window.location.origin}/mcp`.
- **Rationale**: Vite and nginx already proxy `/mcp` to the API. No new config value.

## R10. Web placement

- **Decision**: add an agent detail route `/agents/:agentId` with an `AgentDetailPage`
  under `apps/web/src/features/agents/`. It holds the keys panel and the activity log.
  `MandateSlip` links to it.
- **Open question**: this adds a route and a feature folder. The user must approve it.
  The alternative is an expandable section inside `MandateSlip`.

## R11. Known gaps (not in scope)

- No mandate revoke endpoint exists. FR-002's second sentence is enforced by the guard
  (it refuses keys of a revoked mandate), but users cannot revoke a mandate yet. This is
  spec 001 work.
- Per-key rate limiting (spec assumption).
