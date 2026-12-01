# Contract: Key and Activity Endpoints

These endpoints follow `specs/001-agent-mandate-checkout/contracts/openapi.yaml`
(`listMandateKeys`, `createMandateKey`, `revokeMandateKey`, `listMandateActivity`).
The changes below apply. The generated OpenAPI document stays the source of truth
after implementation (Principle III).

All routes: session cookie (`UserAuthGuard`). A mandate that does not exist or belongs to
another user returns 404 `NOT_FOUND`.

## `GET /v1/mandates/{mandateId}/keys`

200: `MandateKey[]`, external keys only, newest first.

`MandateKey`: `{ id, hint, label, createdAt, lastUsedAt, revokedAt }`.
Change from 001: `lastUsedAt` (date-time or null) is added.

## `POST /v1/mandates/{mandateId}/keys`

Body: `{ label?: string (1..60) }`.

- 201: `CreatedMandateKey` = `MandateKey & { secret: "amk_..." }`. The secret is returned
  only in this response.
- 409 `MANDATE_NOT_ACTIVE`: the mandate is revoked, expired or exhausted. `details.status`
  holds the status.
- 422 `INVALID_REQUEST`, `details: { reason: "KEY_LIMIT_REACHED", limit: 5 }`.

## `POST /v1/mandates/{mandateId}/keys/{keyId}/revoke`

200: `MandateKey` with `revokedAt` set. Idempotent. 404 if the key is not an external key
of this mandate.

## `GET /v1/mandates/{mandateId}/activity`

Query: `actor?: builtin_agent | outside_agent`.

200: `ActivityEntry[]`, newest first, at most 200.

`ActivityEntry`: `{ id, at, actor, keyHint, action, result, code }`.
Changes from 001: newest first (spec 004 US3); `actor` replaces `keyKind`; `keyHint`
added; `code` (string or null) replaces the free `detail` object.

## Audit

Create and revoke write `audit_events` rows: `mandate_key.created`, `mandate_key.revoked`,
actor `user`. The payload holds the key id and hint, never the secret.
