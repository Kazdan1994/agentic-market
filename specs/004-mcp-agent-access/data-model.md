# Data Model: Third-Party Agent Access (MCP)

**Feature**: 004-mcp-agent-access | **Date**: 2026-12-01

## Changes to existing tables

### `mandate_keys` (migration 0010)

| Column | Change | Rule |
|---|---|---|
| `last_used_at` | add, `timestamptz NULL` | Set by the key guard after each successful key match. |

Index: add `mandate_keys_active_external_idx ON mandate_keys (mandate_id) WHERE kind = 'external' AND revoked_at IS NULL`.

`mandate_activity`: no schema change. Kind and hint come from a join on `key_id`.

## Domain: `MandateKey` (existing, extended)

| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| mandateId | uuid | |
| kind | `builtin \| external` | Users create and see `external` keys only. |
| keyHash | bytes | SHA-256. Never returned. (FR-013) |
| hint | string(4) | Last 4 characters. |
| label | string ≤ 60 \| null | Optional user label. |
| createdAt | timestamp | |
| lastUsedAt | timestamp \| null | New. |
| revokedAt | timestamp \| null | |

Validation:
- Create: mandate MUST be `active`, else `MANDATE_NOT_ACTIVE`.
- Create: active external keys MUST be fewer than 5, else `INVALID_REQUEST` with
  `reason: KEY_LIMIT_REACHED`.
- Revoke: idempotent. A revoked key stays revoked.

State: `active → revoked` (terminal). A key of a non-active mandate stays `active` in
storage, but the guard refuses it.

## Domain: `ActivityEntry` (existing, read view added)

Write shape (unchanged): `mandateId, keyId, action, result, detail`.

Read view `ActivityEntryView`:

| Field | Source |
|---|---|
| id | `mandate_activity.id` |
| at | `mandate_activity.at` |
| actor | `builtin_agent` if key kind is `builtin`, else `outside_agent` |
| keyHint | `mandate_keys.hint` |
| action | `search \| view_product \| view_mandate \| checkout` |
| result | `ok \| refused \| declined \| error` |
| code | `detail.code` or null |

Rules: append-only (DB trigger). Ordered `at DESC, id DESC`. Readable only by the
mandate's owner.

## Ports

- `MandateKeyRepository` (new port in `mandates/domain`): `listExternal(mandateId)`,
  `createExternal(mandateId, key)` with the lock and count, `revoke(keyId, at)`,
  `touch(keyId, at)`.
- `MandateActivityReadModel` (new port in `mandates/application`): `list(mandateId, limit)`.
- `MandateRepository`: unchanged.

## Entities unchanged

Mandate, Product, Order, Payment: as in specs 001 and 003.
