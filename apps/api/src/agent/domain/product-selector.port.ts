import type { FallbackReason, SelectionStrategy } from "./agent-run";
import type { Candidate } from "./candidate";

export interface SelectionEvaluation {
  productId: string;
  verdict: "kept" | "discarded" | "suspicious";
  reason: string;
  /** Set when the AI left this candidate out: discarded if it chose another product, else the rule-based verdict (research R5). */
  notEvaluatedByAi?: boolean;
}

export interface Selection {
  productId: string | null;
  reason: string;
  evaluations: SelectionEvaluation[];
  strategy: SelectionStrategy;
  fallbackReason: FallbackReason | null;
  /** Set when the AI chose an offer it also marked suspicious and the rule-based selector took over. */
  suspiciousChoiceRejected?: { productId: string; reason: string };
}

/** Chooses one product among the kept candidates (FR-009). */
export interface ProductSelectorPort {
  select(request: string, kept: readonly Candidate[]): Promise<Selection>;
}

export const PRODUCT_SELECTOR = Symbol("ProductSelectorPort");
