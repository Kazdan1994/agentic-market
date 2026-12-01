import type { Selection } from "./product-selector.port";

export interface SuspicionCheck {
  /** True when the AI chose an offer it also marked suspicious. The choice is then binding-refused (FR-009). */
  rejected: boolean;
  suspiciousIds: ReadonlySet<string>;
}

/** A suspicion always blocks the purchase: a chosen offer the AI marked suspicious is never bought. */
export function rejectSuspiciousChoice(selection: Pick<Selection, "productId" | "evaluations">): SuspicionCheck {
  const suspiciousIds = new Set(selection.evaluations.filter((e) => e.verdict === "suspicious").map((e) => e.productId));
  return { rejected: selection.productId !== null && suspiciousIds.has(selection.productId), suspiciousIds };
}
