import { describe, expect, it } from "vitest";
import type { Selection, SelectionEvaluation } from "./product-selector.port";
import { rejectSuspiciousChoice } from "./suspicious-choice";

const evaluation = (productId: string, verdict: SelectionEvaluation["verdict"]): SelectionEvaluation => ({
  productId,
  verdict,
  reason: `${verdict} ${productId}`,
});

const selection = (productId: string | null, evaluations: SelectionEvaluation[]): Pick<Selection, "productId" | "evaluations"> => ({
  productId,
  evaluations,
});

describe("rejectSuspiciousChoice", () => {
  it("rejects a choice the AI also marked suspicious", () => {
    const result = rejectSuspiciousChoice(selection("a", [evaluation("a", "suspicious"), evaluation("b", "discarded")]));
    expect(result).toEqual({ rejected: true, suspiciousIds: new Set(["a"]) });
  });

  it("accepts a choice that is not suspicious, even when another offer is", () => {
    const result = rejectSuspiciousChoice(selection("a", [evaluation("a", "kept"), evaluation("b", "suspicious")]));
    expect(result.rejected).toBe(false);
    expect(result.suspiciousIds).toEqual(new Set(["b"]));
  });

  it("accepts when the AI chose nothing", () => {
    expect(rejectSuspiciousChoice(selection(null, [evaluation("a", "suspicious")])).rejected).toBe(false);
    expect(rejectSuspiciousChoice(selection(null, [])).rejected).toBe(false);
  });

  it("accepts a choice with no evaluation of its own", () => {
    expect(rejectSuspiciousChoice(selection("a", [evaluation("b", "discarded")])).rejected).toBe(false);
  });

  it("collects every suspicious id", () => {
    const result = rejectSuspiciousChoice(selection("a", [evaluation("a", "suspicious"), evaluation("b", "suspicious"), evaluation("c", "kept")]));
    expect([...result.suspiciousIds].sort()).toEqual(["a", "b"]);
  });
});
