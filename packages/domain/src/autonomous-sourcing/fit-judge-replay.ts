/**
 * Replaying the fit judge against the decisions a Client Placement Lead already made, and how the
 * answer is scored. This is the `fit` kind of the operator judge replay: the same tables, the same
 * consent and one-active rules and the same cube of counts as the batch judge's replay, with
 * the differences the fit judge brings. It reads the Role's current brief, which one replay pins
 * before any call, judges each decided profile alone with one repair turn and one fresh retry, and
 * stores only readings, their basis, hit keys, verdicts, turns, rank and confidence. No quote,
 * inference, reason or profile is kept.
 *
 * The report is read from counts alone. Besides the batch judge's agreement figures it states what
 * the proof of the judge needs: the approvals the judge would have rejected (an answer too invalid
 * to use counts as rejected, since a Member would never have seen it), the rejections it would have
 * passed, how often a reading was inferred and how strong approvals split by basis, how often a
 * repair turn was needed, the invalid answers by reason, and what a profile and a round cost. The
 * pass marks of `fit-judge-pass-marks.ts` are read from the same figures.
 *
 * Every tuple and constant below is also a literal in
 * `supabase/migrations/*_autonomous_sourcing_fit_judge_replay.sql`, and
 * `scripts/database/autonomous-sourcing-fit-judge-replay-catalogue.test.ts` fails when a literal
 * differs from its value.
 */

import {
  evaluateAutonomousFitJudgeApprovalsRejectedMark,
  evaluateAutonomousFitJudgeReplayDecisionsMark,
  evaluateAutonomousFitJudgeStrongOverMaybeMark,
  type AutonomousFitJudgePassMarkVerdict,
} from "./fit-judge-pass-marks.ts";
import {
  autonomousJudgeReplayKinds,
  autonomousJudgeReplayMinDenominator,
  autonomousJudgeReplayPopulations,
  autonomousJudgeReplayRecordedStopReasons,
  autonomousJudgeReplayHumanDecisions,
  scoreAutonomousJudgeReplay,
  type AutonomousJudgeReplayCubeCell,
  type AutonomousJudgeReplayHumanDecision,
  type AutonomousJudgeReplayPopulation,
  type AutonomousJudgeReplayRate,
  type AutonomousJudgeReplayReadingCell,
  type AutonomousJudgeReplayScore,
} from "./judge-replay.ts";
import {
  autonomousSourcingVerdicts,
  type AutonomousSourcingVerdict,
} from "./verdict.ts";

export const autonomousFitJudgeReplayKind = "fit" as const;

/** The kinds a replay row may hold: the batch judge's two and this one. */
export const autonomousJudgeReplayAllKinds = Object.freeze([
  ...autonomousJudgeReplayKinds,
  autonomousFitJudgeReplayKind,
] as const);
export type AutonomousJudgeReplayAnyKind =
  (typeof autonomousJudgeReplayAllKinds)[number];

/** The stop reason only a fit replay can give: the Role's brief could not be built. */
export const autonomousFitJudgeReplayStopReasons = Object.freeze([
  "brief_not_ready",
] as const);

/** Every stop reason a replay row may hold. */
export const autonomousJudgeReplayAllStopReasons = Object.freeze([
  ...autonomousJudgeReplayRecordedStopReasons,
  ...autonomousFitJudgeReplayStopReasons,
] as const);
export type AutonomousJudgeReplayAnyStopReason =
  (typeof autonomousJudgeReplayAllStopReasons)[number];

/** The AI run capability of every replayed call, so spend reports show it on its own line. */
export const autonomousFitJudgeReplayCapability =
  "autonomous_sourcing_fit_judge_replay" as const;

/** The prefix of each call's AI run idempotency key, before the replay, batch and call number. */
export const autonomousFitJudgeReplayIdempotencyKeyPrefix =
  "autonomous-sourcing-fit-judge-replay:" as const;

/** A profile gets two attempts of two calls, so a decision costs four calls at most. */
export const autonomousFitJudgeReplayCallsPerProfileMaximum = 4 as const;

export const autonomousFitJudgeReplayJobType =
  "replay-autonomous-sourcing-fit-judgement-v1" as const;

export const autonomousFitJudgeReplayRequestOutcomes = Object.freeze([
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
] as const);
export type AutonomousFitJudgeReplayRequestOutcome =
  (typeof autonomousFitJudgeReplayRequestOutcomes)[number];

export const autonomousFitJudgeReplayClaimOutcomes = Object.freeze([
  "claimed",
  "busy",
  "stale",
  "not_found",
] as const);
export type AutonomousFitJudgeReplayClaimOutcome =
  (typeof autonomousFitJudgeReplayClaimOutcomes)[number];

export const autonomousFitJudgeReplayPinOutcomes = Object.freeze([
  "pinned",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousFitJudgeReplayPinOutcome =
  (typeof autonomousFitJudgeReplayPinOutcomes)[number];

export const autonomousFitJudgeReplayBeginOutcomes = Object.freeze([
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
] as const);
export type AutonomousFitJudgeReplayBeginOutcome =
  (typeof autonomousFitJudgeReplayBeginOutcomes)[number];

export const autonomousFitJudgeReplaySettleOutcomes = Object.freeze([
  "settled",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousFitJudgeReplaySettleOutcome =
  (typeof autonomousFitJudgeReplaySettleOutcomes)[number];

/** How a call ended; the same four as the engine's fit judge. */
export const autonomousFitJudgeReplaySettleKinds = Object.freeze([
  "answered",
  "repair_requested",
  "provider_failed",
  "judge_unavailable",
] as const);
export type AutonomousFitJudgeReplaySettleKind =
  (typeof autonomousFitJudgeReplaySettleKinds)[number];

export const autonomousFitJudgeReplayFinalizeOutcomes = Object.freeze([
  "finalized",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousFitJudgeReplayFinalizeOutcome =
  (typeof autonomousFitJudgeReplayFinalizeOutcomes)[number];

export const autonomousFitJudgeReplayReportOutcomes = Object.freeze([
  "loaded",
  "not_found",
  "compare_not_found",
  "invalid_request",
] as const);
export type AutonomousFitJudgeReplayReportOutcome =
  (typeof autonomousFitJudgeReplayReportOutcomes)[number];

export type AutonomousFitJudgeReplayEstimate = Readonly<{
  /** One batch for each selected decision: the fit judge reads one profile a call. */
  batches: number;
  maxCostMicroUsd: number;
  maxModelCalls: number;
}>;

/**
 * What a fit replay of `selected` decisions can cost at most: every one takes its four calls, and
 * each call holds the judge's reserve against the cap. The operator's accepted maximum of model
 * calls must reach this number before a request is written.
 */
export function estimateAutonomousFitJudgeReplay(
  selected: number,
  reserveMicroUsd: number,
): AutonomousFitJudgeReplayEstimate {
  if (!Number.isSafeInteger(selected) || selected < 0) {
    throw new RangeError("A replay selects a whole number of decisions.");
  }
  if (!Number.isSafeInteger(reserveMicroUsd) || reserveMicroUsd < 0) {
    throw new RangeError("The reserve is a whole number of micro-USD.");
  }
  const maxModelCalls =
    autonomousFitJudgeReplayCallsPerProfileMaximum * selected;
  return Object.freeze({
    batches: selected,
    maxCostMicroUsd: maxModelCalls * reserveMicroUsd,
    maxModelCalls,
  });
}

// ---------------------------------------------------------------------------
// The report block
// ---------------------------------------------------------------------------

/**
 * Judged results sharing a fit verdict, a human decision and whether a met reading rests on an
 * inference, with the readings they hold. Inferred readings are the ones the model drew from
 * facts on the profile rather than read off it.
 */
export type AutonomousFitJudgeReplayInferredCell = Readonly<{
  replay: AutonomousSourcingVerdict;
  human: AutonomousJudgeReplayHumanDecision;
  /** True when at least one met must-have reading is inferred. */
  withInferredMet: boolean;
  count: number;
  /** Of `count`, the results with any inferred reading. */
  withInferred: number;
  inferredReadings: number;
  mustHaveReadings: number;
}>;

export type AutonomousFitJudgeReplayInvalidReason =
  | "output_invalid"
  | "must_have_coverage"
  | "nice_to_have_coverage"
  | "unknown_anti_pattern"
  | "protected_attribute";

export const autonomousFitJudgeReplayInvalidReasons = Object.freeze([
  "output_invalid",
  "must_have_coverage",
  "nice_to_have_coverage",
  "unknown_anti_pattern",
  "protected_attribute",
] as const satisfies readonly AutonomousFitJudgeReplayInvalidReason[]);

export type AutonomousFitJudgeReplayBlock = Readonly<{
  briefId: string | null;
  briefRoleBrainVersionId: string | null;
  /** Judged results decided under a Role Brain version other than the brief's. */
  brainChanged: number;
  /** Answers (judged or invalid) by the turns of their last attempt. */
  turns: Readonly<{ one: number; two: number }>;
  inferred: readonly AutonomousFitJudgeReplayInferredCell[];
  invalid: Readonly<{
    byReason: readonly Readonly<{
      reason: AutonomousFitJudgeReplayInvalidReason;
      count: number;
    }>[];
    approved: number;
    rejected: number;
  }>;
  cost: Readonly<{
    /** Decisions with at least one call. */
    profiles: number;
    totalMicroUsd: number;
    averageMicroUsd: number | null;
    p90MicroUsd: number | null;
    maxMicroUsd: number | null;
    calls: number;
    unpricedCalls: number;
    judgedPerCycleMax: number;
    cycleCapMicroUsd: number;
  }>;
}>;

/** A decision judged by the fit judge and by a completed batch judge replay of the same Role. */
export type AutonomousFitJudgeReplayComparisonCell = Readonly<{
  population: AutonomousJudgeReplayPopulation;
  /** The verdict of the batch judge's replay. */
  prompt: AutonomousSourcingVerdict;
  fit: AutonomousSourcingVerdict;
  human: AutonomousJudgeReplayHumanDecision;
  count: number;
}>;

export type AutonomousFitJudgeReplayVerdictFigure = Readonly<{
  approved: number;
  approvalRate: AutonomousJudgeReplayRate;
  count: number;
}>;

export type AutonomousFitJudgeReplayScore = Readonly<{
  /** The batch judge's figures over the fit verdicts: agreement, the matrix, recall. */
  base: AutonomousJudgeReplayScore;
  approvalsRejected: Readonly<{
    approved: number;
    /** Approved decisions the judge rates `no`, plus the approved ones it answered invalidly. */
    rejected: number;
    invalidApproved: number;
    rate: AutonomousJudgeReplayRate;
  }>;
  rejectionsPassed: Readonly<{
    rejected: number;
    /** Rejected decisions the judge rates strong or maybe. */
    passed: number;
    rate: AutonomousJudgeReplayRate;
  }>;
  inferred: Readonly<{
    readings: AutonomousJudgeReplayRate;
    judgedWithInferred: AutonomousJudgeReplayRate;
  }>;
  strongApproval: Readonly<{
    allStated: AutonomousFitJudgeReplayVerdictFigure;
    withInferred: AutonomousFitJudgeReplayVerdictFigure;
  }>;
  repair: Readonly<{
    answers: number;
    twoTurn: number;
    rate: AutonomousJudgeReplayRate;
  }>;
  invalid: Readonly<{
    total: number;
    byReason: AutonomousFitJudgeReplayBlock["invalid"]["byReason"];
    approved: number;
    rejected: number;
  }>;
  cost: Readonly<{
    profiles: number;
    totalMicroUsd: number;
    averageMicroUsd: number | null;
    p90MicroUsd: number | null;
    maxMicroUsd: number | null;
    calls: number;
    unpricedCalls: number;
    /** What a round at the policy's limit would cost at the average and at the 90th percentile. */
    round: Readonly<{
      limit: number;
      atAverageMicroUsd: number | null;
      atP90MicroUsd: number | null;
      cycleCapMicroUsd: number;
    }>;
  }>;
  brief: Readonly<{ briefId: string | null; brainChanged: number }>;
  /** The cross cube against a batch judge replay, or null when none was asked for. */
  comparison: AutonomousJudgeReplayScore | null;
}>;

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function rateOf(
  numerator: number,
  denominator: number,
): AutonomousJudgeReplayRate {
  if (denominator < autonomousJudgeReplayMinDenominator) {
    return Object.freeze({
      denominator,
      kind: "too_few" as const,
      needed: autonomousJudgeReplayMinDenominator,
    });
  }
  return Object.freeze({
    denominator,
    kind: "rate" as const,
    numerator,
  });
}

function contradiction(): never {
  throw new RangeError("The fit replay report contradicts itself.");
}

function verdictFigure(
  count: number,
  approved: number,
): AutonomousFitJudgeReplayVerdictFigure {
  return Object.freeze({
    approvalRate: rateOf(approved, count),
    approved,
    count,
  });
}

/**
 * The figures of a fit replay: the batch judge's score over the same cube, then the figures the
 * fit judge adds. Throws on a block that contradicts the cube, so a figure is never computed from
 * numbers that cannot all be true.
 */
export function scoreAutonomousFitJudgeReplay(
  input: Readonly<{
    cube: readonly AutonomousJudgeReplayCubeCell[];
    readings: readonly AutonomousJudgeReplayReadingCell[];
    fit: AutonomousFitJudgeReplayBlock;
    comparison: readonly AutonomousFitJudgeReplayComparisonCell[] | null;
  }>,
): AutonomousFitJudgeReplayScore {
  const base = scoreAutonomousJudgeReplay({
    cube: input.cube,
    readings: input.readings,
  });
  const { fit } = input;

  let judged = 0;
  const cubeBy = new Map<string, number>();
  for (const cell of input.cube) {
    judged += cell.count;
    const key = `${cell.replay}|${cell.human}`;
    cubeBy.set(key, (cubeBy.get(key) ?? 0) + cell.count);
  }

  const inferredBy = new Map<string, number>();
  const seenInferred = new Set<string>();
  let inferredReadings = 0;
  let mustHaveReadings = 0;
  let judgedWithInferred = 0;
  let strongAllStated = 0;
  let strongAllStatedApproved = 0;
  let strongWithInferred = 0;
  let strongWithInferredApproved = 0;
  for (const cell of fit.inferred) {
    const key = `${cell.replay}|${cell.human}|${String(cell.withInferredMet)}`;
    if (
      !(autonomousSourcingVerdicts as readonly string[]).includes(
        cell.replay,
      ) ||
      !(autonomousJudgeReplayHumanDecisions as readonly string[]).includes(
        cell.human,
      ) ||
      typeof cell.withInferredMet !== "boolean" ||
      !isCount(cell.count) ||
      !isCount(cell.withInferred) ||
      !isCount(cell.inferredReadings) ||
      !isCount(cell.mustHaveReadings) ||
      cell.withInferred > cell.count ||
      cell.inferredReadings > cell.mustHaveReadings ||
      (cell.withInferredMet && cell.withInferred !== cell.count) ||
      seenInferred.has(key)
    ) {
      return contradiction();
    }
    seenInferred.add(key);
    const pair = `${cell.replay}|${cell.human}`;
    inferredBy.set(pair, (inferredBy.get(pair) ?? 0) + cell.count);
    inferredReadings += cell.inferredReadings;
    mustHaveReadings += cell.mustHaveReadings;
    judgedWithInferred += cell.withInferred;
    if (cell.replay === "strong") {
      const approved = cell.human === "approved" ? cell.count : 0;
      if (cell.withInferredMet) {
        strongWithInferred += cell.count;
        strongWithInferredApproved += approved;
      } else {
        strongAllStated += cell.count;
        strongAllStatedApproved += approved;
      }
    }
  }
  if (inferredBy.size !== cubeBy.size) return contradiction();
  for (const [pair, count] of cubeBy) {
    if (inferredBy.get(pair) !== count) return contradiction();
  }

  const reasons = new Set<string>();
  let invalidTotal = 0;
  for (const entry of fit.invalid.byReason) {
    if (
      !(autonomousFitJudgeReplayInvalidReasons as readonly string[]).includes(
        entry.reason,
      ) ||
      !isCount(entry.count) ||
      reasons.has(entry.reason)
    ) {
      return contradiction();
    }
    reasons.add(entry.reason);
    invalidTotal += entry.count;
  }
  if (
    !isCount(fit.invalid.approved) ||
    !isCount(fit.invalid.rejected) ||
    fit.invalid.approved + fit.invalid.rejected !== invalidTotal
  ) {
    return contradiction();
  }

  const answers = judged + invalidTotal;
  if (
    !isCount(fit.turns.one) ||
    !isCount(fit.turns.two) ||
    fit.turns.one + fit.turns.two !== answers ||
    !isCount(fit.brainChanged) ||
    fit.brainChanged > judged
  ) {
    return contradiction();
  }
  const { cost } = fit;
  const costCounts = [
    cost.profiles,
    cost.totalMicroUsd,
    cost.calls,
    cost.unpricedCalls,
    cost.judgedPerCycleMax,
    cost.cycleCapMicroUsd,
  ];
  if (
    costCounts.some((value) => !isCount(value)) ||
    cost.profiles < answers ||
    cost.unpricedCalls > cost.calls ||
    cost.judgedPerCycleMax < 1 ||
    (cost.averageMicroUsd === null) !== (cost.p90MicroUsd === null) ||
    (cost.averageMicroUsd === null) !== (cost.maxMicroUsd === null) ||
    (cost.profiles === 0) !== (cost.averageMicroUsd === null) ||
    [cost.averageMicroUsd, cost.p90MicroUsd, cost.maxMicroUsd].some(
      (value) => value !== null && !isCount(value),
    ) ||
    (cost.p90MicroUsd !== null &&
      cost.maxMicroUsd !== null &&
      cost.p90MicroUsd > cost.maxMicroUsd)
  ) {
    return contradiction();
  }

  let approved = 0;
  let rejectedByVerdict = 0;
  let rejected = 0;
  let passed = 0;
  for (const cell of input.cube) {
    if (cell.human === "approved") {
      approved += cell.count;
      if (cell.replay === "no") rejectedByVerdict += cell.count;
    } else {
      rejected += cell.count;
      if (cell.replay !== "no") passed += cell.count;
    }
  }

  const comparison =
    input.comparison === null
      ? null
      : scoreAutonomousJudgeReplay({
          cube: input.comparison.map((cell): AutonomousJudgeReplayCubeCell => {
            if (
              !(autonomousJudgeReplayPopulations as readonly string[]).includes(
                cell.population,
              )
            ) {
              return contradiction();
            }
            return {
              count: cell.count,
              human: cell.human,
              original: cell.prompt,
              population: cell.population,
              replay: cell.fit,
              samePrompt: false,
            };
          }),
          readings: [],
        });

  const round = (value: number | null): number | null =>
    value === null ? null : value * cost.judgedPerCycleMax;

  return Object.freeze({
    approvalsRejected: Object.freeze({
      approved: approved + fit.invalid.approved,
      invalidApproved: fit.invalid.approved,
      rate: rateOf(
        rejectedByVerdict + fit.invalid.approved,
        approved + fit.invalid.approved,
      ),
      rejected: rejectedByVerdict + fit.invalid.approved,
    }),
    base,
    brief: Object.freeze({
      brainChanged: fit.brainChanged,
      briefId: fit.briefId,
    }),
    comparison,
    cost: Object.freeze({
      averageMicroUsd: cost.averageMicroUsd,
      calls: cost.calls,
      maxMicroUsd: cost.maxMicroUsd,
      p90MicroUsd: cost.p90MicroUsd,
      profiles: cost.profiles,
      round: Object.freeze({
        atAverageMicroUsd: round(cost.averageMicroUsd),
        atP90MicroUsd: round(cost.p90MicroUsd),
        cycleCapMicroUsd: cost.cycleCapMicroUsd,
        limit: cost.judgedPerCycleMax,
      }),
      totalMicroUsd: cost.totalMicroUsd,
      unpricedCalls: cost.unpricedCalls,
    }),
    inferred: Object.freeze({
      judgedWithInferred: rateOf(judgedWithInferred, judged),
      readings: rateOf(inferredReadings, mustHaveReadings),
    }),
    invalid: Object.freeze({
      approved: fit.invalid.approved,
      byReason: fit.invalid.byReason,
      rejected: fit.invalid.rejected,
      total: invalidTotal,
    }),
    rejectionsPassed: Object.freeze({
      passed,
      rate: rateOf(passed, rejected),
      rejected,
    }),
    repair: Object.freeze({
      answers,
      rate: rateOf(fit.turns.two, answers),
      twoTurn: fit.turns.two,
    }),
    strongApproval: Object.freeze({
      allStated: verdictFigure(strongAllStated, strongAllStatedApproved),
      withInferred: verdictFigure(
        strongWithInferred,
        strongWithInferredApproved,
      ),
    }),
  });
}

/**
 * The pass marks a real replay can read: approvals rejected, strong against maybe, and the number
 * of decisions. The injection mark is read from the fixtures, not from a replay.
 */
export function evaluateAutonomousFitJudgeReplayMarks(
  score: AutonomousFitJudgeReplayScore,
): readonly AutonomousFitJudgePassMarkVerdict[] {
  const all = score.base.all.all.byVerdict.replay;
  return Object.freeze([
    evaluateAutonomousFitJudgeApprovalsRejectedMark({
      approved: score.approvalsRejected.approved,
      rejectedOrInvalid: score.approvalsRejected.rejected,
    }),
    evaluateAutonomousFitJudgeStrongOverMaybeMark({
      maybeApproved: all.maybe.approved,
      maybeCount: all.maybe.count,
      strongApproved: all.strong.approved,
      strongCount: all.strong.count,
    }),
    evaluateAutonomousFitJudgeReplayDecisionsMark(
      score.base.all.all.judged + score.invalid.total,
    ),
  ]);
}
