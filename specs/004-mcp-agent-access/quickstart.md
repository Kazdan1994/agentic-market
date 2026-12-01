# Quickstart: Validate Third-Party Agent Access

## Prerequisites

1. Start the stack with the documented single command (see the root README).
2. Run the migrations and the seed.
3. Sign in as a seeded demo user. Create an agent with a budget of 50.00 EUR and a
   per-purchase cap of 20.00 EUR.

## S1. Create and revoke a key (US1)

1. Open the agent's page. Create a key. The full key shows once with a copy action.
2. Reload the page. The key shows only its hint, its creation time and "never used".
3. The page shows the interface address `<origin>/mcp` next to the key.
4. Create 5 keys in total. The 6th create is refused with `KEY_LIMIT_REACHED`.

Expected: each step behaves as described. No log line contains the full key.

## S2. Scripted outside agent (US2, SC-001)

Run the scripted client with only the address and a key:

```bash
MCP_URL=http://localhost:5173/mcp MCP_KEY=amk_... npm run mcp-demo -w apps/api
```

Expected output:
- `tools/list` prints exactly 4 tools.
- The script searches, views a product, reads the mandate and buys one eligible product.
- The script retries the checkout with the same `idempotencyKey`. It gets the same order id.
- The script tries a product above the cap. It gets `OVER_PER_PURCHASE_CAP`.
- Exit code 0.

Then check in the web app: the order shows under the agent, placed by an outside agent.
The remaining budget dropped by the price, once.

## S3. Activity log (US3)

Open the agent's page after S2.

Expected: one entry per tool call, newest first, each with time, action, key hint and
result. The refused checkout shows `OVER_PER_PURCHASE_CAP`. Start a built-in run; its
entries show "Built-in agent".

## S4. Revocation (SC-005)

Revoke the key from S2. Run the script again.

Expected: HTTP 401 `UNAUTHORIZED` on the first call. The body is the same as for an
unknown key.

## Automated checks

```bash
npm run typecheck -w apps/api && npm run test -w apps/api
npm run typecheck -w apps/web && npm run test -w apps/web
```

The MCP contract tests are listed in [contracts/mcp-tools.md](./contracts/mcp-tools.md).
