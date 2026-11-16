import { describe, expect, it } from "vitest";

import {
  candidateDecisionBatchApprovalCodes,
  candidateDecisionBatchMaximumItems,
  candidateDecisionBatchOutcomes,
  candidateDecisionBatchReasonCodes,
  candidateDecisionBatchRejectionCodes,
  candidateDecisionBatchResultSchema,
} from "../src/candidate-decision-batch.ts";

const result = {
  counts: {
    blocked: 0,
    changed: 1,
    decided: 2,
    failed: 0,
    suppressed: 0,
    superseded: 0,
  },
  decision: "reject",
  items: [
    { key: "a1", outcome: "decided" },
    { key: "a2", outcome: "decided" },
    { key: "a3", outcome: "changed" },
  ],
} as const;

describe("the candidate decision batch contract", () => {
  it("keeps `other` out of the approval reasons a batch can carry", () => {
    expect(candidateDecisionBatchApprovalCodes).not.toContain("other");
    expect(candidateDecisionBatchApprovalCodes).toHaveLength(5);
    expect(candidateDecisionBatchRejectionCodes).toHaveLength(5);
    expect(new Set(candidateDecisionBatchReasonCodes).size).toBe(10);
  });

  it("holds a batch to the 50 people of a pack band", () => {
    expect(candidateDecisionBatchMaximumItems).toBe(50);
  });

  it("names the six outcomes of a person", () => {
    expect(candidateDecisionBatchOutcomes).toEqual([
      "decided",
      "changed",
      "suppressed",
      "superseded",
      "blocked",
      "failed",
    ]);
  });

  it("accepts a settled batch and refuses a stray key, outcome or count", () => {
    const parse = (value: unknown) =>
      candidateDecisionBatchResultSchema.safeParse(value).success;
    expect(parse(result)).toBe(true);
    expect(parse({ ...result, runId: "x" })).toBe(false);
    expect(parse({ ...result, decision: "skip" })).toBe(false);
    expect(parse({ ...result, items: [] })).toBe(false);
    expect(
      parse({ ...result, items: [{ key: "a1", outcome: "approved" }] }),
    ).toBe(false);
    expect(
      parse({ ...result, items: [{ key: "A1", outcome: "decided" }] }),
    ).toBe(false);
    expect(
      parse({ ...result, counts: { ...result.counts, decided: -1 } }),
    ).toBe(false);
    expect(
      parse({
        ...result,
        counts: { ...result.counts, extra: 1 },
      }),
    ).toBe(false);
  });

  it("stays far under the 8 KiB a settled result may be", () => {
    const widest = {
      ...result,
      items: Array.from({ length: 50 }, () => ({
        key: "00000000-0000-4000-8000-0000000000a1",
        outcome: "superseded",
      })),
    };
    expect(candidateDecisionBatchResultSchema.safeParse(widest).success).toBe(
      true,
    );
    expect(JSON.stringify(widest).length).toBeLessThan(4_096);
  });
});
