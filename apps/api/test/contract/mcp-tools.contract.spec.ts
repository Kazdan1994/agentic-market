import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { createAgent } from "../support/agents";
import { createTestApp, type TestApp } from "../support/app";
import { getTestDataSource, truncateAll } from "../support/postgres";
import { DEMO_PASSWORD, loginAs } from "../support/session";

const TOOL_NAMES = ["checkout", "get_mandate", "get_product", "search_catalog"];
const UNAUTHORIZED = { error: { code: "UNAUTHORIZED", message: "Invalid or missing access key." } };

interface ProductOut {
  id: string;
  price: { amountMinor: number };
  eligibility: { eligible: boolean };
}

interface ToolResult {
  isError?: boolean;
  structuredContent?: {
    products?: ProductOut[];
    product?: ProductOut;
    mandate?: { id: string; status: string };
    order?: { id: string; mandateId: string; placedBy: string };
    error?: { code: string; message: string; details: Record<string, unknown> };
  };
  content?: { type: string; text: string }[];
}

describe("MCP tools (contract, POST /mcp)", () => {
  let testApp: TestApp;
  let alice: string;
  const clients: Client[] = [];

  async function newKey(mandateId: string): Promise<{ id: string; secret: string }> {
    const res = await request(testApp.baseUrl).post(`/v1/mandates/${mandateId}/keys`).set("Cookie", alice).send({}).expect(201);
    return { id: res.body.id, secret: res.body.secret };
  }

  async function connect(secret: string): Promise<Client> {
    const client = new Client({ name: "contract-test", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${testApp.baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${secret}` } },
      }),
    );
    clients.push(client);
    return client;
  }

  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  async function setup(overrides: Record<string, unknown> = {}) {
    const agent = await createAgent(testApp.baseUrl, alice, overrides);
    const key = await newKey(agent.mandateId);
    return { ...agent, key, client: await connect(key.secret) };
  }

  async function activity(mandateId: string): Promise<{ action: string; result: string; detail: { code?: string } }[]> {
    const ds = await getTestDataSource();
    return ds.query("SELECT action, result, detail FROM mandate_activity WHERE mandate_id = $1 ORDER BY at, id", [mandateId]);
  }

  async function count(table: "orders" | "payments", mandateId: string): Promise<number> {
    const ds = await getTestDataSource();
    const [row] = await ds.query(`SELECT count(*)::int AS n FROM ${table} WHERE mandate_id = $1`, [mandateId]);
    return row.n;
  }

  async function eligibleProduct(client: Client): Promise<{ id: string; price: number }> {
    const result = await call(client, "search_catalog", { query: "earbuds" });
    // The priciest one, so two purchases of it exceed a small budget.
    const found = (result.structuredContent?.products ?? [])
      .filter((p) => p.eligibility.eligible)
      .sort((x, y) => y.price.amountMinor - x.price.amountMinor)[0];
    if (!found) throw new Error("no eligible product in the seed catalog");
    return { id: found.id, price: found.price.amountMinor };
  }

  beforeAll(async () => {
    await truncateAll();
    const ds = await getTestDataSource();
    await seedUsers(ds, new Argon2PasswordHasher(), DEMO_PASSWORD);
    await seedCatalog(ds);
    testApp = await createTestApp();
    alice = await loginAs(testApp.baseUrl, "alice@demo.local");
  });
  afterAll(async () => {
    await Promise.allSettled(clients.map((c) => c.close()));
    await testApp.close();
  });

  it("(1) tools/list returns exactly the four tools with strict schemas and units in the descriptions", async () => {
    const { client, mandateId } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
    for (const tool of tools) {
      expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
      expect(tool.description).toMatch(/cents|minor units/i);
      if (tool.name !== "get_mandate") expect(tool.description).toMatch(/get_mandate/);
    }
    const checkout = tools.find((t) => t.name === "checkout");
    expect(checkout?.inputSchema.required).toEqual(["productId", "expectedPriceMinor", "idempotencyKey"]);
    expect(checkout?.description).toMatch(/expectedPriceMinor/);
    expect(checkout?.description).toMatch(/same `idempotencyKey`/i);
    expect(tools.find((t) => t.name === "search_catalog")?.inputSchema.required).toEqual(["query"]);
    expect(await activity(mandateId)).toEqual([]);
  });

  it("(2) missing, unknown and revoked keys get the same HTTP 401", async () => {
    const { mandateId, key } = await setup();
    await request(testApp.baseUrl)
      .post(`/v1/mandates/${mandateId}/keys/${key.id}/revoke`)
      .set("Cookie", alice)
      .expect(200);
    const initialize = { jsonrpc: "2.0", id: 1, method: "tools/list" };
    const bodies: unknown[] = [];
    for (const header of [undefined, "Bearer amk_unknownunknownunknownunknownunknownunknow", `Bearer ${key.secret}`]) {
      let req = request(testApp.baseUrl).post("/mcp").set("Accept", "application/json, text/event-stream");
      if (header) req = req.set("Authorization", header);
      const res = await req.send(initialize).expect(401);
      bodies.push(res.body);
    }
    for (const body of bodies) expect(body).toEqual(UNAUTHORIZED);
    expect(await activity(mandateId)).toEqual([]);
  });

  it("answers GET and DELETE with 405", async () => {
    await request(testApp.baseUrl).get("/mcp").expect(405);
    await request(testApp.baseUrl).delete("/mcp").expect(405);
  });

  it("(3) each tool succeeds with a valid key and writes one activity row", async () => {
    const { client, mandateId } = await setup();

    const search = await call(client, "search_catalog", { query: "earbuds", limit: 5 });
    expect(search.isError).toBeFalsy();
    const products = search.structuredContent?.products ?? [];
    expect(products.length).toBeGreaterThan(0);
    expect(products[0]).toMatchObject({ eligibility: { eligible: expect.any(Boolean) }, priceAnomaly: expect.anything() });
    expect(JSON.parse(search.content?.[0]?.text ?? "null")).toEqual(search.structuredContent);

    const product = await eligibleProduct(client);
    const viewed = await call(client, "get_product", { productId: product.id });
    expect(viewed.structuredContent?.product).toMatchObject({ id: product.id, price: { amountMinor: product.price } });

    const mandate = await call(client, "get_mandate");
    expect(mandate.structuredContent?.mandate).toMatchObject({ id: mandateId, status: "active" });

    const bought = await call(client, "checkout", {
      productId: product.id,
      expectedPriceMinor: product.price,
      idempotencyKey: "contract-test-key-1",
    });
    expect(bought.isError).toBeFalsy();
    expect(bought.structuredContent?.order).toMatchObject({ mandateId, placedBy: "third_party_agent" });

    expect((await activity(mandateId)).map((a) => [a.action, a.result])).toEqual([
      ["search", "ok"],
      ["search", "ok"],
      ["view_product", "ok"],
      ["view_mandate", "ok"],
      ["checkout", "ok"],
    ]);
  });

  it("(4) checkout over the per-purchase cap is refused: no order, no payment", async () => {
    const { client, mandateId } = await setup({ perPurchaseCapMinor: 100, totalBudgetMinor: 1_000 });
    const search = await call(client, "search_catalog", { query: "earbuds" });
    const first = (search.structuredContent?.products ?? [])[0];
    if (!first) throw new Error("the seed catalog has no earbuds");
    const result = await call(client, "checkout", {
      productId: first.id,
      expectedPriceMinor: first.price.amountMinor,
      idempotencyKey: "contract-test-key-2",
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error).toMatchObject({ code: "OVER_PER_PURCHASE_CAP" });
    expect(await count("orders", mandateId)).toBe(0);
    expect(await count("payments", mandateId)).toBe(0);
    expect((await activity(mandateId)).at(-1)).toMatchObject({ action: "checkout", result: "refused", detail: { code: "OVER_PER_PURCHASE_CAP" } });
  });

  it("(5) a replayed checkout returns the same order and one payment row", async () => {
    const { client, mandateId } = await setup();
    const product = await eligibleProduct(client);
    const args = { productId: product.id, expectedPriceMinor: product.price, idempotencyKey: "contract-test-key-3" };
    const first = await call(client, "checkout", args);
    const second = await call(client, "checkout", args);
    expect(second.structuredContent?.order?.id).toBe(first.structuredContent?.order?.id);
    expect(await count("payments", mandateId)).toBe(1);
    expect(await count("orders", mandateId)).toBe(1);
  });

  it("(6) the same idempotency key with another product is refused", async () => {
    const { client } = await setup();
    const search = await call(client, "search_catalog", { query: "earbuds" });
    const [a, b] = (search.structuredContent?.products ?? []).filter((p) => p.eligibility.eligible);
    if (!a || !b) throw new Error("need two eligible products");
    const key = "contract-test-key-4";
    await call(client, "checkout", { productId: a.id, expectedPriceMinor: a.price.amountMinor, idempotencyKey: key });
    const result = await call(client, "checkout", { productId: b.id, expectedPriceMinor: b.price.amountMinor, idempotencyKey: key });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error?.code).toBe("IDEMPOTENCY_KEY_REUSED");
  });

  it("(7) an expired mandate: tools/list works, tools return MANDATE_EXPIRED (get_mandate too)", async () => {
    const { client, mandateId } = await setup();
    const ds = await getTestDataSource();
    await ds.query("UPDATE mandates SET expires_at = now() - interval '1 minute' WHERE id = $1", [mandateId]);

    expect((await client.listTools()).tools).toHaveLength(4);
    for (const [name, args] of [
      ["search_catalog", { query: "earbuds" }],
      ["get_mandate", {}],
    ] as const) {
      const result = await call(client, name, args);
      expect(result.isError).toBe(true);
      expect(result.structuredContent?.error).toMatchObject({ code: "MANDATE_EXPIRED" });
    }
    expect((await activity(mandateId)).map((a) => [a.action, a.result])).toEqual([
      ["search", "refused"],
      ["view_mandate", "refused"],
    ]);
  });

  it("(8) schema-invalid input returns VALIDATION_FAILED, changes nothing and writes one refused row", async () => {
    const { client, mandateId } = await setup();
    const result = await call(client, "checkout", { productId: "not-a-uuid", expectedPriceMinor: 1.5, extra: true });
    expect(result.isError).toBe(true);
    expect(result.structuredContent?.error?.code).toBe("VALIDATION_FAILED");
    expect(await count("orders", mandateId)).toBe(0);
    expect(await activity(mandateId)).toEqual([
      expect.objectContaining({ action: "checkout", result: "refused", detail: { code: "VALIDATION_FAILED" } }),
    ]);
  });

  it("(9) two concurrent checkouts with different keys over the budget place one order", async () => {
    const agent = await createAgent(testApp.baseUrl, alice, { perPurchaseCapMinor: 10_000, totalBudgetMinor: 12_000 });
    const [one, two] = await Promise.all([connect((await newKey(agent.mandateId)).secret), connect((await newKey(agent.mandateId)).secret)]);
    const product = await eligibleProduct(one);
    const results = await Promise.all(
      [one, two].map((client, n) =>
        call(client, "checkout", {
          productId: product.id,
          expectedPriceMinor: product.price,
          idempotencyKey: `contract-test-race-${n}`,
        }),
      ),
    );
    expect(results.filter((r) => !r.isError)).toHaveLength(1);
    expect(results.find((r) => r.isError)?.structuredContent?.error?.code).toBe("OVER_REMAINING_BUDGET");
    expect(await count("orders", agent.mandateId)).toBe(1);
  });

  it("accepts the built-in key too", async () => {
    const agent = await createAgent(testApp.baseUrl, alice);
    const client = await connect(agent.builtinKey);
    expect((await call(client, "get_mandate")).structuredContent?.mandate?.id).toBe(agent.mandateId);
  });
});
