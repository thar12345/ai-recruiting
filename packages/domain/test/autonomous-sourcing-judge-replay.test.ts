import { describe, expect, it } from "vitest";

import {
  autonomousJudgeReplayCapability,
  autonomousJudgeReplayKinds,
  autonomousJudgeReplayCostCapCeilingMicroUsd,
  autonomousJudgeReplayErrorCodes,
  autonomousJudgeReplayIdempotencyKeyPrefix,
  autonomousJudgeReplayMaxDecisions,
  autonomousJudgeReplayMinDenominator,
  autonomousJudgeReplayReserveMicroUsd,
  autonomousJudgeReplaySkipReasons,
  autonomousJudgeReplayStatuses,
  autonomousJudgeReplayRecordedStopReasons,
  autonomousJudgeReplayStopReasons,
  autonomousLearningReplayAttemptsMaximum,
  autonomousLearningReplayCapability,
  autonomousLearningReplayIdempotencyKeyPrefix,
  autonomousLearningReplayRequestOutcomes,
  autonomousLearningReplayReserveMicroUsd,
  autonomousLearningReplayStatuses,
  isAutonomousLearningStatePossible,
  autonomousLearningReplayStopReasons,
  estimateAutonomousLearningReplayModelCalls,
  isAutonomousJudgeReplayLimitValid,
  isAutonomousLearningReplayLimitValid,
  isAutonomousSourcingCycleDecided,
  isAutonomousJudgeReplayReportValid,
  scoreAutonomousJudgeReplay,
  type AutonomousJudgeReplayCubeCell,
  type AutonomousJudgeReplayReport,
  type AutonomousJudgeReplayStatus,
} from "../src/index.js";

const cell = (
  population: "queue" | "sample",
  samePrompt: boolean,
  original: "strong" | "maybe" | "no",
  replay: "strong" | "maybe" | "no",
  human: "approved" | "rejected",
  count: number,
): AutonomousJudgeReplayCubeCell => ({
  count,
  human,
  original,
  population,
  replay,
  samePrompt,
});

// Every figure below is computed by hand from these cells.
const report: AutonomousJudgeReplayReport = {
  cube: [
    cell("queue", false, "strong", "strong", "approved", 6),
    cell("queue", false, "strong", "maybe", "approved", 2),
    cell("queue", false, "strong", "no", "approved", 1),
    cell("queue", false, "maybe", "no", "rejected", 3),
    cell("queue", false, "maybe", "maybe", "rejected", 4),
    cell("queue", false, "strong", "strong", "rejected", 2),
    cell("sample", false, "no", "no", "rejected", 7),
    cell("sample", false, "no", "maybe", "approved", 3),
    cell("sample", false, "no", "strong", "rejected", 1),
    cell("queue", true, "strong", "strong", "approved", 4),
    cell("queue", true, "strong", "no", "rejected", 1),
    cell("sample", true, "no", "no", "rejected", 3),
    cell("queue", true, "maybe", "maybe", "approved", 2),
  ],
  readings: [
    { compared: 60, matching: 51, population: "queue", samePrompt: false },
    { compared: 30, matching: 27, population: "queue", samePrompt: true },
    { compared: 20, matching: 10, population: "sample", samePrompt: false },
    { compared: 6, matching: 6, population: "sample", samePrompt: true },
  ],
};

describe("autonomous judge replay vocabulary", () => {
  it("holds the constants the database and the operator share", () => {
    expect(autonomousJudgeReplayMaxDecisions).toBe(1000);
    expect(autonomousJudgeReplayCostCapCeilingMicroUsd).toBe(50_000_000);
    expect(autonomousJudgeReplayMinDenominator).toBe(10);
    expect(autonomousJudgeReplayReserveMicroUsd).toBe(200_000);
    expect(autonomousJudgeReplayCapability).toBe(
      "autonomous_sourcing_judgement_replay",
    );
    expect(autonomousJudgeReplayIdempotencyKeyPrefix).toBe(
      "autonomous-sourcing-judge-replay:",
    );
    expect(autonomousJudgeReplayStatuses).toEqual([
      "queued",
      "judging",
      "completed",
      "failed",
    ]);
    expect(autonomousJudgeReplayStopReasons).toEqual([
      "cost_cap_reached",
      "prompt_unavailable",
      "judge_unavailable",
      "rounds_exhausted",
    ]);
    expect(autonomousJudgeReplayErrorCodes).toEqual([
      "workflow_retries_exhausted",
      "dispatch_lost",
      "run_lost",
    ]);
    expect(autonomousJudgeReplaySkipReasons).toEqual([
      "profile_redacted",
      "consent_withdrawn",
      "suppressed",
    ]);
  });

  it("accepts a request's limits inside the ceilings with room for one batch", () => {
    expect(isAutonomousJudgeReplayLimitValid(1, 200_000)).toBe(true);
    expect(isAutonomousJudgeReplayLimitValid(1000, 50_000_000)).toBe(true);
    expect(isAutonomousJudgeReplayLimitValid(0, 200_000)).toBe(false);
    expect(isAutonomousJudgeReplayLimitValid(1001, 200_000)).toBe(false);
    expect(isAutonomousJudgeReplayLimitValid(10, 199_999)).toBe(false);
    expect(isAutonomousJudgeReplayLimitValid(10, 50_000_001)).toBe(false);
    expect(isAutonomousJudgeReplayLimitValid(1.5, 200_000)).toBe(false);
    expect(isAutonomousJudgeReplayLimitValid(10, Number.NaN)).toBe(false);
  });
});

describe("autonomous judge replay report validity", () => {
  it("accepts the sample report", () => {
    expect(isAutonomousJudgeReplayReportValid(report)).toBe(true);
    expect(isAutonomousJudgeReplayReportValid({ cube: [], readings: [] })).toBe(
      true,
    );
  });

  it("refuses a repeated cell, a negative or fractional count and an unknown value", () => {
    const first = report.cube[0]!;
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        cube: [first, { ...first, count: 1 }],
      }),
    ).toBe(false);
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        cube: [{ ...first, count: -1 }],
      }),
    ).toBe(false);
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        cube: [{ ...first, count: 1.5 }],
      }),
    ).toBe(false);
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        cube: [{ ...first, replay: "great" as "strong" }],
      }),
    ).toBe(false);
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        cube: [{ ...first, human: "skipped" as "approved" }],
      }),
    ).toBe(false);
  });

  it("refuses readings that match more than they compared or repeat a pair", () => {
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        readings: [
          { compared: 3, matching: 4, population: "queue", samePrompt: false },
        ],
      }),
    ).toBe(false);
    expect(
      isAutonomousJudgeReplayReportValid({
        ...report,
        readings: [
          { compared: 3, matching: 1, population: "queue", samePrompt: false },
          { compared: 3, matching: 1, population: "queue", samePrompt: false },
        ],
      }),
    ).toBe(false);
    expect(() =>
      scoreAutonomousJudgeReplay({
        ...report,
        readings: [
          { compared: 3, matching: 4, population: "queue", samePrompt: false },
        ],
      }),
    ).toThrow(RangeError);
  });
});

describe("scoring a replay", () => {
  const score = scoreAutonomousJudgeReplay(report);

  it("scores the queue population over every judged result", () => {
    const queue = score.all.queue;
    expect(queue.judged).toBe(25);
    expect(queue.humanAgreement.replay).toEqual({
      denominator: 25,
      kind: "rate",
      numerator: 18,
    });
    expect(queue.humanAgreement.original).toEqual({
      denominator: 25,
      kind: "rate",
      numerator: 15,
    });
    expect(queue.humanAgreement.delta).toEqual({
      denominator: 25,
      difference: 3,
      kind: "delta",
    });
    expect(queue.byVerdict.replay.strong).toEqual({
      approvalRate: { denominator: 12, kind: "rate", numerator: 10 },
      approved: 10,
      count: 12,
    });
    expect(queue.byVerdict.replay.maybe).toEqual({
      approvalRate: { denominator: 8, kind: "too_few", needed: 10 },
      approved: 4,
      count: 8,
    });
    expect(queue.byVerdict.replay.no).toEqual({
      approvalRate: { denominator: 5, kind: "too_few", needed: 10 },
      approved: 1,
      count: 5,
    });
    expect(queue.byVerdict.original.strong).toEqual({
      approvalRate: { denominator: 16, kind: "rate", numerator: 13 },
      approved: 13,
      count: 16,
    });
    expect(queue.byVerdict.original.maybe.count).toBe(9);
    expect(queue.byVerdict.original.no.count).toBe(0);
    expect(queue.missedGood).toEqual({
      newlyFound: 0,
      newlyMissed: 1,
      original: {
        approved: 15,
        missed: 0,
        recall: { denominator: 15, kind: "rate", numerator: 15 },
      },
      replay: {
        approved: 15,
        missed: 1,
        recall: { denominator: 15, kind: "rate", numerator: 14 },
      },
    });
  });

  it("shows how the replay differs from the original", () => {
    const { difference } = score.all.queue;
    expect(difference.matrix).toEqual({
      maybe: { maybe: 6, no: 3, strong: 0 },
      no: { maybe: 0, no: 0, strong: 0 },
      strong: { maybe: 2, no: 2, strong: 12 },
    });
    expect(difference.verdictAgreement).toEqual({
      denominator: 25,
      kind: "rate",
      numerator: 18,
    });
    expect(difference.showFlipRate).toEqual({
      denominator: 25,
      kind: "rate",
      numerator: 5,
    });
    expect(difference.readingAgreement).toEqual({
      denominator: 90,
      kind: "rate",
      numerator: 78,
    });
  });

  it("reports the reject sample apart, where the original recall is zero by construction", () => {
    const sample = score.all.sample;
    expect(sample.judged).toBe(14);
    expect(sample.humanAgreement.replay).toEqual({
      denominator: 14,
      kind: "rate",
      numerator: 13,
    });
    expect(sample.humanAgreement.original).toEqual({
      denominator: 14,
      kind: "rate",
      numerator: 11,
    });
    expect(sample.humanAgreement.delta).toEqual({
      denominator: 14,
      difference: 2,
      kind: "delta",
    });
    expect(sample.missedGood.newlyFound).toBe(3);
    expect(sample.missedGood.newlyMissed).toBe(0);
    expect(sample.missedGood.original).toEqual({
      approved: 3,
      missed: 3,
      recall: { denominator: 3, kind: "too_few", needed: 10 },
    });
    expect(sample.missedGood.replay.missed).toBe(0);
    expect(sample.difference.readingAgreement).toEqual({
      denominator: 26,
      kind: "rate",
      numerator: 16,
    });
  });

  it("combines both populations without weighting the sample", () => {
    const all = score.all.all;
    expect(all.judged).toBe(39);
    expect(all.humanAgreement.replay).toEqual({
      denominator: 39,
      kind: "rate",
      numerator: 31,
    });
    expect(all.humanAgreement.original).toEqual({
      denominator: 39,
      kind: "rate",
      numerator: 26,
    });
    expect(all.humanAgreement.delta).toEqual({
      denominator: 39,
      difference: 5,
      kind: "delta",
    });
    expect(all.missedGood.replay).toEqual({
      approved: 18,
      missed: 1,
      recall: { denominator: 18, kind: "rate", numerator: 17 },
    });
    expect(all.missedGood.original).toEqual({
      approved: 18,
      missed: 3,
      recall: { denominator: 18, kind: "rate", numerator: 15 },
    });
    expect(all.missedGood.newlyMissed).toBe(1);
    expect(all.missedGood.newlyFound).toBe(3);
  });

  it("restricts the baseline to results the replayed prompt had judged itself", () => {
    const same = score.samePrompt;
    expect(same.queue.judged).toBe(7);
    expect(same.queue.difference.verdictAgreement).toEqual({
      denominator: 7,
      kind: "too_few",
      needed: 10,
    });
    expect(same.sample.judged).toBe(3);
    expect(same.all.judged).toBe(10);
    expect(same.all.difference.verdictAgreement).toEqual({
      denominator: 10,
      kind: "rate",
      numerator: 9,
    });
    expect(same.all.difference.readingAgreement).toEqual({
      denominator: 36,
      kind: "rate",
      numerator: 33,
    });
    expect(score.expectedNoiseFlipRate).toEqual({
      denominator: 10,
      kind: "rate",
      numerator: 1,
    });
    expect(score.wholeReplayIsBaseline).toBe(false);
  });

  it("makes the whole replay the baseline when every result was judged by the same prompt", () => {
    const whole = scoreAutonomousJudgeReplay({
      cube: [
        cell("queue", true, "strong", "strong", "approved", 8),
        cell("queue", true, "strong", "maybe", "approved", 2),
        cell("queue", true, "maybe", "no", "rejected", 5),
      ],
      readings: [],
    });
    expect(whole.wholeReplayIsBaseline).toBe(true);
    expect(whole.expectedNoiseFlipRate).toEqual({
      denominator: 15,
      kind: "rate",
      numerator: 7,
    });
    expect(whole.all.all.difference.readingAgreement).toEqual({
      denominator: 0,
      kind: "too_few",
      needed: 10,
    });
    expect(whole.all.all.judged).toBe(whole.samePrompt.all.judged);
  });

  it("scores an empty replay as too few everywhere", () => {
    const empty = scoreAutonomousJudgeReplay({ cube: [], readings: [] });
    expect(empty.all.all.judged).toBe(0);
    expect(empty.all.all.humanAgreement.replay).toEqual({
      denominator: 0,
      kind: "too_few",
      needed: 10,
    });
    expect(empty.all.all.humanAgreement.delta).toEqual({
      denominator: 0,
      kind: "too_few",
      needed: 10,
    });
    expect(empty.expectedNoiseFlipRate).toEqual({
      denominator: 0,
      kind: "too_few",
      needed: 10,
    });
    expect(empty.wholeReplayIsBaseline).toBe(false);
    expect(empty.all.all.difference.matrix.strong.strong).toBe(0);
  });
});

describe("the learning replay", () => {
  it("allows a learning state only where the replay's own status can hold it", () => {
    const possible = (replay: AutonomousJudgeReplayStatus) =>
      autonomousLearningReplayStatuses.filter((learning) =>
        isAutonomousLearningStatePossible(replay, learning),
      );
    expect(possible("queued")).toEqual(["pending"]);
    expect(possible("judging")).toEqual(["pending", "completed", "stopped"]);
    expect(possible("completed")).toEqual([
      "completed",
      "stopped",
      "abandoned",
    ]);
    expect(possible("failed")).toEqual(["completed", "stopped", "abandoned"]);
  });

  it("adds a learning kind, a learning status and its stop reasons without changing the judge's", () => {
    expect([...autonomousJudgeReplayKinds]).toEqual(["prompt", "learning"]);
    expect([...autonomousLearningReplayStatuses]).toEqual([
      "pending",
      "completed",
      "stopped",
      "abandoned",
    ]);
    expect([...autonomousLearningReplayStopReasons]).toEqual([
      "learning_prompt_unavailable",
      "learning_output_invalid",
      "learning_agent_unavailable",
      "learning_provider_failed",
      "learning_completion_refused",
      "consent_withdrawn",
    ]);
    expect([...autonomousJudgeReplayStopReasons]).toEqual([
      "cost_cap_reached",
      "prompt_unavailable",
      "judge_unavailable",
      "rounds_exhausted",
    ]);
    expect([...autonomousJudgeReplayRecordedStopReasons]).toEqual([
      ...autonomousJudgeReplayStopReasons,
      ...autonomousLearningReplayStopReasons,
    ]);
    expect(autonomousLearningReplayCapability).toBe(
      "autonomous_sourcing_learning_replay",
    );
    expect(autonomousLearningReplayIdempotencyKeyPrefix).toBe(
      "autonomous-sourcing-learning-replay:",
    );
    expect(autonomousLearningReplayIdempotencyKeyPrefix).not.toBe(
      "autonomous-sourcing-learning:",
    );
    expect(autonomousLearningReplayReserveMicroUsd).toBe(250_000);
    expect(autonomousLearningReplayAttemptsMaximum).toBe(2);
    expect(autonomousLearningReplayRequestOutcomes).toHaveLength(19);
    expect(new Set(autonomousLearningReplayRequestOutcomes).size).toBe(19);
  });

  it.each([
    [1, 2, 4, 2 * 250_000 + 2 * 200_000],
    [2, 3, 6, 2 * 250_000 + 4 * 200_000],
    [125, 126, 252, 2 * 250_000 + 250 * 200_000],
  ])(
    "estimates %i batches as %i expected and %i most model calls",
    (batches, expected, maximum, cost) => {
      expect(estimateAutonomousLearningReplayModelCalls(batches)).toEqual({
        expected,
        maximum,
        maximumCostMicroUsd: cost,
      });
    },
  );

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "refuses an estimate over %s batches",
    (batches) => {
      expect(() => estimateAutonomousLearningReplayModelCalls(batches)).toThrow(
        RangeError,
      );
    },
  );

  it.each([
    [10, 8, 80, true],
    [10, 7, 80, false],
    [100, 80, 80, true],
    [100, 79, 80, false],
    [5, 4, 80, true],
    [5, 3, 80, false],
    [3, 3, 100, true],
    [3, 2, 100, false],
    [1, 1, 1, true],
    [0, 0, 80, false],
    [7, 0, 1, false],
  ])(
    "reads %i shown, %i decided at %i percent as decided: %s",
    (shown, decided, percent, expected) => {
      expect(isAutonomousSourcingCycleDecided(shown, decided, percent)).toBe(
        expected,
      );
    },
  );

  it.each([
    [-1, 0, 80],
    [2, 3, 80],
    [2, 1, 0],
    [2, 1, 101],
    [2.5, 1, 80],
  ])("refuses the share %s, %s, %s", (shown, decided, percent) => {
    expect(() =>
      isAutonomousSourcingCycleDecided(shown, decided, percent),
    ).toThrow(RangeError);
  });

  it("needs a cap with room for the learning call and one judge batch", () => {
    expect(isAutonomousLearningReplayLimitValid(10, 450_000)).toBe(true);
    expect(isAutonomousLearningReplayLimitValid(10, 449_999)).toBe(false);
    expect(isAutonomousLearningReplayLimitValid(10, 200_000)).toBe(false);
    expect(isAutonomousLearningReplayLimitValid(1000, 50_000_000)).toBe(true);
    expect(isAutonomousLearningReplayLimitValid(1001, 50_000_000)).toBe(false);
    expect(isAutonomousLearningReplayLimitValid(10, 50_000_001)).toBe(false);
  });
});
