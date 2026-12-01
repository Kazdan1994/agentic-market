# Implementation Plan: Third-Party Agent Access (MCP)

**Branch**: `004-mcp-agent-access` (not created yet; current branch is `main`) | **Date**: 2026-12-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/004-mcp-agent-access/spec.md`

## Summary

Users create, list and revoke outside-agent access keys for a mandate. An MCP server at
`POST /mcp` exposes 4 tools that dispatch the existing CQRS handlers. Each tool call writes
one row in the existing `mandate_activity` log. The built-in agent already writes to that
log through the public HTTP API. Users read the log on a new agent detail page.

Much of the base exists (verified in code, see [research.md](./research.md) R0): the key
domain, the key guard, the activity table and the activity interceptor. This plan adds the
missing endpoints, the MCP adapter and the UI.

## Technical Context

**Language/Version**: TypeScript 6.0 (`strict`), Node 26

**Primary Dependencies**: NestJS 12, `@nestjs/cqrs` 12, TypeORM 1.1, zod 4.6, React + Vite,
TanStack Query. New: `@modelcontextprotocol/sdk` 1.32.2 (needs approval, R1).

**Storage**: PostgreSQL. One migration (0010): `mandate_keys.last_used_at` and one index.

**Testing**: Vitest 5; Testcontainers Postgres for adapters and contract tests; supertest
and the MCP SDK client for MCP contract tests; Testing Library for web.

**Target Platform**: local Docker Compose stack.

**Project Type**: web application (`apps/api`, `apps/web`).

**Performance Goals**: activity row visible within 2 s (SC-004). The row is written in
the request path.

**Constraints**: no new error codes (FR-010); no recoverable key storage (FR-013).

**Scale/Scope**: one machine, a few users, at most 5 active external keys per mandate.

## Constitution Check

*Pre-design and post-design results are the same.*

| # | Principle | Pre | Post | Notes |
|---|---|---|---|---|
| I | Hexagonal + CQRS | PASS | PASS | New commands `CreateMandateKey`, `RevokeMandateKey`; queries `ListMandateKeys`, `ListMandateActivity`. MCP is an infrastructure adapter in a new `mcp` module that only uses the buses and the `MandateActivityLog` port. The guard's `last_used_at` write is infrastructure, not a query handler. |
| II | Test-first | PASS | PASS | Each slice starts with failing tests: domain unit, handler with in-memory ports, Postgres adapter, HTTP and MCP contract tests ([contracts/mcp-tools.md](./contracts/mcp-tools.md) list). |
| III | API and agent-first | PASS | PASS | Key and activity endpoints are public, versioned `/v1`, OpenAPI-generated. The web uses only them. MCP adapts the same handlers (R2). |
| IV | Security and money safety | PASS | PASS | Session guard plus ownership check (R7). Hash-only keys. Uniform 401 (FR-009). Checkout idempotency reused. zod validation at the MCP boundary. Audit rows for key create and revoke. |
| V | Observability | PASS | PASS | Each tool call logs mandate id, key id, key kind, action, result and correlation id. No secrets in logs. |
| VI | Simplicity | PASS | PASS | No new error codes, no new table. One new dependency, named by spec 001 R10. Work is split into stacked slices under the PR ceiling (below). |

## Project Structure

### Documentation (this feature)

```text
specs/004-mcp-agent-access/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── mcp-tools.md
│   └── http-endpoints.md
└── tasks.md             # /speckit-tasks
```

### Source Code

```text
apps/api/src/
├── database/migrations/0010-mandate-key-last-used.ts      # new
├── mandates/
│   ├── domain/mandate-key.ts                              # + lastUsedAt
│   ├── domain/mandate-key-repository.ts                   # new port
│   ├── domain/activity-result.ts                          # new: shared resultOf mapping
│   ├── application/create-mandate-key.handler.ts          # new
│   ├── application/revoke-mandate-key.handler.ts          # new
│   ├── application/list-mandate-keys.handler.ts           # new
│   ├── application/list-mandate-activity.handler.ts       # new
│   ├── infrastructure/typeorm-mandate-key-repository.ts   # new
│   ├── infrastructure/typeorm-mandate-activity-read-model.ts  # new
│   └── infrastructure/http/
│       ├── mandate-keys.controller.ts                     # new
│       ├── mandate-activity.controller.ts                 # new
│       ├── mandate-key.guard.ts                           # + AllowInactiveMandate, touch
│       └── activity.interceptor.ts                        # uses shared resultOf
├── mcp/                                                   # new module (needs approval)
│   ├── mcp.module.ts
│   ├── mcp.controller.ts
│   ├── mcp-server.factory.ts
│   └── tools.ts                                           # 4 tool definitions + zod schemas
└── scripts/mcp-demo.ts                                    # new scripted client

apps/web/src/features/agents/
├── AgentDetailPage/                                       # new route /agents/:agentId (needs approval)
├── useMandateKeys.ts                                      # new
└── useMandateActivity.ts                                  # new
```

**Structure Decision**: keep the existing modular monolith. Key and activity logic lives in
the `mandates` context, which owns keys and the log. MCP is a separate adapter module, as
planned in spec 001 (`mcp/` "pure adapter module with no domain of its own").

## Delivery Slices (stacked PRs)

Estimate: about 40 files. This is over the 19-file ceiling, so the work is cut in 6 slices.
Each slice compiles, passes tests and is safe alone.

| # | Slice | Approx. files | Stories |
|---|---|---|---|
| 1 | Migration 0010, `MandateKey.lastUsedAt`, key repository port + TypeORM adapter, guard touch | 8 | US1 base |
| 2 | Key commands/queries + `mandate-keys.controller` + contract tests | 9 | US1 |
| 3 | Activity read model + query + controller + contract tests | 7 | US3 API |
| 4 | Dependency, `mcp` module, 4 tools, guard `AllowInactiveMandate`, shared `resultOf`, MCP contract tests | 10 | US2 |
| 5 | `mcp-demo` script + npm script | 3 | SC-001 |
| 6 | Web: agent detail route, keys panel with interface address, activity log | 10 | US1, US3 UI |

## Open Questions (need your answer before tasks)

1. **New dependency** `@modelcontextprotocol/sdk` 1.32.2 in `apps/api`. Recommended: yes.
2. **New folder** `apps/api/src/mcp/`. Recommended: yes, as spec 001 planned.
3. **New route** `/agents/:agentId` with `AgentDetailPage`. Recommended: yes. Alternative:
   an expandable section inside `MandateSlip`.
4. **`package.json` edit** to add the `mcp-demo` script. Recommended: yes.
5. **Branch**: create `004-mcp-agent-access` from `main` before slice 1. Recommended: yes.

## Silent Assumptions

- `tools/list` writes no activity row (spec deferred this; R4).
- `get_mandate` is refused on an inactive mandate, to match `GET /v1/mandate` (R3).
- Activity endpoint returns at most 200 rows, without pagination.
- The 6th key gets `INVALID_REQUEST` with `KEY_LIMIT_REACHED`, not a new error code.
- The activity response changes from the 001 draft: newest first, `actor`, `keyHint`, `code`.

## Known Gaps

- No mandate revoke endpoint exists (spec 001). The guard already refuses keys of a
  revoked mandate.
- Per-key rate limiting is out of scope.

## Complexity Tracking

No violations.
