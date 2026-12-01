import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/**
 * A scripted outside agent (SC-001). It needs only `MCP_URL` and `MCP_KEY`.
 * It lists the tools, searches, reads a product and the mandate, buys one eligible product,
 * retries that purchase, and tries a product above the per-purchase cap.
 */

interface Product {
  id: string;
  name: string;
  price: { amountMinor: number };
  eligibility: { eligible: boolean; reasonCode: string | null };
}

interface MandateOut {
  status: string;
  perPurchaseCap: { amountMinor: number };
  remaining: { amountMinor: number; currency: string };
  categories: { slug: string; name: string }[];
}

interface ToolResult {
  isError?: boolean;
  structuredContent?: {
    products?: Product[];
    product?: Product;
    mandate?: MandateOut;
    order?: { id: string };
    error?: { code: string };
  };
}

class DemoFailure extends Error {}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new DemoFailure(`Set ${name}. Usage: MCP_URL=http://localhost:5173/mcp MCP_KEY=amk_... npm run mcp-demo -w apps/api`);
  return value;
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new DemoFailure(message);
}

async function main(): Promise<void> {
  const url = requireEnv("MCP_URL");
  const key = requireEnv("MCP_KEY");

  const client = new Client({ name: "mcp-demo", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${key}` } } }),
  );
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  const { tools } = await client.listTools();
  console.log(`Tools (${tools.length}): ${tools.map((tool) => tool.name).join(", ")}`);
  expect(tools.length === 4, `Expected 4 tools, got ${tools.length}.`);

  const mandate = (await call("get_mandate")).structuredContent?.mandate;
  expect(mandate, "get_mandate returned no mandate.");
  const cap = mandate.perPurchaseCap.amountMinor;
  console.log(
    `Mandate: ${mandate.status}, cap ${cap}, remaining ${mandate.remaining.amountMinor} ${mandate.remaining.currency} (minor units)`,
  );

  const found = new Map<string, Product>();
  for (const category of mandate.categories) {
    const search = await call("search_catalog", { query: category.name, category: category.slug, limit: 50 });
    for (const product of search.structuredContent?.products ?? []) found.set(product.id, product);
  }
  const products = [...found.values()];
  console.log(`Search: ${products.length} products in the mandate's categories`);

  const eligible = products.filter((product) => product.eligibility.eligible).sort((a, b) => a.price.amountMinor - b.price.amountMinor)[0];
  expect(eligible, "No eligible product found for this mandate.");
  const viewed = (await call("get_product", { productId: eligible.id })).structuredContent?.product;
  expect(viewed, "get_product returned no product.");
  console.log(`Product: ${viewed.name} at ${viewed.price.amountMinor}`);

  const purchase = { productId: eligible.id, expectedPriceMinor: viewed.price.amountMinor, idempotencyKey: `mcp-demo-${randomUUID()}` };
  const first = await call("checkout", purchase);
  expect(!first.isError, `Checkout failed: ${JSON.stringify(first.structuredContent)}`);
  const orderId = first.structuredContent?.order?.id;
  expect(orderId, "Checkout returned no order.");
  console.log(`Order placed: ${orderId}`);

  const retry = await call("checkout", purchase);
  expect(!retry.isError && retry.structuredContent?.order?.id === orderId, "A retry with the same idempotencyKey must return the same order.");
  console.log("Retry with the same idempotencyKey: same order");

  const tooExpensive = products.find((product) => product.price.amountMinor > cap);
  expect(tooExpensive, "No product above the per-purchase cap in the mandate's categories. Create the agent with a lower cap.");
  const refused = await call("checkout", {
    productId: tooExpensive.id,
    expectedPriceMinor: tooExpensive.price.amountMinor,
    idempotencyKey: `mcp-demo-${randomUUID()}`,
  });
  const code = refused.structuredContent?.error?.code;
  expect(refused.isError && code === "OVER_PER_PURCHASE_CAP", `Expected OVER_PER_PURCHASE_CAP, got ${JSON.stringify(refused.structuredContent)}`);
  console.log(`Above the cap: refused with ${code}`);

  await client.close();
  console.log("Demo complete.");
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    console.error(error instanceof DemoFailure ? error.message : error);
    process.exit(1);
  },
);
