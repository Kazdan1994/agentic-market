# Feature Specification: Third-Party Agent Access (MCP)

**Feature Branch**: `004-mcp-agent-access`

**Created**: 2026-12-01

**Status**: Draft

**Input**: User description: "Build the tool interface for third-party AI agents described in spec 001 (User Story 4, FR-010b to FR-010e), which is not built yet: mandate access keys, a published tool interface, and an activity log of what outside agents do."

## Clarifications

### Session 2026-12-01

- Q: Where do built-in agent actions in the activity log come from? → A: One shared append-only activity log. The built-in agent and outside agents both write to it.
- Q: Should the outside agent's catalog search return only products the mandate allows, or the whole catalog? → A: Full catalog; each result carries an eligible flag and a refusal reason when not eligible.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Create and revoke an access key for a mandate (Priority: P1)

A signed-in user opens one of their agents and creates an access key for its mandate. The
full key is shown once, with a copy action. Afterwards, the key list shows only a masked
hint, the creation date and the last use. The user can revoke a key at any time.

**Why this priority**: no outside agent can connect without a key. This story is also the
safety control: the user decides who can spend under the mandate and can cut access.

**Independent Test**: create a key, check it is shown once in full and then masked, revoke
it, and check that a request with the revoked key is refused.

**Acceptance Scenarios**:

1. **Given** an active mandate, **When** the user creates an access key, **Then** the key is
   shown once in full and afterwards only as a masked hint.
2. **Given** an existing key, **When** the user revokes it, **Then** any later request with
   that key is refused and the key shows as revoked.
3. **Given** a mandate that is revoked, expired or exhausted, **When** the user tries to
   create a key, **Then** the request is refused with a clear reason.
4. **Given** user A, **When** user A tries to list, create or revoke keys on user B's mandate,
   **Then** the request is refused and reveals nothing about user B's mandate.

---

### User Story 2 - An outside agent shops through the tool interface (Priority: P1)

The user gives the key and the store's tool interface address to their own AI assistant.
The assistant lists the available tools, searches the catalog, views a product, checks the
mandate's remaining budget and buys a product. The same mandate limits and merchant trust
rules apply as for the built-in agent.

**Why this priority**: it proves the store is open to any agent, which is the core claim of
the product.

**Independent Test**: a scripted client, given only the address and a key, lists tools,
searches, and buys one in-budget product. The order then shows for the user and the budget
drops by the price.

**Acceptance Scenarios**:

1. **Given** a valid key, **When** the agent lists tools, **Then** it sees exactly four
   tools (search the catalog, view a product, view the mandate, check out), each with a
   description of its inputs, units and results.
2. **Given** a valid key, **When** the agent buys an in-stock product within the mandate,
   **Then** an order is created for the user and the remaining budget drops by its price.
3. **Given** a valid key, **When** the agent tries to buy above the per-purchase cap, above
   the remaining budget, outside the allowed categories, from a merchant below the mandate's
   minimum trust level, or at a price that has changed, **Then** the purchase is refused
   with a machine-readable reason and no order or payment is created.
4. **Given** a checkout that the agent retries with the same retry token, **When** the
   first attempt succeeded, **Then** the retry returns the same order and the user is
   charged once.
5. **Given** a missing, unknown or revoked key, **When** the agent calls any tool, **Then**
   the call is refused the same way in each case, so keys cannot be probed.

---

### User Story 3 - See what the outside agent did (Priority: P2)

On the agent's page, the user sees an activity log of each outside-agent action: search,
product view, mandate view, checkout attempt and refusal, with time, action, key hint and
result.

**Why this priority**: the user must be able to audit spending they did not drive. The
purchase flow works without it, so it comes after Stories 1 and 2.

**Independent Test**: run the scripted client from Story 2, including one refused
purchase. Check that each call appears once in the log, in order, with its result.

**Acceptance Scenarios**:

1. **Given** an outside agent made 3 tool calls, **When** the user opens the activity log,
   **Then** 3 entries appear, newest first, each with time, action, key hint and result.
2. **Given** a refused checkout, **When** the user opens the log, **Then** the entry shows
   the refusal reason.
3. **Given** activity from both the built-in agent and an outside agent, **When** the user
   opens the log, **Then** each entry shows which of the two acted.

### Edge Cases

- The mandate expires or is exhausted while a key is still valid: tool calls that act on
  the mandate are refused with the mandate's status, and read-only discovery (listing
  tools) still works with a valid key.
- The mandate is revoked: all its keys stop working at once (FR-010c of spec 001).
- Two checkouts with different retry tokens arrive at the same time and together exceed
  the budget: at most one succeeds.
- A retry token is reused with a different product or price: refused as a reused token.
- A tool call has malformed or out-of-range input: refused with a validation reason, and
  nothing is changed.
- A user creates many keys: the list shows all of them; a mandate holds at most 5 active
  keys at once.
- Product text that contains instructions aimed at agents is returned as data. The store
  does not hide it, but the merchant trust guard of spec 003 still applies at checkout.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Users MUST be able to create an access key for one of their own active
  mandates, see it in full only once, and see afterwards a masked hint, the creation time
  and the last-use time.
- **FR-002**: Users MUST be able to revoke a key. A revoked key MUST be refused on the next
  request. Revoking a mandate MUST make all its keys unusable.
- **FR-003**: A mandate MUST NOT have more than 5 active outside-agent keys at once.
- **FR-004**: The store MUST publish a tool interface in the Model Context Protocol format
  with exactly four tools: search the catalog, view a product, view the caller's mandate,
  and check out one product. Search MUST return the full catalog, and each result MUST
  carry an eligible flag for the caller's mandate plus a reason code when not eligible.
- **FR-005**: Each tool description MUST state units (minor units, EUR), that limits come
  from the mandate, and the retry rule for checkout, so an agent needs no other
  documentation.
- **FR-006**: A request with a key MUST act only on that key's mandate and MUST pass every
  check the built-in agent passes: mandate status, per-purchase cap, remaining budget,
  allowed categories, stock, price unchanged and minimum merchant trust level.
- **FR-007**: A tool MUST NOT be able to do anything the store's public interface refuses
  for the same mandate.
- **FR-008**: Checkout MUST require a retry token. Reusing it MUST NOT charge twice, and
  reusing it with different inputs MUST be refused.
- **FR-009**: A missing, unknown or revoked key MUST get the same refusal, before any tool
  runs.
- **FR-010**: A refusal MUST carry a machine-readable code from the store's existing error
  codes, plus a short message.
- **FR-011**: Every outside-agent tool call MUST be recorded once in the mandate's activity
  log with time, action, key hint and result. The log is append-only. The built-in agent
  MUST write its actions to the same log, so one log holds both actor kinds.
- **FR-012**: Users MUST be able to view the activity log of their own mandates only, and
  each entry MUST show whether the built-in agent or an outside agent acted.
- **FR-013**: Keys MUST NOT be stored in a form that allows recovery of the full key, and
  full keys MUST NOT appear in logs.
- **FR-014**: The agent's page MUST show the tool interface address next to the key, so the
  user can hand both to an assistant.

### Key Entities

- **Access key**: a secret tied to one mandate. Has a kind (built-in or outside agent), a
  masked hint, a creation time, a last-use time and a revoked flag.
- **Activity entry**: one outside- or built-in-agent action on a mandate, stored in one
  shared append-only log for both actor kinds: time, actor kind,
  key hint, action, result and refusal reason when refused.
- **Mandate**, **Product**, **Order**: unchanged from specs 001 and 003.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A scripted outside agent, given only the interface address and a key,
  completes a purchase with no other set-up or documentation.
- **SC-002**: A user creates a key and hands it to an assistant in under 1 minute.
- **SC-003**: 100% of purchases outside the mandate, through the tool interface, are
  refused, and none creates an order or a payment.
- **SC-004**: 100% of outside-agent tool calls appear in the activity log within 2 seconds.
- **SC-005**: After revocation, 100% of requests with that key are refused.
- **SC-006**: A retried checkout never produces a second charge.

## Assumptions

- The key domain object and the bearer-key check already exist for the built-in agent and
  are reused. This spec adds outside-agent keys, the tool interface, and the user-facing
  screens.
- The tool interface is stateless and served by the same backend as the public API.
- Tools reuse the store's existing commands, queries and error codes. No new purchase rules
  are added.
- The limit of 5 active keys per mandate is a demo default.
- Outside agents get no access to runs, orders of other mandates, or user data.
- Rate limiting per key is out of scope for this demo, which runs on one machine for a few
  users. It is a known gap.
- Key expiry separate from the mandate's expiry is out of scope; a key lives until revoked
  or until its mandate ends.
- Mandate editing, merchant restriction and real payments stay out of scope, as in spec 001.
