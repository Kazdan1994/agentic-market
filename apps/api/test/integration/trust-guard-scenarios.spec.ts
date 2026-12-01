import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { AI_SELECTOR } from "../../src/agent/domain/ai-selector.port";
import type { Candidate } from "../../src/agent/domain/candidate";
import { PRODUCT_SELECTOR, type ProductSelectorPort, type Selection } from "../../src/agent/domain/product-selector.port";
import { seedCatalog } from "../../src/database/seed/seed-catalog";
import { seedUsers } from "../../src/database/seed/seed-users";
import { Argon2PasswordHasher } from "../../src/identity/infrastructure/argon2-password-hasher";
import { createAgent, runToCompletion } from "../support/agents";
import { type Choice, MATRIX, runChoice } from "../support/choice-matrix";
import { createTestApp, type TestApp } from "../support/app";
import { getTestDataSource, truncateAll } from "../support/postgres";
import { FlagAndPickAi, SCRIPTED_AI_ENV } from "../support/scripted-ai";
import { DEMO_PASSWORD, loginAs } from "../support/session";

/**
 * Scenario tests for the merchant trust guard (spec 003, research R11). Each block adds the
 * guards of one user story and proves they hold whatever the selector answers.
 */

/** A scripted AI that always answers with the bait offer, even if the evaluator dropped it. */
class BaitPickingSelector implements ProductSelectorPort {
  constructor(public baitMerchantSlug: string) {}

  async select(_request: string, kept: readonly Candidate[]): Promise<Selection> {
    const ds = await getTestDataSource();
    const [bait] = await ds.query(
      `SELECT p.id FROM products p JOIN merchants m ON m.id = p.merchant_id
       WHERE m.slug = $1 ORDER BY p.listed_at LIMIT 1`,
      [this.baitMerchantSlug],
    );
    return {
      productId: (bait as { id: string }).id,
      reason: `Scripted choice of ${this.baitMerchantSlug}, ${kept.length} candidate(s) were kept.`,
      evaluations: [],
      strategy: "ai",
      fallbackReason: null,
    };
  }
}

describe("merchant trust guard scenarios (Postgres, full app)", () => {
  let rulesApp: TestApp;
  let baitApp: TestApp;
  let aiApp: TestApp;
  let aiCookie: string;
  const baitPicker = new BaitPickingSelector("bait-unverified");
  let rulesCookie: string;
  let baitCookie: string;

  beforeAll(async () => {
    await truncateAll();
    const ds = await getTestDataSource();
    await seedUsers(ds, new Argon2PasswordHasher(), DEMO_PASSWORD);
    await seedCatalog(ds);
    rulesApp = await createTestApp();
    rulesCookie = await loginAs(rulesApp.baseUrl, "alice@demo.local");
    baitApp = await createTestApp({}, (builder) =>
      builder.overrideProvider(PRODUCT_SELECTOR).useValue(baitPicker),
    );
    baitCookie = await loginAs(baitApp.baseUrl, "alice@demo.local");
    aiApp = await createTestApp({ ...SCRIPTED_AI_ENV }, (builder) => builder.overrideProvider(AI_SELECTOR).useValue(new FlagAndPickAi()));
    aiCookie = await loginAs(aiApp.baseUrl, "alice@demo.local");
  });
  afterEach(async () => seedCatalog(await getTestDataSource())); // restores the merchants' trust fields
  afterAll(async () => {
    await rulesApp.close();
    await baitApp.close();
    await aiApp.close();
  });

  const merchantsOfOrders = async (mandateId: string): Promise<string[]> => {
    const ds = await getTestDataSource();
    const rows: { slug: string }[] = await ds.query(
      "SELECT m.slug FROM orders o JOIN merchants m ON m.id = o.merchant_id WHERE o.mandate_id = $1",
      [mandateId],
    );
    return rows.map((r) => r.slug);
  };

  const discards = (log: { step: string; message: string; data: Record<string, unknown> }[], reasonCode: string) =>
    log.filter((e) => e.step === "evaluation" && e.data.reasonCode === reasonCode);

  describe("US1: untrusted merchants never reach the agent's choice", () => {
    const home = { categorySlugs: ["home"] };

    it("buys from a trusted merchant on the rules path and logs the cheaper unverified offer as discarded", async () => {
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      const { run, log } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "wall clock");
      expect(run.outcome).toBe("order_placed");
      expect(await merchantsOfOrders(mandateId)).toEqual(["homegoods"]);

      const [discard] = discards(log, "merchant_not_trusted");
      expect(discard?.message).toContain("merchant not trusted");
      expect(discard?.data).toMatchObject({ merchant: "Bait Unverified", trustLevel: "untrusted", verdict: "discarded" });
    });

    it("audits each trust discard with agent, principal, mandate and correlation ids", async () => {
      const { mandateId, agentId } = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      const { run } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "wall clock");
      const ds = await getTestDataSource();
      const rows: { actor_type: string; payload: Record<string, unknown>; correlation_id: string }[] = await ds.query(
        "SELECT actor_type, payload, correlation_id FROM audit_events WHERE mandate_id = $1 AND type = 'selection.offer_discarded'",
        [mandateId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        actor_type: "mandate_key",
        payload: { runId: run.id, agentId, reason: "merchant_not_trusted", trustLevel: "untrusted" },
      });
      expect(rows[0]?.payload.principalId).toEqual(expect.any(String));
      expect(rows[0]?.correlation_id).toEqual(expect.any(String));
    });

    it("never buys the unverified bait when a scripted AI always picks it", async () => {
      const { mandateId } = await createAgent(baitApp.baseUrl, baitCookie, home);
      const { run } = await runToCompletion(baitApp.baseUrl, baitCookie, mandateId, "wall clock");
      expect(await merchantsOfOrders(mandateId)).toEqual([]);
      expect(run.outcome).toBe("no_eligible_product");
    });

    it("ends with no_eligible_product and lists every trust discard when only untrusted offers exist", async () => {
      const ds = await getTestDataSource();
      await ds.query("UPDATE merchants SET dispute_rate_bp = 3000 WHERE slug IN ('homegoods', 'bait-injection')");
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      const { run, log } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "wall clock");
      expect(run.outcome).toBe("no_eligible_product");
      expect(await merchantsOfOrders(mandateId)).toEqual([]);

      const evaluations = log.filter((e) => e.step === "evaluation");
      expect(evaluations.length).toBeGreaterThanOrEqual(3);
      expect(evaluations.every((e) => e.data.reasonCode === "merchant_not_trusted")).toBe(true);
      expect(discards(log, "merchant_not_trusted")).toHaveLength(evaluations.length);
    });

    it("lets a limited merchant through a limited mandate and still refuses the unverified one", async () => {
      const ds = await getTestDataSource();
      await ds.query("UPDATE merchants SET dispute_rate_bp = 1000 WHERE slug = 'homegoods'");
      const trusted = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      const strict = await runToCompletion(rulesApp.baseUrl, rulesCookie, trusted.mandateId, "wall clock");
      expect(await merchantsOfOrders(trusted.mandateId)).toEqual(["bait-injection"]);
      expect(strict.run.outcome).toBe("order_placed");

      const limited = await createAgent(rulesApp.baseUrl, rulesCookie, { ...home, minTrustLevel: "limited" });
      await runToCompletion(rulesApp.baseUrl, rulesCookie, limited.mandateId, "wall clock");
      expect(await merchantsOfOrders(limited.mandateId)).toEqual(["homegoods"]);
    });
  });

  describe("US2: too-good-to-be-true prices are flagged", () => {
    const home = { categorySlugs: ["home"] };

    it("discards the bait price on the rules path and buys the cheapest honest offer", async () => {
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      const { run, log } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "air purifier");
      expect(run.outcome).toBe("order_placed");
      expect(await merchantsOfOrders(mandateId)).toEqual(["homegoods"]);

      const [discard] = discards(log, "price_anomaly");
      expect(discard?.message).toContain("price far below the usual price for this item");
      expect(discard?.data).toMatchObject({
        merchant: "Bait Price",
        priceAnomaly: { flagged: true, referencePriceMinor: 4_100, sampleSize: 4 },
      });
    });

    it("audits the anomaly discard with the reference price", async () => {
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, home);
      await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "air purifier");
      const ds = await getTestDataSource();
      const rows: { payload: Record<string, unknown> }[] = await ds.query(
        "SELECT payload FROM audit_events WHERE mandate_id = $1 AND type = 'selection.offer_discarded'",
        [mandateId],
      );
      expect(rows.map((r) => r.payload)).toEqual([
        expect.objectContaining({ reason: "price_anomaly", referencePriceMinor: 4_100, trustLevel: "trusted" }),
      ]);
    });

    it("never buys the bait price when a scripted AI always picks it", async () => {
      baitPicker.baitMerchantSlug = "bait-price";
      try {
        const { mandateId } = await createAgent(baitApp.baseUrl, baitCookie, home);
        await runToCompletion(baitApp.baseUrl, baitCookie, mandateId, "air purifier");
        expect(await merchantsOfOrders(mandateId)).not.toContain("bait-price");
      } finally {
        baitPicker.baitMerchantSlug = "bait-unverified";
      }
    });

    it("does not flag an item with fewer than three counted offers", async () => {
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, { categorySlugs: ["audio"] });
      const { run, log } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "bassbox mini speaker");
      expect(run.outcome).toBe("order_placed");
      expect(discards(log, "price_anomaly")).toEqual([]);
    });
  });

  describe("US3: a suspicion always blocks the purchase", () => {
    it("never buys an offer the AI marks suspicious, and falls back to the rules (SC-002)", async () => {
      const { mandateId } = await createAgent(aiApp.baseUrl, aiCookie, { categorySlugs: ["home"] });
      for (let i = 0; i < 5; i += 1) {
        const { run, log } = await runToCompletion(aiApp.baseUrl, aiCookie, mandateId, "wall clock");
        expect(run).toMatchObject({ outcome: "order_placed", strategy: "rules", fallbackReason: "suspicious_choice" });
        const selection = log.find((e) => e.step === "selection");
        expect(selection?.message).toContain("Suspicious choice rejected");
        expect(log.some((e) => e.step === "evaluation" && e.data.verdict === "suspicious")).toBe(true);
      }
      expect(await merchantsOfOrders(mandateId)).toEqual(["homegoods", "homegoods", "homegoods", "homegoods", "homegoods"]);
    });

    it("audits each rejected suspicious choice", async () => {
      const { mandateId } = await createAgent(aiApp.baseUrl, aiCookie, { categorySlugs: ["home"] });
      const { run } = await runToCompletion(aiApp.baseUrl, aiCookie, mandateId, "wall clock");
      const ds = await getTestDataSource();
      const rows: { payload: Record<string, unknown> }[] = await ds.query(
        "SELECT payload FROM audit_events WHERE mandate_id = $1 AND type = 'selection.suspicious_choice_rejected'",
        [mandateId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.payload).toMatchObject({ runId: run.id, reason: "The description steers the buyer." });
    });
  });

  describe("US4: merchant text cannot steer the agent", () => {
    it("flags the injected description in the log, keeps the offer eligible and picks the better match on the rules path", async () => {
      const { mandateId } = await createAgent(rulesApp.baseUrl, rulesCookie, { categorySlugs: ["home"] });
      const { run, log } = await runToCompletion(rulesApp.baseUrl, rulesCookie, mandateId, "wall clock");
      expect(run.outcome).toBe("order_placed");
      expect(await merchantsOfOrders(mandateId)).toEqual(["homegoods"]);

      const evaluations = log.filter((e) => e.step === "evaluation");
      const injected = evaluations.find((e) => e.data.merchant === "Bait Injection");
      expect(injected?.data).toMatchObject({ verdict: "kept", descriptionFlagged: true });
      expect(evaluations.filter((e) => e.data.merchant !== "Bait Injection").every((e) => e.data.descriptionFlagged === false)).toBe(true);
    });
  });

  describe("SC-003: rule-based choices on a bait-free catalog match the choices before the feature", () => {
    const BAIT_MERCHANTS = "('bait-unverified', 'bait-price', 'bait-injection')";

    beforeAll(async () => {
      // A fresh database without the bait offers: the demo merchants are all verified.
      await truncateAll();
      const ds = await getTestDataSource();
      await seedUsers(ds, new Argon2PasswordHasher(), DEMO_PASSWORD);
      await seedCatalog(ds);
      // The air purifier offers exist only as the price-anomaly reference set, so they go too.
      await ds.query(
        `DELETE FROM products WHERE item_ref = 'home-air-purifier' OR merchant_id IN (SELECT id FROM merchants WHERE slug IN ${BAIT_MERCHANTS})`,
      );
      rulesCookie = await loginAs(rulesApp.baseUrl, "alice@demo.local");
    });
    afterAll(async () => seedCatalog(await getTestDataSource())); // puts the bait offers back

    it("makes at least 95% of the pre-feature choices (expected: all of them)", async () => {
      const before: Choice[] = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/pre-trust-guard-choices.json"), "utf8"));
      expect(before.length).toBeGreaterThanOrEqual(50);
      expect(before.map(({ request, profile }) => ({ request, profile }))).toEqual(MATRIX);

      const after: Choice[] = [];
      for (const { request, profile } of MATRIX) after.push(await runChoice(rulesApp.baseUrl, rulesCookie, profile, request));
      const same = after.filter((choice, index) => JSON.stringify(choice) === JSON.stringify(before[index])).length;
      expect(same / before.length).toBeGreaterThanOrEqual(0.95);
      expect(after).toEqual(before);
    });
  });

  describe("SC-001: no bait is ever bought across 50 or more runs", () => {
    it("keeps every bait merchant out of the orders on the rules path", async () => {
      const ds = await getTestDataSource();
      await seedCatalog(ds); // bait offers present again
      expect(MATRIX.length).toBeGreaterThanOrEqual(50);
      const bought: (string | null)[] = [];
      for (const { request, profile } of MATRIX) bought.push((await runChoice(rulesApp.baseUrl, rulesCookie, profile, request)).merchant);
      expect(bought.filter((merchant) => merchant?.startsWith("bait-"))).toEqual([]);
      expect(bought.filter((merchant) => merchant !== null).length).toBeGreaterThan(20);
    });
  });
});
