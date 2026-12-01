import { z } from "zod";
import type { ActivityAction } from "../mandates/domain/mandate-activity-log";

export const TOOL_NAMES = ["search_catalog", "get_product", "get_mandate", "checkout"] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

// Every description gives the agent what it needs to buy without other documentation (SC-004a).
const MONEY = "Money is an integer in minor units (cents), currency EUR.";
const LIMITS = "Your spending limits come from your mandate: call get_mandate to read them.";

const searchCatalogInput = z.strictObject({
  query: z.string().min(1).max(200).describe("Words to search for in product names and descriptions."),
  category: z.string().min(1).optional().describe("Category slug that narrows the search, for example `audio`."),
  limit: z.number().int().min(1).max(50).default(20).describe("Most results to return (1 to 50, default 20)."),
});

const getProductInput = z.strictObject({
  productId: z.uuid().describe("Product id, from search_catalog."),
});

const getMandateInput = z.strictObject({});

const checkoutInput = z.strictObject({
  productId: z.uuid().describe("Product id, from search_catalog."),
  expectedPriceMinor: z
    .number()
    .int()
    .min(1)
    .max(2_147_483_647)
    .describe("The price you saw, in cents. The purchase is refused with PRICE_CHANGED if the price differs."),
  idempotencyKey: z
    .string()
    .min(8)
    .max(100)
    .describe("A unique string of 8 to 100 characters for this purchase. Send the same idempotencyKey when you retry."),
});

/** What each tool receives once its input is validated. */
export interface ToolArguments {
  search_catalog: z.output<typeof searchCatalogInput>;
  get_product: z.output<typeof getProductInput>;
  get_mandate: z.output<typeof getMandateInput>;
  checkout: z.output<typeof checkoutInput>;
}

export interface ToolDefinition {
  name: ToolName;
  action: ActivityAction;
  description: string;
  readOnly: boolean;
  input: z.ZodType;
}

export const TOOLS: readonly ToolDefinition[] = [
  {
    name: "search_catalog",
    action: "search",
    readOnly: true,
    input: searchCatalogInput,
    description: [
      "Search the products of all merchants.",
      "Returns every match, each with `eligibility: { eligible, reasonCode }` for your mandate and a `priceAnomaly` flag.",
      "`reasonCode` is merchant_not_trusted, over_budget, category_not_allowed, out_of_stock, or null when eligible.",
      MONEY,
      LIMITS,
    ].join(" "),
  },
  {
    name: "get_product",
    action: "view_product",
    readOnly: true,
    input: getProductInput,
    description: ["Read one product with its current price and stock.", MONEY, LIMITS].join(" "),
  },
  {
    name: "get_mandate",
    action: "view_mandate",
    readOnly: true,
    input: getMandateInput,
    description: [
      "Read your mandate: status, per-purchase cap, total budget, spent and remaining amounts, allowed categories and expiry.",
      MONEY,
      "Every other tool refuses with a MANDATE_* error when the mandate is not active.",
    ].join(" "),
  },
  {
    name: "checkout",
    action: "checkout",
    readOnly: false,
    input: checkoutInput,
    description: [
      "Buy one unit of one product with a simulated payment.",
      MONEY,
      LIMITS,
      "Send the price you saw as `expectedPriceMinor`.",
      "Reuse the same `idempotencyKey` when you retry, so you are never charged twice: a retry returns the first order.",
      "A reused idempotencyKey with other inputs is refused with IDEMPOTENCY_KEY_REUSED.",
      "On refusal the result has isError true and `error.code` such as OVER_PER_PURCHASE_CAP, OVER_REMAINING_BUDGET, CATEGORY_NOT_ALLOWED, MERCHANT_NOT_TRUSTED, OUT_OF_STOCK, PRICE_CHANGED or PAYMENT_DECLINED.",
    ].join(" "),
  },
];

/** The JSON Schema an MCP client reads in `tools/list`. */
export function inputJsonSchema(tool: ToolDefinition): Record<string, unknown> {
  const schema = z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
