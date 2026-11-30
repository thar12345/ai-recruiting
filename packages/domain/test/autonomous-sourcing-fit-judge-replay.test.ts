import { describe, expect, it } from "vitest";

import {
  autonomousFitJudgeReplayBeginOutcomes,
  autonomousFitJudgeReplayCallsPerProfileMaximum,
  autonomousFitJudgeReplayCapability,
  autonomousFitJudgeReplayClaimOutcomes,
  autonomousFitJudgeReplayFinalizeOutcomes,
  autonomousFitJudgeReplayIdempotencyKeyPrefix,
  autonomousFitJudgeReplayInvalidReasons,
  autonomousFitJudgeReplayJobType,
  autonomousFitJudgeReplayKind,
  autonomousFitJudgeReplayPinOutcomes,
  autonomousFitJudgeReplayReportOutcomes,
  autonomousFitJudgeReplayRequestOutcomes,
  autonomousFitJudgeReplaySettleKinds,
  autonomousFitJudgeReplaySettleOutcomes,
  autonomousFitJudgeReplayStopReasons,
  autonomousJudgeReplayAllKinds,
  autonomousJudgeReplayAllStopReasons,
  autonomousJudgeReplayKinds,
  autonomousJudgeReplayRecordedStopReasons,
  estimateAutonomousFitJudgeReplay,
  evaluateAutonomousFitJudgeReplayMarks,
  scoreAutonomousFitJudgeReplay,
  type AutonomousFitJudgeReplayBlock,
  type AutonomousFitJudgeReplayComparisonCell,
  type AutonomousFitJudgeReplayInferredCell,
  type AutonomousJudgeReplayCubeCell,
} from "../src/index.ts";

const cell = (
  replay: "strong" | "maybe" | "no",
  human: "approved" | "rejected",
  count: number,
): AutonomousJudgeReplayCubeCell => ({
  count,
  human,
  original: "strong",
  population: "queue",
  replay,
  samePrompt: false,
});

// Every figure below is computed by hand from these cells.
const cube = [
  cell("strong", "approved", 12),
  cell("strong", "rejected", 3),
  cell("maybe", "approved", 4),
  cell("maybe", "rejected", 6),
  cell("no", "approved", 2),
  cell("no", "rejected", 10),
];

const inferredCell = (
  replay: "strong" | "maybe" | "no",
  human: "approved" | "rejected",
  withInferredMet: boolean,
  count: number,
  withInferred: number,
  inferredReadings: number,
): AutonomousFitJudgeReplayInferredCell => ({
  count,
  human,
  inferredReadings,
  mustHaveReadings: count * 3,
  replay,
  withInferred,
  withInferredMet,
});

const block: AutonomousFitJudgeReplayBlock = {
  brainChanged: 6,
  briefId: "00000000-0000-4000-8000-0000000000b1",
  briefRoleBrainVersionId: "00000000-0000-4000-8000-0000000000b2",
  cost: {
    averageMicroUsd: 40_000,
    calls: 62,
    cycleCapMicroUsd: 5_000_000,
    judgedPerCycleMax: 200,
    maxMicroUsd: 120_000,
    p90MicroUsd: 90_000,
    profiles: 45,
    totalMicroUsd: 2_000_000,
    unpricedCalls: 2,
  },
  inferred: [
    inferredCell("strong", "approved", false, 8, 1, 3),
    inferredCell("strong", "approved", true, 4, 4, 5),
    inferredCell("strong", "rejected", false, 3, 0, 0),
    inferredCell("maybe", "approved", false, 4, 2, 2),
    inferredCell("maybe", "rejected", false, 6, 1, 1),
    inferredCell("no", "approved", false, 2, 0, 0),
    inferredCell("no", "rejected", false, 10, 2, 2),
  ],
  invalid: {
    approved: 3,
    byReason: [
      { count: 3, reason: "must_have_coverage" },
      { count: 1, reason: "protected_attribute" },
    ],
    rejected: 1,
  },
  turns: { one: 33, two: 8 },
};

describe("the fit replay's names", () => {
  it("are pinned and frozen", () => {
    expect(autonomousFitJudgeReplayKind).toBe("fit");
    expect(autonomousJudgeReplayAllKinds).toEqual([
      "prompt",
      "learning",
      "fit",
    ]);
    expect(autonomousJudgeReplayKinds).toEqual(["prompt", "learning"]);
    expect(autonomousFitJudgeReplayStopReasons).toEqual(["brief_not_ready"]);
    expect(autonomousJudgeReplayAllStopReasons).toEqual([
      ...autonomousJudgeReplayRecordedStopReasons,
      "brief_not_ready",
    ]);
    expect(autonomousFitJudgeReplayCapability).toBe(
      "autonomous_sourcing_fit_judge_replay",
    );
    expect(autonomousFitJudgeReplayIdempotencyKeyPrefix).toBe(
      "autonomous-sourcing-fit-judge-replay:",
    );
    expect(autonomousFitJudgeReplayCallsPerProfileMaximum).toBe(4);
    expect(autonomousFitJudgeReplayJobType).toBe(
      "replay-autonomous-sourcing-fit-judgement-v1",
    );
    expect(autonomousFitJudgeReplayRequestOutcomes).toEqual([
      "estimated",
      "requested",
      "replayed",
      "actor_forbidden",
      "invalid_request",
      "cost_cap_too_low",
      "prompt_not_found",
      "prompt_retired",
      "prompt_schema_unsupported",
      "role_not_found",
      "brief_not_ready",
      "estimate_exceeded",
      "replay_active",
      "nothing_to_replay",
      "idempotency_conflict",
    ]);
    expect(autonomousFitJudgeReplayClaimOutcomes).toEqual([
      "claimed",
      "busy",
      "stale",
      "not_found",
    ]);
    expect(autonomousFitJudgeReplayPinOutcomes).toEqual([
      "pinned",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect(autonomousFitJudgeReplayBeginOutcomes).toEqual([
      "admitted",
      "skipped",
      "already_settled",
      "busy",
      "brief_not_pinned",
      "repair_unavailable",
      "prompt_unavailable",
      "cost_cap_reached",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect(autonomousFitJudgeReplaySettleOutcomes).toEqual([
      "settled",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect(autonomousFitJudgeReplaySettleKinds).toEqual([
      "answered",
      "repair_requested",
      "provider_failed",
      "judge_unavailable",
    ]);
    expect(autonomousFitJudgeReplayFinalizeOutcomes).toEqual([
      "finalized",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect(autonomousFitJudgeReplayReportOutcomes).toEqual([
      "loaded",
      "not_found",
      "compare_not_found",
      "invalid_request",
    ]);
    expect(autonomousFitJudgeReplayInvalidReasons).toEqual([
      "output_invalid",
      "must_have_coverage",
      "nice_to_have_coverage",
      "unknown_anti_pattern",
      "protected_attribute",
    ]);
    for (const list of [
      autonomousJudgeReplayAllKinds,
      autonomousJudgeReplayAllStopReasons,
      autonomousFitJudgeReplayRequestOutcomes,
      autonomousFitJudgeReplayBeginOutcomes,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it("estimates four calls a decision at the judge's reserve", () => {
    expect(estimateAutonomousFitJudgeReplay(50, 200_000)).toEqual({
      batches: 50,
      maxCostMicroUsd: 40_000_000,
      maxModelCalls: 200,
    });
    expect(estimateAutonomousFitJudgeReplay(0, 200_000).maxModelCalls).toBe(0);
    expect(() => estimateAutonomousFitJudgeReplay(-1, 1)).toThrow(RangeError);
    expect(() => estimateAutonomousFitJudgeReplay(1.5, 1)).toThrow(RangeError);
    expect(() => estimateAutonomousFitJudgeReplay(1, -1)).toThrow(RangeError);
  });
});

describe("scoring a fit replay", () => {
  const score = scoreAutonomousFitJudgeReplay({
    comparison: null,
    cube,
    fit: block,
    readings: [],
  });

  it("counts approvals rejected with an invalid answer as rejected", () => {
    // 18 approved judged and 3 approved invalid; 2 rated no and the 3 invalid are rejected.
    expect(score.approvalsRejected).toEqual({
      approved: 21,
      invalidApproved: 3,
      rate: { denominator: 21, kind: "rate", numerator: 5 },
      rejected: 5,
    });
  });

  it("counts rejections the judge would have passed", () => {
    expect(score.rejectionsPassed).toEqual({
      passed: 9,
      rate: { denominator: 19, kind: "rate", numerator: 9 },
      rejected: 19,
    });
  });

  it("reads how often a reading was inferred and splits strong approval by basis", () => {
    // 13 inferred of 111 readings; 10 of 37 judged results held an inferred reading.
    expect(score.inferred).toEqual({
      judgedWithInferred: { denominator: 37, kind: "rate", numerator: 10 },
      readings: { denominator: 111, kind: "rate", numerator: 13 },
    });
    expect(score.strongApproval.allStated).toEqual({
      approvalRate: { denominator: 11, kind: "rate", numerator: 8 },
      approved: 8,
      count: 11,
    });
    expect(score.strongApproval.withInferred).toEqual({
      approvalRate: { denominator: 4, kind: "too_few", needed: 10 },
      approved: 4,
      count: 4,
    });
  });

  it("reads the repair rate and the invalid answers", () => {
    expect(score.repair).toEqual({
      answers: 41,
      rate: { denominator: 41, kind: "rate", numerator: 8 },
      twoTurn: 8,
    });
    expect(score.invalid).toEqual({
      approved: 3,
      byReason: block.invalid.byReason,
      rejected: 1,
      total: 4,
    });
  });

  it("states the cost of a profile and of a round at the policy limit", () => {
    expect(score.cost).toEqual({
      averageMicroUsd: 40_000,
      calls: 62,
      maxMicroUsd: 120_000,
      p90MicroUsd: 90_000,
      profiles: 45,
      round: {
        atAverageMicroUsd: 8_000_000,
        atP90MicroUsd: 18_000_000,
        cycleCapMicroUsd: 5_000_000,
        limit: 200,
      },
      totalMicroUsd: 2_000_000,
      unpricedCalls: 2,
    });
    expect(score.brief).toEqual({ brainChanged: 6, briefId: block.briefId });
  });

  it("keeps the batch judge's figures over the fit verdicts", () => {
    expect(score.base.all.all.judged).toBe(37);
    expect(score.base.all.all.byVerdict.replay.strong.count).toBe(15);
    expect(score.comparison).toBeNull();
  });

  it("reads the pass marks from the same figures", () => {
    expect(evaluateAutonomousFitJudgeReplayMarks(score)).toEqual([
      // 5 of 21 approvals rejected is more than one in ten.
      {
        denominator: 21,
        mark: "approvals_rejected",
        numerator: 5,
        status: "fail",
      },
      // Strong 12 of 15 (80%) against maybe 4 of 10 (40%): exactly twice.
      {
        denominator: 120,
        mark: "strong_over_maybe",
        numerator: 120,
        status: "pass",
      },
      // 37 judged and 4 invalid.
      {
        denominator: 50,
        mark: "replay_decisions",
        numerator: 41,
        status: "too_few",
      },
    ]);
  });

  it("passes the marks when a replay meets them", () => {
    const good = scoreAutonomousFitJudgeReplay({
      comparison: null,
      cube: [
        cell("strong", "approved", 50),
        cell("strong", "rejected", 5),
        cell("maybe", "approved", 10),
        cell("maybe", "rejected", 20),
        cell("no", "approved", 3),
        cell("no", "rejected", 40),
      ],
      fit: {
        ...block,
        brainChanged: 0,
        cost: { ...block.cost, profiles: 130 },
        inferred: [
          inferredCell("strong", "approved", false, 50, 0, 0),
          inferredCell("strong", "rejected", false, 5, 0, 0),
          inferredCell("maybe", "approved", false, 10, 0, 0),
          inferredCell("maybe", "rejected", false, 20, 0, 0),
          inferredCell("no", "approved", false, 3, 0, 0),
          inferredCell("no", "rejected", false, 40, 0, 0),
        ],
        invalid: { approved: 0, byReason: [], rejected: 0 },
        turns: { one: 120, two: 8 },
      },
      readings: [],
    });
    // 128 judged answers need their turns to add up: 120 + 8.
    expect(
      evaluateAutonomousFitJudgeReplayMarks(good).map((mark) => mark.status),
    ).toEqual(["pass", "pass", "pass"]);
  });

  it("reads a maybe rate of zero as passing when strong was approved", () => {
    const flat = scoreAutonomousFitJudgeReplay({
      comparison: null,
      cube: [cell("strong", "approved", 12), cell("maybe", "rejected", 10)],
      fit: {
        ...block,
        brainChanged: 0,
        cost: { ...block.cost, profiles: 22 },
        inferred: [
          inferredCell("strong", "approved", false, 12, 0, 0),
          inferredCell("maybe", "rejected", false, 10, 0, 0),
        ],
        invalid: { approved: 0, byReason: [], rejected: 0 },
        turns: { one: 22, two: 0 },
      },
      readings: [],
    });
    expect(evaluateAutonomousFitJudgeReplayMarks(flat)[1]!.status).toBe("pass");
  });

  it("reads a rate under ten as too few and never a share", () => {
    const small = scoreAutonomousFitJudgeReplay({
      comparison: null,
      cube: [cell("strong", "approved", 3)],
      fit: {
        ...block,
        brainChanged: 0,
        cost: { ...block.cost, profiles: 3 },
        inferred: [inferredCell("strong", "approved", false, 3, 0, 0)],
        invalid: { approved: 0, byReason: [], rejected: 0 },
        turns: { one: 3, two: 0 },
      },
      readings: [],
    });
    expect(small.approvalsRejected.rate).toEqual({
      denominator: 3,
      kind: "too_few",
      needed: 10,
    });
    expect(evaluateAutonomousFitJudgeReplayMarks(small)[0]!.status).toBe(
      "too_few",
    );
  });

  it("reports no cost figures for a replay that made no call", () => {
    const empty = scoreAutonomousFitJudgeReplay({
      comparison: null,
      cube: [],
      fit: {
        ...block,
        brainChanged: 0,
        cost: {
          ...block.cost,
          averageMicroUsd: null,
          calls: 0,
          maxMicroUsd: null,
          p90MicroUsd: null,
          profiles: 0,
          totalMicroUsd: 0,
          unpricedCalls: 0,
        },
        inferred: [],
        invalid: { approved: 0, byReason: [], rejected: 0 },
        turns: { one: 0, two: 0 },
      },
      readings: [],
    });
    expect(empty.cost.round.atAverageMicroUsd).toBeNull();
    expect(empty.cost.round.atP90MicroUsd).toBeNull();
  });

  it("reads a cross cube against a batch judge replay on the same decisions", () => {
    const comparison: AutonomousFitJudgeReplayComparisonCell[] = [
      {
        count: 10,
        fit: "strong",
        human: "approved",
        population: "queue",
        prompt: "strong",
      },
      {
        count: 2,
        fit: "no",
        human: "approved",
        population: "queue",
        prompt: "strong",
      },
    ];
    const crossed = scoreAutonomousFitJudgeReplay({
      comparison,
      cube,
      fit: block,
      readings: [],
    });
    const figures = crossed.comparison!.all.all;
    expect(figures.judged).toBe(12);
    // The batch judge showed all 12 approvals; the fit judge shows 10 of them.
    expect(figures.humanAgreement.replay).toEqual({
      denominator: 12,
      kind: "rate",
      numerator: 10,
    });
    expect(figures.humanAgreement.delta).toEqual({
      denominator: 12,
      difference: -2,
      kind: "delta",
    });
    expect(figures.missedGood.newlyMissed).toBe(2);
  });

  it("throws on a block that contradicts the cube", () => {
    const score = (fit: AutonomousFitJudgeReplayBlock) =>
      scoreAutonomousFitJudgeReplay({
        comparison: null,
        cube,
        fit,
        readings: [],
      });
    expect(() => score({ ...block, turns: { one: 33, two: 9 } })).toThrow(
      RangeError,
    );
    expect(() =>
      score({ ...block, inferred: block.inferred.slice(1) }),
    ).toThrow(RangeError);
    expect(() =>
      score({
        ...block,
        inferred: [
          inferredCell("strong", "approved", false, 9, 1, 3),
          ...block.inferred.slice(1),
        ],
      }),
    ).toThrow(RangeError);
    expect(() =>
      score({ ...block, invalid: { ...block.invalid, approved: 2 } }),
    ).toThrow(RangeError);
    expect(() =>
      score({
        ...block,
        invalid: {
          ...block.invalid,
          byReason: [
            { count: 3, reason: "must_have_coverage" },
            { count: 1, reason: "made_up" as never },
          ],
        },
      }),
    ).toThrow(RangeError);
    expect(() => score({ ...block, brainChanged: 38 })).toThrow(RangeError);
    expect(() =>
      score({ ...block, cost: { ...block.cost, profiles: 40 } }),
    ).toThrow(RangeError);
    expect(() =>
      score({ ...block, cost: { ...block.cost, unpricedCalls: 63 } }),
    ).toThrow(RangeError);
    expect(() =>
      score({ ...block, cost: { ...block.cost, p90MicroUsd: 130_000 } }),
    ).toThrow(RangeError);
    expect(() =>
      score({ ...block, cost: { ...block.cost, averageMicroUsd: null } }),
    ).toThrow(RangeError);
    expect(() =>
      score({
        ...block,
        inferred: block.inferred.map((entry) => ({
          ...entry,
          inferredReadings: entry.mustHaveReadings + 1,
        })),
      }),
    ).toThrow(RangeError);
    expect(() =>
      scoreAutonomousFitJudgeReplay({
        comparison: null,
        cube: [cell("strong", "approved", -1)],
        fit: block,
        readings: [],
      }),
    ).toThrow(RangeError);
  });
});
