import { describe, expect, it } from "vitest";

import {
  autonomousSourcingLearningAttemptsMaximum,
  autonomousSourcingLearningCountKeys,
  autonomousSourcingLearningDueTrigger,
  autonomousSourcingLearningExampleKind,
  autonomousSourcingLearningExampleKinds,
  autonomousSourcingLearningFailureBackoffHours,
  autonomousSourcingLearningMinimumCitations,
  autonomousSourcingLearningNameTokenMinimumLength,
  autonomousSourcingLearningPromptVersions,
  autonomousSourcingLearningRunActiveStatuses,
  autonomousSourcingLearningRunErrorCodes,
  autonomousSourcingLearningRunStatuses,
  autonomousSourcingLearningRunTriggerKinds,
  autonomousSourcingLearningTriggerDefaults,
  autonomousSourcingLearningTriggerRanges,
  checkAutonomousSourcingLearningCitations,
  isAutonomousSourcingLearningDue,
  type AutonomousSourcingLearningDueInput,
  type AutonomousSourcingReviewDecision,
} from "../src/index.js";

describe("autonomous sourcing learning run vocabulary", () => {
  it("orders the statuses from queued to ended and names the active ones", () => {
    expect([...autonomousSourcingLearningRunStatuses]).toEqual([
      "queued",
      "drafting",
      "completed",
      "superseded",
      "failed",
    ]);
    expect([...autonomousSourcingLearningRunActiveStatuses]).toEqual(
      autonomousSourcingLearningRunStatuses.slice(0, 2),
    );
  });

  it("names the two triggers", () => {
    expect([...autonomousSourcingLearningRunTriggerKinds]).toEqual([
      "decision_batch",
      "cycle_decided",
    ]);
  });

  it("has no repeated error code, and keeps the provider taxonomy", () => {
    expect(new Set(autonomousSourcingLearningRunErrorCodes).size).toBe(
      autonomousSourcingLearningRunErrorCodes.length,
    );
    for (const code of [
      "configuration_unavailable",
      "provider_authentication_failed",
      "provider_credits_exhausted",
      "provider_permission_denied",
      "provider_rate_limited",
      "provider_refused",
      "provider_timeout",
      "provider_unavailable",
      "provider_unknown_failure",
    ] as const) {
      expect(autonomousSourcingLearningRunErrorCodes).toContain(code);
    }
  });

  it("fixes the attempts, the citations and the backoff", () => {
    expect(autonomousSourcingLearningAttemptsMaximum).toBe(2);
    expect(autonomousSourcingLearningMinimumCitations).toBe(3);
    expect(autonomousSourcingLearningFailureBackoffHours).toBe(6);
    expect(autonomousSourcingLearningTriggerDefaults).toEqual({
      cycleDecidedPercent: 80,
      decisionBatchMin: 10,
      decisionsMax: 150,
    });
    for (const [key, [low, high]] of Object.entries(
      autonomousSourcingLearningTriggerRanges,
    )) {
      const value =
        autonomousSourcingLearningTriggerDefaults[
          key as keyof typeof autonomousSourcingLearningTriggerDefaults
        ];
      expect(value).toBeGreaterThanOrEqual(low);
      expect(value).toBeLessThanOrEqual(high);
    }
  });
});

describe("the persona-aware completion's constants", () => {
  it("lists the counts the completion door takes in code-point order", () => {
    expect([...autonomousSourcingLearningCountKeys]).toEqual(
      [...autonomousSourcingLearningCountKeys].sort((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    );
    expect(new Set(autonomousSourcingLearningCountKeys).size).toBe(
      autonomousSourcingLearningCountKeys.length,
    );
    expect(autonomousSourcingLearningCountKeys).toContain(
      "droppedPersonaMismatch",
    );
  });

  it("reads prompt versions 1 and 2 only", () => {
    expect([...autonomousSourcingLearningPromptVersions]).toEqual([1, 2]);
  });

  it("looks for names of two characters or more", () => {
    expect(autonomousSourcingLearningNameTokenMinimumLength).toBe(2);
  });
});

describe("autonomousSourcingLearningExampleKind", () => {
  it("calls an approval of a judge no, and a rejection of a judge strong, an overrule", () => {
    expect(autonomousSourcingLearningExampleKind("approved", "no")).toBe(
      "overrule",
    );
    expect(autonomousSourcingLearningExampleKind("rejected", "strong")).toBe(
      "overrule",
    );
  });

  it("calls the agreeing and the unjudged decisions an approval or a rejection", () => {
    expect(autonomousSourcingLearningExampleKind("approved", "strong")).toBe(
      "approval",
    );
    expect(autonomousSourcingLearningExampleKind("approved", "maybe")).toBe(
      "approval",
    );
    expect(autonomousSourcingLearningExampleKind("approved", null)).toBe(
      "approval",
    );
    expect(autonomousSourcingLearningExampleKind("rejected", "maybe")).toBe(
      "reject",
    );
    expect(autonomousSourcingLearningExampleKind("rejected", "no")).toBe(
      "reject",
    );
    expect(autonomousSourcingLearningExampleKind("rejected", null)).toBe(
      "reject",
    );
  });

  it("only returns a kind learnings examples can hold", () => {
    for (const decision of ["approved", "rejected"] as const) {
      for (const verdict of ["strong", "maybe", "no", null] as const) {
        expect(autonomousSourcingLearningExampleKinds).toContain(
          autonomousSourcingLearningExampleKind(decision, verdict),
        );
      }
    }
  });
});

function sent(
  entries: readonly (readonly [string, AutonomousSourcingReviewDecision])[],
): ReadonlyMap<string, AutonomousSourcingReviewDecision> {
  return new Map(entries);
}

describe("checkAutonomousSourcingLearningCitations", () => {
  const decisions = sent([
    ["d1", "rejected"],
    ["d2", "rejected"],
    ["d3", "rejected"],
    ["d4", "approved"],
    ["d5", "approved"],
  ]);

  it("accepts three or more distinct sent decisions that agree", () => {
    expect(
      checkAutonomousSourcingLearningCitations(["d1", "d2", "d3"], decisions),
    ).toEqual({ outcome: "ok", refs: ["d1", "d2", "d3"] });
  });

  it("refuses fewer than three", () => {
    expect(
      checkAutonomousSourcingLearningCitations(["d1", "d2"], decisions).outcome,
    ).toBe("too_few");
    expect(
      checkAutonomousSourcingLearningCitations([], decisions).outcome,
    ).toBe("too_few");
  });

  it("refuses three decisions that disagree", () => {
    expect(
      checkAutonomousSourcingLearningCitations(["d1", "d2", "d4"], decisions)
        .outcome,
    ).toBe("mixed_outcomes");
  });

  it("does not count a ref that was never sent or a ref cited twice", () => {
    expect(
      checkAutonomousSourcingLearningCitations(
        ["d1", "d1", "d2", "d9"],
        decisions,
      ),
    ).toEqual({ outcome: "too_few", refs: ["d1", "d2"] });
    expect(
      checkAutonomousSourcingLearningCitations(
        ["d1", "d9", "d2", "d2", "d3"],
        decisions,
      ),
    ).toEqual({ outcome: "ok", refs: ["d1", "d2", "d3"] });
  });

  it("judges the outcomes of the known refs only", () => {
    expect(
      checkAutonomousSourcingLearningCitations(
        ["d1", "d2", "d3", "d77"],
        decisions,
      ).outcome,
    ).toBe("ok");
  });
});

describe("autonomousSourcingLearningDueTrigger", () => {
  const base: AutonomousSourcingLearningDueInput = {
    cycleDecidedPercent: 80,
    decisionBatchMin: 10,
    latestEndedCycle: null,
    newDecisionCount: 0,
  };

  it("is never due without a new decision", () => {
    expect(autonomousSourcingLearningDueTrigger(base)).toBeNull();
    expect(
      autonomousSourcingLearningDueTrigger({
        ...base,
        latestEndedCycle: {
          alreadyLearned: false,
          decidedCount: 10,
          shownCount: 10,
        },
      }),
    ).toBeNull();
  });

  it("is due at ten new decisions and not at nine", () => {
    expect(
      autonomousSourcingLearningDueTrigger({ ...base, newDecisionCount: 9 }),
    ).toBeNull();
    expect(
      autonomousSourcingLearningDueTrigger({ ...base, newDecisionCount: 10 }),
    ).toBe("decision_batch");
  });

  it("is due when the latest ended cycle is 80 percent decided, and not at 79", () => {
    const cycle = (decidedCount: number) => ({
      ...base,
      latestEndedCycle: {
        alreadyLearned: false,
        decidedCount,
        shownCount: 100,
      },
      newDecisionCount: 3,
    });
    expect(autonomousSourcingLearningDueTrigger(cycle(79))).toBeNull();
    expect(autonomousSourcingLearningDueTrigger(cycle(80))).toBe(
      "cycle_decided",
    );
  });

  it("learns from a cycle once, and never from an empty one", () => {
    expect(
      autonomousSourcingLearningDueTrigger({
        ...base,
        latestEndedCycle: {
          alreadyLearned: true,
          decidedCount: 10,
          shownCount: 10,
        },
        newDecisionCount: 3,
      }),
    ).toBeNull();
    expect(
      autonomousSourcingLearningDueTrigger({
        ...base,
        latestEndedCycle: {
          alreadyLearned: false,
          decidedCount: 0,
          shownCount: 0,
        },
        newDecisionCount: 3,
      }),
    ).toBeNull();
  });

  it("prefers the batch when both rules hold, and reports due as a boolean", () => {
    const both = {
      ...base,
      latestEndedCycle: {
        alreadyLearned: false,
        decidedCount: 10,
        shownCount: 10,
      },
      newDecisionCount: 12,
    };
    expect(autonomousSourcingLearningDueTrigger(both)).toBe("decision_batch");
    expect(isAutonomousSourcingLearningDue(both)).toBe(true);
    expect(isAutonomousSourcingLearningDue(base)).toBe(false);
  });
});
