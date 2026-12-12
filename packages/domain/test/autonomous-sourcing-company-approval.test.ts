import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/company-approval.vectors.json" with { type: "json" };
import {
  autonomousSourcingCompanyApprovalDefaults,
  autonomousSourcingCompanyApprovalRanges,
  autonomousSourcingTargetStatusReasons,
  compareAutonomousSourcingCompanyApproval,
  isAutonomousSourcingCompanyLowApproval,
} from "../src/index.js";

describe("autonomous sourcing company approval catalogue", () => {
  it("drops a company under 10 percent approved after 10 decisions", () => {
    expect(autonomousSourcingCompanyApprovalDefaults).toEqual({
      maxApprovalPercent: 10,
      minDecisions: 10,
    });
  });

  it("allows the policy ranges its CHECK allows", () => {
    expect(autonomousSourcingCompanyApprovalRanges).toEqual({
      maxApprovalPercent: [0, 100],
      minDecisions: [1, 1000],
    });
  });

  it("lists the reasons a target company can carry, the stage and cluster reasons last", () => {
    expect([...autonomousSourcingTargetStatusReasons]).toEqual([
      "no_match",
      "lookup_failed",
      "lookup_ambiguous",
      "lookup_interrupted",
      "query_refused",
      "duplicate_company",
      "low_approval",
      "above_client",
      "above_client_growth_unknown",
      "above_client_by_funding",
      "stage_unknown",
      "too_strong_rejects",
    ]);
  });
});

describe("a pinned company", () => {
  it("is never below the bar, however many decisions reject it", () => {
    expect(
      isAutonomousSourcingCompanyLowApproval(
        { approved: 0, decided: 10 },
        autonomousSourcingCompanyApprovalDefaults,
        true,
      ),
    ).toBe(false);
    expect(
      isAutonomousSourcingCompanyLowApproval(
        { approved: 0, decided: 10 },
        autonomousSourcingCompanyApprovalDefaults,
        false,
      ),
    ).toBe(true);
  });
});

describe("shared SQL and TypeScript company approval vectors", () => {
  it.each(vectors.lowApproval)(
    "reads $name",
    ({ approved, decided, expected, maxApprovalPercent, minDecisions }) => {
      expect(
        isAutonomousSourcingCompanyLowApproval(
          { approved, decided },
          { maxApprovalPercent, minDecisions },
          false,
        ),
      ).toBe(expected);
    },
  );

  it.each(vectors.order)("orders $name", ({ expected, targets }) => {
    const ordered = targets
      .map((target, position) => ({ position, target }))
      .sort(
        (left, right) =>
          compareAutonomousSourcingCompanyApproval(left.target, right.target) ||
          left.position - right.position,
      )
      .map(({ target }) => target.key);
    expect(ordered).toEqual(expected);
  });

  it("is antisymmetric on every pair the vectors name", () => {
    const stats = vectors.order.flatMap(({ targets }) => targets);
    for (const left of stats) {
      for (const right of stats) {
        expect(
          Math.sign(compareAutonomousSourcingCompanyApproval(left, right)) +
            Math.sign(compareAutonomousSourcingCompanyApproval(right, left)),
        ).toBe(0);
      }
    }
  });
});
