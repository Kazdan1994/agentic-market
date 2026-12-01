import request from "supertest";

/**
 * A fixed set of (request, mandate profile) pairs. The same matrix ran on `main` before the
 * merchant trust guard to record `test/fixtures/pre-trust-guard-choices.json` (SC-003).
 */
export const REQUESTS = [
  "wireless running earbuds",
  "portable speaker",
  "headphones",
  "desk lamp",
  "wall clock",
  "chef knife",
  "yoga mat",
  "running bottle",
  "cookbook",
  "smart plug",
  "kitchen scale",
  "air purifier",
  "typescript book",
  "gps watch",
  "throw blanket",
] as const;

export const PROFILES = {
  everything: { categorySlugs: ["audio", "sports", "home", "books", "kitchen"], perPurchaseCapMinor: 10_000, totalBudgetMinor: 50_000 },
  active: { categorySlugs: ["audio", "sports"], perPurchaseCapMinor: 5_000, totalBudgetMinor: 15_000 },
  household: { categorySlugs: ["home", "kitchen"], perPurchaseCapMinor: 3_000, totalBudgetMinor: 15_000 },
  generous: { categorySlugs: ["audio", "sports", "home", "books", "kitchen"], perPurchaseCapMinor: 20_000, totalBudgetMinor: 50_000 },
} as const;

export type ProfileName = keyof typeof PROFILES;

export interface Choice {
  request: string;
  profile: ProfileName;
  outcome: string;
  merchant: string | null;
  product: string | null;
  unitPriceMinor: number | null;
}

/** Creates an agent, runs one request to completion and reports what was bought. */
export async function runChoice(baseUrl: string, cookie: string, profile: ProfileName, text: string): Promise<Choice> {
  const created = await request(baseUrl)
    .post("/v1/agents")
    .set("Cookie", cookie)
    .send({ name: "Matrix", ...PROFILES[profile], expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
  if (created.status !== 201) throw new Error(`create agent failed with ${created.status}: ${JSON.stringify(created.body)}`);
  const started = await request(baseUrl)
    .post(`/v1/mandates/${created.body.mandate.id}/runs`)
    .set("Cookie", cookie)
    .send({ request: text });
  if (started.status !== 202) throw new Error(`start run failed with ${started.status}: ${JSON.stringify(started.body)}`);

  const deadline = Date.now() + 30_000;
  for (;;) {
    const run = (await request(baseUrl).get(`/v1/runs/${started.body.id}`).set("Cookie", cookie).expect(200)).body;
    if (run.status === "completed") {
      if (!run.orderId) return { request: text, profile, outcome: run.outcome, merchant: null, product: null, unitPriceMinor: null };
      const order = (await request(baseUrl).get(`/v1/orders/${run.orderId}`).set("Cookie", cookie).expect(200)).body;
      return {
        request: text,
        profile,
        outcome: run.outcome,
        merchant: order.merchant.slug,
        product: order.product.name,
        unitPriceMinor: order.unitPrice.amountMinor,
      };
    }
    if (Date.now() > deadline) throw new Error(`run ${started.body.id} still running after 30 s`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

export const MATRIX: readonly { request: string; profile: ProfileName }[] = REQUESTS.flatMap((text) =>
  (Object.keys(PROFILES) as ProfileName[]).map((profile) => ({ request: text, profile })),
);
