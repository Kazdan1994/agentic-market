import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiError, json, makeAgent, renderAt, stubApi } from "@/test-utils";

const agent = makeAgent();
const PATH = `/agents/${agent.id}`;
const KEYS = `/v1/mandates/${agent.mandate.id}/keys`;
const ACTIVITY = `/v1/mandates/${agent.mandate.id}/activity`;

const key = (id: string, over: object = {}) => ({
  id,
  hint: "QytM",
  label: null,
  createdAt: "2026-12-01T10:00:00.000Z",
  lastUsedAt: null,
  revokedAt: null,
  ...over,
});

const entry = (id: string, over: object = {}) => ({
  id,
  at: "2026-12-01T10:05:00.000Z",
  actor: "outside_agent",
  keyHint: "QytM",
  action: "search",
  result: "ok",
  code: null,
  ...over,
});

/** A stub with mutable keys, so a refetch after create or revoke sees the change. */
function stubKeys(initial: object[] = [], activity: object[] = []) {
  let keys = initial;
  return stubApi((request, body) => {
    const path = new URL(request.url).pathname;
    if (path === "/v1/agents") return json(200, [agent]);
    if (path === ACTIVITY) return json(200, activity);
    if (path === KEYS && request.method === "POST") {
      const created = key("new-key", { hint: "9xQa", label: (body as { label?: string }).label ?? null });
      keys = [created, ...keys];
      return json(201, { ...created, secret: "amk_FULLSECRETFULLSECRET9xQa" });
    }
    if (path === KEYS) return json(200, keys);
    const revoke = /\/keys\/([^/]+)\/revoke$/.exec(path);
    if (revoke && request.method === "POST") {
      keys = keys.map((k) => ((k as { id: string }).id === revoke[1] ? { ...k, revokedAt: "2026-12-01T11:00:00.000Z" } : k));
      return json(200, keys.find((k) => (k as { id: string }).id === revoke[1]));
    }
    return undefined;
  });
}

describe("AgentDetailPage", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows the interface address and the keys with hint, last use and revoked state", async () => {
    stubKeys([
      key("k1", { label: "Desktop", lastUsedAt: "2026-12-01T10:30:00.000Z" }),
      key("k2", { hint: "ab12" }),
      key("k3", { hint: "zz99", revokedAt: "2026-12-01T09:00:00.000Z" }),
    ]);
    renderAt(PATH);

    expect(await screen.findByRole("heading", { name: agent.name })).toBeInTheDocument();
    expect(screen.getByText(`${window.location.origin}/mcp`)).toBeInTheDocument();
    const rows = within(await screen.findByRole("list", { name: "Keys" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0] as HTMLElement).getByText("Desktop")).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByText(/Last used/)).toBeInTheDocument();
    expect(within(rows[1] as HTMLElement).getByText("Never used")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).getByText("Revoked")).toBeInTheDocument();
    expect(within(rows[2] as HTMLElement).queryByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
  });

  it("shows the new secret once, then only the hint after it is dismissed and the list reloads", async () => {
    const calls = stubKeys();
    renderAt(PATH);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText("Label (optional)"), "Claude Desktop");
    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(await screen.findByTestId("new-secret")).toHaveTextContent("amk_FULLSECRETFULLSECRET9xQa");
    expect(calls.find((c) => c.method === "POST" && c.path === KEYS)?.body).toEqual({ label: "Claude Desktop" });
    const row = within(await screen.findByRole("list", { name: "Keys" })).getByText("Claude Desktop").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("amk_…9xQa");
    expect(row).not.toHaveTextContent("FULLSECRET");
    // A second create would replace the unsaved secret, so it waits until this one is dismissed.
    expect(screen.getByRole("button", { name: "Create key" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "I saved it" }));
    expect(screen.queryByTestId("new-secret")).not.toBeInTheDocument();
    expect(screen.queryByText(/FULLSECRET/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create key" })).toBeEnabled();
  });

  it("revokes a key and shows it as revoked", async () => {
    const calls = stubKeys([key("k1", { label: "Desktop" })]);
    renderAt(PATH);
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Revoke Desktop" }));

    expect(await screen.findByText("Revoked")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "POST" && c.path === `${KEYS}/k1/revoke`)).toBe(true);
    expect(screen.queryByRole("button", { name: "Revoke Desktop" })).not.toBeInTheDocument();
  });

  it("explains the key limit and an inactive mandate", async () => {
    stubApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === "/v1/agents") return json(200, [agent]);
      if (path === ACTIVITY) return json(200, []);
      if (path === KEYS && request.method === "POST") {
        return apiError(422, "INVALID_REQUEST", "Limit", { reason: "KEY_LIMIT_REACHED", limit: 5 });
      }
      if (path === KEYS) return json(200, []);
      return undefined;
    });
    renderAt(PATH);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Create key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already has 5 active keys");
  });

  it("explains an inactive mandate", async () => {
    stubApi((request) => {
      const path = new URL(request.url).pathname;
      if (path === "/v1/agents") return json(200, [agent]);
      if (path === ACTIVITY) return json(200, []);
      if (path === KEYS && request.method === "POST") return apiError(409, "MANDATE_NOT_ACTIVE", "No", { status: "expired" });
      if (path === KEYS) return json(200, []);
      return undefined;
    });
    renderAt(PATH);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Create key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not active");
  });

  it("lists activity newest first with actor labels, key hint, result and refusal code", async () => {
    stubKeys(
      [],
      [
        entry("e3", { action: "checkout", result: "refused", code: "OVER_PER_PURCHASE_CAP" }),
        entry("e2", { actor: "builtin_agent", keyHint: "ab12", action: "view_mandate" }),
        entry("e1"),
      ],
    );
    renderAt(PATH);

    const rows = within(await screen.findByRole("list", { name: "Activity" })).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("Outside agent");
    expect(rows[0]).toHaveTextContent("Checkout");
    expect(rows[0]).toHaveTextContent("QytM");
    expect(rows[0]).toHaveTextContent("Refused");
    expect(rows[0]).toHaveTextContent("OVER_PER_PURCHASE_CAP");
    expect(rows[1]).toHaveTextContent("Built-in agent");
    expect(rows[1]).toHaveTextContent("Read the mandate");
    expect(rows[2]).toHaveTextContent("Searched the catalog");
  });

  it("says when the agent does not exist", async () => {
    stubApi((request) => (new URL(request.url).pathname === "/v1/agents" ? json(200, []) : undefined));
    renderAt("/agents/01900000-0000-7000-8000-00000000dead");
    await waitFor(() => expect(screen.getByText("This agent doesn't exist.")).toBeInTheDocument());
  });
});
