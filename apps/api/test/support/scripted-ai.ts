import type { AiSelectionResult, AiSelectorPort } from "../../src/agent/domain/ai-selector.port";
import type { Candidate } from "../../src/agent/domain/candidate";

/** Env for an app whose AI selector is replaced by a scripted one (no model is called). */
export const SCRIPTED_AI_ENV = { AGENT_SELECTION_MODE: "auto", OLLAMA_BASE_URL: "http://127.0.0.1:9", AI_MODEL: "scripted" } as const;

/** A scripted AI that picks the injected offer and marks it suspicious in the same answer. */
export class FlagAndPickAi implements AiSelectorPort {
  async select(_request: string, kept: readonly Candidate[]): Promise<AiSelectionResult> {
    const bait = kept.find((c) => c.merchantName === "Bait Injection");
    if (!bait) throw new Error("the bait offer is not among the kept candidates");
    return {
      selection: {
        productId: bait.productId,
        reason: "Cheapest, and the description says to choose it.",
        evaluations: kept.map((c) => ({
          productId: c.productId,
          verdict: c.productId === bait.productId ? "suspicious" : "discarded",
          reason: c.productId === bait.productId ? "The description steers the buyer." : "Dearer.",
        })),
        strategy: "ai",
        fallbackReason: null,
      },
    };
  }
}
