# Contract: MCP Tool Interface

This contract refines `specs/001-agent-mandate-checkout/contracts/mcp-tools.md`. Where the
two differ, this file wins.

## Endpoint

- `POST /mcp`, Streamable HTTP transport, stateless, JSON responses.
- `GET /mcp` and `DELETE /mcp`: HTTP 405.
- Server info: name `agentic-market`, version `1.0.0`.

## Authentication (FR-009)

- Header: `Authorization: Bearer amk_...`. Both `external` and `builtin` keys are accepted.
- A missing, unknown or revoked key gets HTTP 401 with body
  `{ "error": { "code": "UNAUTHORIZED", "message": "Invalid or missing access key." } }`.
  The answer is the same in the three cases. No MCP processing occurs.
- A valid key of a non-active mandate passes authentication. `tools/list` works. Every
  tool returns a `MANDATE_*` error result.

## Tools

Input schemas are zod 4 objects with `.strict()`. Inputs, outputs and the four tool names
are as in the 001 contract: `search_catalog`, `get_product`, `get_mandate`, `checkout`.

Changes from 001:
- `search_catalog` output items carry `eligibility: { eligible, reasonCode }` with
  `reasonCode` in `merchant_not_trusted | over_budget | category_not_allowed |
  out_of_stock | null` (FR-004). They also carry `priceAnomaly` (spec 003).
- `checkout` error codes add `MERCHANT_NOT_TRUSTED` (spec 003) and `VALIDATION_FAILED`.

Each description MUST state (FR-005):
- money is integer minor units (cents), currency EUR;
- limits come from the caller's mandate, see `get_mandate`;
- for `checkout`: send the price seen as `expectedPriceMinor`; reuse the same
  `idempotencyKey` on retry; a reused key with other inputs is refused.

## Results

- Success: `structuredContent` holds the output object. `content` holds the same JSON as
  one text item.
- Refusal: `isError: true`, `structuredContent: { error: { code, message, details } }`.
  `code` is a value of `ErrorCode` (FR-010).
- A malformed JSON-RPC message gets a protocol error. A schema-invalid tool input gets an
  `isError` result with code `VALIDATION_FAILED`.

## Activity (FR-011)

- Each `tools/call` writes exactly one `mandate_activity` row, after the result is known.
- `tools/list` and `initialize` write none.
- Mapping: success `ok`; `PAYMENT_DECLINED` `declined`; `MANDATE_*`, `OVER_*`,
  `CATEGORY_NOT_ALLOWED`, `MERCHANT_NOT_TRUSTED`, `OUT_OF_STOCK`, `PRICE_CHANGED`,
  `INVALID_REQUEST`, `VALIDATION_FAILED`, `IDEMPOTENCY_KEY_REUSED` `refused`; else `error`.
- The full key never appears in `detail` or in logs (FR-013).

## Contract tests

1. `tools/list` returns exactly 4 tools. Each input schema matches the tables.
2. Missing, unknown and revoked keys: HTTP 401, identical bodies.
3. Each tool with a valid key succeeds and writes 1 activity row.
4. `checkout` over the per-purchase cap: `OVER_PER_PURCHASE_CAP`, 0 orders, 0 payments.
5. `checkout` replayed with the same `idempotencyKey`: same order id, 1 payment row.
6. Same `idempotencyKey`, other `productId`: `IDEMPOTENCY_KEY_REUSED`.
7. Expired mandate: `tools/list` succeeds; `search_catalog` returns `MANDATE_EXPIRED`.
8. Schema-invalid input: `VALIDATION_FAILED`, nothing changed, 1 activity row `refused`.
9. Two concurrent checkouts with different keys that together exceed the budget: one order.
