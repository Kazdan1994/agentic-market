import { Inject, Injectable, Optional } from "@nestjs/common";
import { APP_CONFIG, type AppConfig } from "../../shared/config/app-config";
import { AI_SELECTOR, type AiSelectorPort } from "../domain/ai-selector.port";
import type { Candidate } from "../domain/candidate";
import type { ProductSelectorPort, Selection } from "../domain/product-selector.port";
import { RuleBasedSelector } from "../domain/rule-based-selector";
import { rejectSuspiciousChoice } from "../domain/suspicious-choice";

export type SelectionConfig = Pick<AppConfig, "AGENT_SELECTION_MODE" | "OLLAMA_BASE_URL" | "AI_MODEL">;

/**
 * Picks the selection strategy (FR-009, FR-009b): the local AI when it is configured,
 * otherwise or on any AI failure the rule-based selector, with the reason recorded.
 */
@Injectable()
export class SelectionService implements ProductSelectorPort {
  constructor(
    @Inject(APP_CONFIG) private readonly config: SelectionConfig,
    private readonly rules: RuleBasedSelector,
    @Optional() @Inject(AI_SELECTOR) private readonly ai: AiSelectorPort | null = null,
  ) {}

  async select(request: string, kept: readonly Candidate[]): Promise<Selection> {
    if (kept.length === 0) return this.fallback(request, kept, "no_eligible_candidates");
    if (this.config.AGENT_SELECTION_MODE === "rules") return this.fallback(request, kept, "forced_rules");
    if (!this.ai || !this.config.OLLAMA_BASE_URL || !this.config.AI_MODEL) return this.fallback(request, kept, "not_configured");

    const result = await this.ai.select(request, kept);
    if (!("selection" in result)) return this.fallback(request, kept, result.fallback);
    return this.screenForSuspicion(request, kept, result.selection);
  }

  /**
   * A suspicion always blocks the purchase (FR-009): when the AI chose an offer it also marked
   * suspicious, the rules choose among the offers not marked suspicious, or nothing if none remain.
   */
  private async screenForSuspicion(request: string, kept: readonly Candidate[], selection: Selection): Promise<Selection> {
    const { rejected, suspiciousIds } = rejectSuspiciousChoice(selection);
    const rejectedEvaluation = selection.evaluations.find((e) => e.productId === selection.productId);
    if (!rejected || selection.productId === null || !rejectedEvaluation) return selection;
    const rules = await this.fallback(
      request,
      kept.filter((c) => !suspiciousIds.has(c.productId)),
      "suspicious_choice",
    );
    return {
      ...rules,
      evaluations: [...rules.evaluations, ...selection.evaluations.filter((e) => e.verdict === "suspicious")],
      suspiciousChoiceRejected: { productId: selection.productId, reason: rejectedEvaluation.reason },
    };
  }

  private async fallback(request: string, kept: readonly Candidate[], reason: Selection["fallbackReason"]): Promise<Selection> {
    return { ...(await this.rules.select(request, kept)), fallbackReason: reason };
  }
}
