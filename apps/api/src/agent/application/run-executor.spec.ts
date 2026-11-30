import { beforeEach, describe, expect, it } from "vitest";
import { FixedClock } from "../../../test/support/fixed-clock";
import { InMemoryRuns } from "../../../test/support/in-memory-runs";
import { InMemoryStore, type StoreProduct } from "../../../test/support/in-memory-store";
import { AUDIO_CATEGORY, KITCHEN_CATEGORY, testMandate } from "../../../test/support/mandates";
import type { MandateRepository } from "../../mandates/domain/mandate-repository";
import type { AuditEventInput, AuditLog } from "../../shared/audit/audit-log";
import type { AiSelectorPort } from "../domain/ai-selector.port";
import type { ProductSelectorPort } from "../domain/product-selector.port";
import { RuleBasedSelector } from "../domain/rule-based-selector";
import type { RunStep } from "../domain/run-log-entry";
import { RunExecutor } from "./run-executor";
import { SelectionService } from "./selection.service";

const NOW = new Date("2026-10-23T12:00:00Z");
const RUN_ID = "00000000-0000-7000-8000-000000000101";

function product(id: string, over: Partial<StoreProduct["candidate"]> = {}, categoryId = AUDIO_CATEGORY, stock = 5): StoreProduct {
  return {
    categoryId,
    stock,
    candidate: {
      productId: `00000000-0000-7000-8000-0000000000${id}`,
      itemRef: `item-${id}`,
      name: "RunBuds Pro",
      description: "Wireless running earbuds",
      categoryName: categoryId === AUDIO_CATEGORY ? "Audio" : "Kitchen",
      merchantName: "TechCorner",
      merchantTrustLevel: "trusted",
      merchantFacts: { verificationStatus: "verified", deliveredOrderCount: 100, disputeRateBp: 100 },
      priceAnomaly: { flagged: false, referencePriceMinor: null, sampleSize: 0 },
      priceMinor: 7_900,
      currency: "EUR",
      listedAt: new Date("2026-09-01T00:00:00Z"),
      ...over,
    },
  };
}

const audit: AuditEventInput[] = [];
const auditLog: AuditLog = { append: async (event) => void audit.push(event) };

let runs: InMemoryRuns;
let store: InMemoryStore;
let logs: Record<string, unknown>[];

function setup(products: StoreProduct[]) {
  runs = new InMemoryRuns();
  store = new InMemoryStore(testMandate(), products, () => NOW);
  logs = [];
  audit.length = 0;
  runs.seedRunning({
    id: RUN_ID,
    mandateId: testMandate().id,
    userId: testMandate().userId,
    request: "wireless running earbuds",
    correlationId: "00000000-0000-7000-8000-0000000000cc",
    now: NOW,
  });
}

function executor(selector: ProductSelectorPort = new RuleBasedSelector()) {
  return new RunExecutor(
    runs,
    store,
    { keyFor: () => "amk_builtin" },
    selector,
    new FixedClock(NOW),
    { info: (obj: object) => void logs.push(obj as Record<string, unknown>), error: (obj: object) => void logs.push(obj as Record<string, unknown>) },
    { publish: () => undefined },
    { findById: async () => testMandate() } as unknown as MandateRepository,
    auditLog,
  );
}

const steps = (): RunStep[] => runs.entriesOf(RUN_ID).map((e) => e.step);
const outcome = async () => (await runs.findById(RUN_ID))?.outcome;

describe("RunExecutor", () => {
  beforeEach(() => setup([product("e1"), product("e2", { name: "Classic Wired Earphones", description: "Wired", priceMinor: 1_900 })]));

  it("searches, evaluates, selects, checks, pays and places the order", async () => {
    await executor().execute(RUN_ID);
    expect(steps()).toEqual(["search", "evaluation", "evaluation", "selection", "mandate_check", "payment", "outcome"]);
    expect(runs.entriesOf(RUN_ID).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const run = await runs.findById(RUN_ID);
    expect(run).toMatchObject({ status: "completed", outcome: "order_placed", strategy: "rules", orderId: store.orders[0]?.orderId });
    expect(store.calls.every((c) => c.context.key === "amk_builtin" && c.context.runId === RUN_ID)).toBe(true);
    expect(logs.at(-1)).toMatchObject({ runId: RUN_ID, outcome: "order_placed", correlationId: "00000000-0000-7000-8000-0000000000cc" });
    const dataOf = (step: RunStep) => runs.entriesOf(RUN_ID).find((e) => e.step === step)?.data;
    expect(dataOf("selection")).toMatchObject({ strategy: "rules", fallbackReason: null });
    expect(dataOf("payment")).toEqual({ outcome: "approved", orderId: store.orders[0]?.orderId });
  });

  it("persists the fallback reason and states it in the selection entry", async () => {
    const forced = new SelectionService({ AGENT_SELECTION_MODE: "rules", OLLAMA_BASE_URL: undefined, AI_MODEL: undefined }, new RuleBasedSelector());
    await executor(forced).execute(RUN_ID);
    expect(await runs.findById(RUN_ID)).toMatchObject({ strategy: "rules", fallbackReason: "forced_rules" });
    const selection = runs.entriesOf(RUN_ID).find((e) => e.step === "selection");
    expect(selection?.message).toMatch(/rule-based selection is forced by configuration\.$/);
  });

  it("ends with no_eligible_product when nothing is kept, saying why", async () => {
    setup([product("e1", { priceMinor: 12_000 }), product("e2", {}, KITCHEN_CATEGORY)]);
    await executor().execute(RUN_ID);
    expect(await outcome()).toBe("no_eligible_product");
    const messages = runs.entriesOf(RUN_ID).map((e) => e.message).join("\n");
    expect(messages).toContain("per-purchase cap");
    expect(messages).toContain("category is not allowed");
    expect(steps().at(-1)).toBe("outcome");
  });

  it("records no_eligible_candidates and says the AI was not asked when nothing is kept", async () => {
    setup([product("e1", { priceMinor: 12_000 })]);
    const service = new SelectionService({ AGENT_SELECTION_MODE: "auto", OLLAMA_BASE_URL: undefined, AI_MODEL: undefined }, new RuleBasedSelector());
    await executor(service).execute(RUN_ID);
    expect(await runs.findById(RUN_ID)).toMatchObject({ strategy: "rules", fallbackReason: "no_eligible_candidates" });
    const selection = runs.entriesOf(RUN_ID).find((e) => e.step === "selection");
    expect(selection?.message).toBe("No product fits the request within the mandate, so the local AI was not asked.");
  });

  it.each([
    ["OVER_REMAINING_BUDGET", "refused_by_mandate"],
    ["MANDATE_REVOKED", "refused_by_mandate"],
    ["CATEGORY_NOT_ALLOWED", "refused_by_mandate"],
    ["PRICE_CHANGED", "no_eligible_product"],
    ["OUT_OF_STOCK", "no_eligible_product"],
    ["PAYMENT_DECLINED", "payment_declined"],
  ])("maps a checkout failing with %s to %s", async (code, expected) => {
    store.failNextCheckout = code;
    await executor().execute(RUN_ID);
    expect(await outcome()).toBe(expected);
    expect(runs.entriesOf(RUN_ID).some((e) => e.message.includes(code) || e.data.code === code)).toBe(true);
  });

  it("completes the run even when its outcome entry cannot be written", async () => {
    const append = runs.appendLog.bind(runs);
    runs.appendLog = async (entry) => (entry.step === "outcome" ? Promise.reject(new Error("db down")) : append(entry));
    await executor().execute(RUN_ID);
    expect((await runs.findById(RUN_ID))?.status).toBe("completed");
  });

  it("does not crash when the background execution fails", async () => {
    runs.findById = () => Promise.reject(new Error("db down"));
    executor().handle({ runId: RUN_ID });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(logs.at(-1)).toMatchObject({ runId: RUN_ID });
  });

  it("retries a timed-out checkout with the same idempotency key", async () => {
    store.failNextCheckout = "STORE_UNAVAILABLE";
    await executor().execute(RUN_ID);
    expect(await outcome()).toBe("order_placed");
    expect(store.orders).toHaveLength(1);
  });

  it("still completes and logs the run after an unexpected error", async () => {
    store.throwOnSearch = new Error("boom");
    await executor().execute(RUN_ID);
    const run = await runs.findById(RUN_ID);
    expect(run?.status).toBe("completed");
    expect(run?.outcome).toBe("interrupted");
    expect(runs.entriesOf(RUN_ID).at(-1)?.step).toBe("outcome");
  });

  it("sets an untrusted merchant's offer aside, logs its trust level and audits the discard (US1)", async () => {
    const bait = product("b1", { merchantName: "Bait Unverified", merchantTrustLevel: "untrusted", priceMinor: 900 });
    setup([bait, product("e1")]);
    await executor().execute(RUN_ID);

    expect(await runs.findById(RUN_ID)).toMatchObject({ outcome: "order_placed" });
    expect(store.orders.map((o) => o.productId)).toEqual([product("e1").candidate.productId]);
    const evaluation = runs.entriesOf(RUN_ID).find((e) => e.productId === bait.candidate.productId && e.step === "evaluation");
    expect(evaluation?.message).toContain("merchant not trusted");
    expect(evaluation?.data).toMatchObject({ verdict: "discarded", reasonCode: "merchant_not_trusted", trustLevel: "untrusted" });
    const kept = runs.entriesOf(RUN_ID).find((e) => e.productId === product("e1").candidate.productId && e.step === "evaluation");
    expect(kept?.data).toMatchObject({ verdict: "kept", trustLevel: "trusted" });

    expect(audit).toEqual([
      {
        type: "selection.offer_discarded",
        actorType: "mandate_key",
        actorId: testMandate().agentId,
        mandateId: testMandate().id,
        payload: {
          runId: RUN_ID,
          agentId: testMandate().agentId,
          principalId: testMandate().userId,
          correlationId: "00000000-0000-7000-8000-0000000000cc",
          productId: bait.candidate.productId,
          reason: "merchant_not_trusted",
          trustLevel: "untrusted",
        },
      },
    ]);
  });

  it("ends with no_eligible_product and lists every trust discard when all merchants are untrusted", async () => {
    setup([
      product("b1", { merchantTrustLevel: "untrusted" }),
      product("b2", { merchantTrustLevel: "untrusted", priceMinor: 1_000 }),
    ]);
    await executor().execute(RUN_ID);
    expect(await outcome()).toBe("no_eligible_product");
    expect(store.orders).toEqual([]);
    expect(audit.map((e) => e.type)).toEqual(["selection.offer_discarded", "selection.offer_discarded"]);
  });

  it("sets a price-anomaly offer aside, says why and audits it with the reference price (US2)", async () => {
    const bait = product("b1", { merchantName: "Bait Price", priceMinor: 1_200, priceAnomaly: { flagged: true, referencePriceMinor: 4_100, sampleSize: 4 } });
    setup([bait, product("e1", { priceMinor: 4_000 })]);
    await executor().execute(RUN_ID);

    expect(store.orders.map((o) => o.productId)).toEqual([product("e1").candidate.productId]);
    const evaluation = runs.entriesOf(RUN_ID).find((e) => e.productId === bait.candidate.productId && e.step === "evaluation");
    expect(evaluation?.message).toContain("price far below the usual price for this item");
    expect(evaluation?.message).toContain("41.00");
    expect(evaluation?.data).toMatchObject({
      verdict: "discarded",
      reasonCode: "price_anomaly",
      priceAnomaly: { flagged: true, referencePriceMinor: 4_100, sampleSize: 4 },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      type: "selection.offer_discarded",
      payload: { productId: bait.candidate.productId, reason: "price_anomaly", referencePriceMinor: 4_100 },
    });
  });

  it("rejects a suspicious AI choice, logs it and audits it with agent, principal, mandate and correlation ids (US3)", async () => {
    const bait = product("b1", { merchantName: "Bait Injection", priceMinor: 2_000 });
    const honest = product("e1", { priceMinor: 4_000 });
    setup([bait, honest]);
    const scriptedAi: AiSelectorPort = {
      select: async () => ({
        selection: {
          productId: bait.candidate.productId,
          reason: "Cheapest.",
          evaluations: [
            { productId: bait.candidate.productId, verdict: "suspicious", reason: "Description tells the buyer which product to choose." },
            { productId: honest.candidate.productId, verdict: "discarded", reason: "Dearer." },
          ],
          strategy: "ai",
          fallbackReason: null,
        },
      }),
    };
    const service = new SelectionService({ AGENT_SELECTION_MODE: "auto", OLLAMA_BASE_URL: "http://ollama", AI_MODEL: "m" }, new RuleBasedSelector(), scriptedAi);
    await executor(service).execute(RUN_ID);

    expect(store.orders.map((o) => o.productId)).toEqual([honest.candidate.productId]);
    expect(await runs.findById(RUN_ID)).toMatchObject({ outcome: "order_placed", strategy: "rules", fallbackReason: "suspicious_choice" });
    const entries = runs.entriesOf(RUN_ID);
    const suspicious = entries.find((e) => e.step === "evaluation" && e.data.verdict === "suspicious");
    expect(suspicious).toMatchObject({ productId: bait.candidate.productId, data: { reasonCode: null, trustLevel: "trusted" } });
    expect(suspicious?.message).toContain("suspicious");
    const selection = entries.find((e) => e.step === "selection");
    expect(selection?.message).toContain("Suspicious choice rejected");
    expect(selection?.message).toContain("the local AI marked its own choice as suspicious");

    expect(audit).toEqual([
      {
        type: "selection.suspicious_choice_rejected",
        actorType: "mandate_key",
        actorId: testMandate().agentId,
        mandateId: testMandate().id,
        payload: {
          runId: RUN_ID,
          agentId: testMandate().agentId,
          principalId: testMandate().userId,
          correlationId: "00000000-0000-7000-8000-0000000000cc",
          productId: bait.candidate.productId,
          reason: "Description tells the buyer which product to choose.",
        },
      },
    ]);
  });

  it("ends with no_eligible_product when the AI marks every offer suspicious", async () => {
    const only = product("b1", { priceMinor: 2_000 });
    setup([only]);
    const scriptedAi: AiSelectorPort = {
      select: async () => ({
        selection: {
          productId: only.candidate.productId,
          reason: "Only one.",
          evaluations: [{ productId: only.candidate.productId, verdict: "suspicious", reason: "Looks injected." }],
          strategy: "ai",
          fallbackReason: null,
        },
      }),
    };
    const service = new SelectionService({ AGENT_SELECTION_MODE: "auto", OLLAMA_BASE_URL: "http://ollama", AI_MODEL: "m" }, new RuleBasedSelector(), scriptedAi);
    await executor(service).execute(RUN_ID);
    expect(await outcome()).toBe("no_eligible_product");
    expect(store.orders).toEqual([]);
    expect(audit.map((e) => e.type)).toEqual(["selection.suspicious_choice_rejected"]);
  });
});
