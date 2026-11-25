/**
 * Replaying a judge prompt against the decisions Members already made, and how the
 * answer is scored.
 *
 * A replay asks one stored judge prompt row to judge again, with the inputs the
 * Member's original judgement was given, the results whose current decision a
 * client that allowed training use made. The report is a cube of counts and
 * nothing else: for each population, whether the replayed prompt is the one that
 * judged the result the first time, the original verdict, the replay verdict and
 * the Member's decision. The figures below are read from that cube alone, so no
 * profile, reason, note or evidence is needed to score a replay.
 *
 * `show` means strong or maybe: a result the judge would put in front of a Member.
 * A decision agrees with a verdict when the verdict shows and the Member approved,
 * or the verdict hides and the Member rejected. A rate is shown only when its
 * denominator reaches `autonomousJudgeReplayMinDenominator`; below that it reads
 * "too few" and carries the count, never a rounded share.
 *
 * Every tuple, ceiling and the capability are also literals in
 * `supabase/migrations/*_autonomous_sourcing_judge_replay.sql`.
 * `scripts/database/autonomous-sourcing-judge-replay-catalogue.test.ts` fails when
 * a literal differs from the values here.
 */

import {
  autonomousSourcingVerdicts,
  type AutonomousSourcingVerdict,
} from "./verdict.ts";

export const autonomousJudgeReplayKinds = ["prompt", "learning"] as const;
export type AutonomousJudgeReplayKind =
  (typeof autonomousJudgeReplayKinds)[number];

export const autonomousJudgeReplayStatuses = [
  "queued",
  "judging",
  "completed",
  "failed",
] as const;
export type AutonomousJudgeReplayStatus =
  (typeof autonomousJudgeReplayStatuses)[number];

/** The statuses in which a replay is the one active replay. */
export const autonomousJudgeReplayActiveStatuses = [
  "queued",
  "judging",
] as const;

export const autonomousJudgeReplayStopReasons = [
  "cost_cap_reached",
  "prompt_unavailable",
  "judge_unavailable",
  "rounds_exhausted",
] as const;

/** The stop reasons only a learning replay's learning step can give. */
export const autonomousLearningReplayStopReasons = [
  "learning_prompt_unavailable",
  "learning_output_invalid",
  "learning_agent_unavailable",
  "learning_provider_failed",
  "learning_completion_refused",
  "consent_withdrawn",
] as const;
export type AutonomousLearningReplayStopReason =
  (typeof autonomousLearningReplayStopReasons)[number];

/** Every stop reason a replay row may hold: the judge's four and a learning replay's six. */
export const autonomousJudgeReplayRecordedStopReasons = [
  ...autonomousJudgeReplayStopReasons,
  ...autonomousLearningReplayStopReasons,
] as const;
export type AutonomousJudgeReplayStopReason =
  (typeof autonomousJudgeReplayRecordedStopReasons)[number];

export const autonomousJudgeReplayErrorCodes = [
  "workflow_retries_exhausted",
  "dispatch_lost",
  "run_lost",
] as const;
export type AutonomousJudgeReplayErrorCode =
  (typeof autonomousJudgeReplayErrorCodes)[number];

export const autonomousJudgeReplayBatchStatuses = [
  "pending",
  "claimed",
  "persisted",
  "failed",
] as const;
export type AutonomousJudgeReplayBatchStatus =
  (typeof autonomousJudgeReplayBatchStatuses)[number];

export const autonomousJudgeReplayResultStatuses = [
  "pending",
  "judged",
  "invalid",
  "skipped",
  "not_reached",
] as const;
export type AutonomousJudgeReplayResultStatus =
  (typeof autonomousJudgeReplayResultStatuses)[number];

export const autonomousJudgeReplaySkipReasons = [
  "profile_redacted",
  "consent_withdrawn",
  "suppressed",
] as const;
export type AutonomousJudgeReplaySkipReason =
  (typeof autonomousJudgeReplaySkipReasons)[number];

/** The population a replayed result came from: shown in the queue, or drawn into the reject sample. */
export const autonomousJudgeReplayPopulations = ["queue", "sample"] as const;
export type AutonomousJudgeReplayPopulation =
  (typeof autonomousJudgeReplayPopulations)[number];

export const autonomousJudgeReplayHumanDecisions = [
  "approved",
  "rejected",
] as const;
export type AutonomousJudgeReplayHumanDecision =
  (typeof autonomousJudgeReplayHumanDecisions)[number];

/** The most decisions one replay may select. */
export const autonomousJudgeReplayMaxDecisions = 1000;
/** The most a replay may spend, in millionths of a US dollar: fifty dollars. */
export const autonomousJudgeReplayCostCapCeilingMicroUsd = 50_000_000;
/**
 * What one replayed batch holds against the cap until its cost is known, and is
 * charged when the cost is unknown or lost to a crash: the judge's own reserve.
 */
export const autonomousJudgeReplayReserveMicroUsd = 200_000;
/** The denominator a rate needs before it is shown. */
export const autonomousJudgeReplayMinDenominator = 10;
/** The AI run capability of every replayed batch, so spend reports show it on its own line. */
export const autonomousJudgeReplayCapability =
  "autonomous_sourcing_judgement_replay";
/** The prefix of each attempt's AI run idempotency key, before the replay, batch and attempt. */
export const autonomousJudgeReplayIdempotencyKeyPrefix =
  "autonomous-sourcing-judge-replay:";
/** A queued replay whose event was never delivered ends as `dispatch_lost` after this many hours. */
export const autonomousJudgeReplayDispatchLostAfterHours = 1;
/**
 * A judging replay that nothing has claimed, released or finished for this many hours ends as `run_lost`:
 * its run was cancelled or its worker rolled back, and neither runs the failure handler.
 */
export const autonomousJudgeReplayRunLostAfterHours = 1;

/** One cell of the report cube: how many judged results share these five facts. */
export type AutonomousJudgeReplayCubeCell = Readonly<{
  population: AutonomousJudgeReplayPopulation;
  /** True when the replayed prompt is the prompt that judged the result originally. */
  samePrompt: boolean;
  original: AutonomousSourcingVerdict;
  replay: AutonomousSourcingVerdict;
  human: AutonomousJudgeReplayHumanDecision;
  count: number;
}>;

/** Readings compared between the original judgement and the replay, for one population and scope. */
export type AutonomousJudgeReplayReadingCell = Readonly<{
  population: AutonomousJudgeReplayPopulation;
  samePrompt: boolean;
  /** Pairs of (result, must-have) present in both judgements. */
  compared: number;
  /** Of those, the pairs whose readings are equal. */
  matching: number;
}>;

export type AutonomousJudgeReplayReport = Readonly<{
  cube: readonly AutonomousJudgeReplayCubeCell[];
  readings: readonly AutonomousJudgeReplayReadingCell[];
}>;

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function isOneOf<T extends string>(
  values: readonly T[],
  value: string,
): value is T {
  return (values as readonly string[]).includes(value);
}

/**
 * True only for a cube of known values with whole-number counts, in which no five
 * facts repeat, and for reading counts in which no pair repeats and matching never
 * exceeds compared. A figure is never made of numbers that contradict each other.
 */
export function isAutonomousJudgeReplayReportValid(
  report: AutonomousJudgeReplayReport,
): boolean {
  const seenCells = new Set<string>();
  for (const cell of report.cube) {
    const key = [
      cell.population,
      cell.samePrompt,
      cell.original,
      cell.replay,
      cell.human,
    ].join("|");
    if (
      !isOneOf(autonomousJudgeReplayPopulations, cell.population) ||
      typeof cell.samePrompt !== "boolean" ||
      !isOneOf(autonomousSourcingVerdicts, cell.original) ||
      !isOneOf(autonomousSourcingVerdicts, cell.replay) ||
      !isOneOf(autonomousJudgeReplayHumanDecisions, cell.human) ||
      !isCount(cell.count) ||
      seenCells.has(key)
    ) {
      return false;
    }
    seenCells.add(key);
  }
  const seenReadings = new Set<string>();
  for (const cell of report.readings) {
    const key = `${cell.population}|${String(cell.samePrompt)}`;
    if (
      !isOneOf(autonomousJudgeReplayPopulations, cell.population) ||
      typeof cell.samePrompt !== "boolean" ||
      !isCount(cell.compared) ||
      !isCount(cell.matching) ||
      cell.matching > cell.compared ||
      seenReadings.has(key)
    ) {
      return false;
    }
    seenReadings.add(key);
  }
  return true;
}

export type AutonomousJudgeReplayRate =
  | Readonly<{ kind: "too_few"; denominator: number; needed: number }>
  | Readonly<{ kind: "rate"; numerator: number; denominator: number }>;

function rateOf(
  numerator: number,
  denominator: number,
): AutonomousJudgeReplayRate {
  if (denominator < autonomousJudgeReplayMinDenominator) {
    return Object.freeze({
      denominator,
      kind: "too_few",
      needed: autonomousJudgeReplayMinDenominator,
    });
  }
  return Object.freeze({ denominator, kind: "rate", numerator });
}

export type AutonomousJudgeReplayDelta =
  | Readonly<{ kind: "too_few"; denominator: number; needed: number }>
  | Readonly<{
      kind: "delta";
      /** Agreeing results of the replay minus those of the original; may be negative. */
      difference: number;
      denominator: number;
    }>;

/** The results a verdict puts in front of a Member. */
function shows(verdict: AutonomousSourcingVerdict): boolean {
  return verdict !== "no";
}

function agrees(
  verdict: AutonomousSourcingVerdict,
  human: AutonomousJudgeReplayHumanDecision,
): boolean {
  return shows(verdict) === (human === "approved");
}

export type AutonomousJudgeReplayVerdictFigure = Readonly<{
  /** Judged results the verdict was given to. */
  count: number;
  approved: number;
  approvalRate: AutonomousJudgeReplayRate;
}>;

export type AutonomousJudgeReplayRecallFigure = Readonly<{
  /** Results a Member approved. */
  approved: number;
  /** Of those, the ones the verdict hides. */
  missed: number;
  recall: AutonomousJudgeReplayRate;
}>;

export type AutonomousJudgeReplayFigures = Readonly<{
  /** Judged results in the slice. */
  judged: number;
  humanAgreement: Readonly<{
    replay: AutonomousJudgeReplayRate;
    original: AutonomousJudgeReplayRate;
    delta: AutonomousJudgeReplayDelta;
  }>;
  byVerdict: Readonly<{
    replay: Readonly<
      Record<AutonomousSourcingVerdict, AutonomousJudgeReplayVerdictFigure>
    >;
    original: Readonly<
      Record<AutonomousSourcingVerdict, AutonomousJudgeReplayVerdictFigure>
    >;
  }>;
  missedGood: Readonly<{
    replay: AutonomousJudgeReplayRecallFigure;
    original: AutonomousJudgeReplayRecallFigure;
    /** Approved results the original showed and the replay hides. */
    newlyMissed: number;
    /** Approved results the original hid and the replay shows. */
    newlyFound: number;
  }>;
  difference: Readonly<{
    /** Judged results by original verdict, then by replay verdict. */
    matrix: Readonly<
      Record<
        AutonomousSourcingVerdict,
        Readonly<Record<AutonomousSourcingVerdict, number>>
      >
    >;
    verdictAgreement: AutonomousJudgeReplayRate;
    showFlipRate: AutonomousJudgeReplayRate;
    readingAgreement: AutonomousJudgeReplayRate;
  }>;
}>;

export type AutonomousJudgeReplayPopulationFilter =
  AutonomousJudgeReplayPopulation | "all";

type VerdictRecord<T> = Record<AutonomousSourcingVerdict, T>;

function emptyMatrix(): VerdictRecord<VerdictRecord<number>> {
  return {
    maybe: { maybe: 0, no: 0, strong: 0 },
    no: { maybe: 0, no: 0, strong: 0 },
    strong: { maybe: 0, no: 0, strong: 0 },
  };
}

function figuresFor(
  cells: readonly AutonomousJudgeReplayCubeCell[],
  readings: readonly AutonomousJudgeReplayReadingCell[],
): AutonomousJudgeReplayFigures {
  let judged = 0;
  let agreeReplay = 0;
  let agreeOriginal = 0;
  let approvedTotal = 0;
  let replayShownApproved = 0;
  let originalShownApproved = 0;
  let newlyMissed = 0;
  let newlyFound = 0;
  let verdictEqual = 0;
  let showFlips = 0;
  const matrix = emptyMatrix();
  const replayCount: VerdictRecord<number> = { maybe: 0, no: 0, strong: 0 };
  const replayApproved: VerdictRecord<number> = { maybe: 0, no: 0, strong: 0 };
  const originalCount: VerdictRecord<number> = { maybe: 0, no: 0, strong: 0 };
  const originalApproved: VerdictRecord<number> = {
    maybe: 0,
    no: 0,
    strong: 0,
  };

  for (const cell of cells) {
    const { count, human, original, replay } = cell;
    judged += count;
    matrix[original][replay] += count;
    replayCount[replay] += count;
    originalCount[original] += count;
    if (human === "approved") {
      approvedTotal += count;
      replayApproved[replay] += count;
      originalApproved[original] += count;
      if (shows(replay)) replayShownApproved += count;
      if (shows(original)) originalShownApproved += count;
      if (shows(original) && !shows(replay)) newlyMissed += count;
      if (!shows(original) && shows(replay)) newlyFound += count;
    }
    if (agrees(replay, human)) agreeReplay += count;
    if (agrees(original, human)) agreeOriginal += count;
    if (original === replay) verdictEqual += count;
    if (shows(original) !== shows(replay)) showFlips += count;
  }

  let compared = 0;
  let matching = 0;
  for (const cell of readings) {
    compared += cell.compared;
    matching += cell.matching;
  }

  const verdictFigures = (
    counts: VerdictRecord<number>,
    approved: VerdictRecord<number>,
  ): VerdictRecord<AutonomousJudgeReplayVerdictFigure> => {
    const figure = (verdict: AutonomousSourcingVerdict) =>
      Object.freeze({
        approvalRate: rateOf(approved[verdict], counts[verdict]),
        approved: approved[verdict],
        count: counts[verdict],
      });
    return Object.freeze({
      maybe: figure("maybe"),
      no: figure("no"),
      strong: figure("strong"),
    });
  };

  return Object.freeze({
    byVerdict: Object.freeze({
      original: verdictFigures(originalCount, originalApproved),
      replay: verdictFigures(replayCount, replayApproved),
    }),
    difference: Object.freeze({
      matrix: Object.freeze({
        maybe: Object.freeze({ ...matrix.maybe }),
        no: Object.freeze({ ...matrix.no }),
        strong: Object.freeze({ ...matrix.strong }),
      }),
      readingAgreement: rateOf(matching, compared),
      showFlipRate: rateOf(showFlips, judged),
      verdictAgreement: rateOf(verdictEqual, judged),
    }),
    humanAgreement: Object.freeze({
      delta:
        judged < autonomousJudgeReplayMinDenominator
          ? Object.freeze({
              denominator: judged,
              kind: "too_few" as const,
              needed: autonomousJudgeReplayMinDenominator,
            })
          : Object.freeze({
              denominator: judged,
              difference: agreeReplay - agreeOriginal,
              kind: "delta" as const,
            }),
      original: rateOf(agreeOriginal, judged),
      replay: rateOf(agreeReplay, judged),
    }),
    judged,
    missedGood: Object.freeze({
      newlyFound,
      newlyMissed,
      original: Object.freeze({
        approved: approvedTotal,
        missed: approvedTotal - originalShownApproved,
        recall: rateOf(originalShownApproved, approvedTotal),
      }),
      replay: Object.freeze({
        approved: approvedTotal,
        missed: approvedTotal - replayShownApproved,
        recall: rateOf(replayShownApproved, approvedTotal),
      }),
    }),
  });
}

export type AutonomousJudgeReplayScore = Readonly<{
  /** Every judged result, then only the ones the replayed prompt had already judged. */
  all: Readonly<
    Record<AutonomousJudgeReplayPopulationFilter, AutonomousJudgeReplayFigures>
  >;
  samePrompt: Readonly<
    Record<AutonomousJudgeReplayPopulationFilter, AutonomousJudgeReplayFigures>
  >;
  /**
   * The run-to-run baseline: of the results the replayed prompt had judged itself,
   * the share whose verdict changed anyway. It is the noise floor of the model and
   * the batching, and is the complement of the same-prompt verdict agreement.
   */
  expectedNoiseFlipRate: AutonomousJudgeReplayRate;
  /** True when every judged result had been judged by the replayed prompt. */
  wholeReplayIsBaseline: boolean;
}>;

/**
 * The figures of a replay, for each population and for both together, over every
 * judged result and over the ones the replayed prompt had already judged. Throws on
 * a report that contradicts itself, so a figure is never computed from nonsense.
 */
export function scoreAutonomousJudgeReplay(
  report: AutonomousJudgeReplayReport,
): AutonomousJudgeReplayScore {
  if (!isAutonomousJudgeReplayReportValid(report)) {
    throw new RangeError("The replay report contradicts itself.");
  }
  const slice = (
    samePromptOnly: boolean,
  ): Record<
    AutonomousJudgeReplayPopulationFilter,
    AutonomousJudgeReplayFigures
  > => {
    const cells = report.cube.filter(
      (cell) => !samePromptOnly || cell.samePrompt,
    );
    const readings = report.readings.filter(
      (cell) => !samePromptOnly || cell.samePrompt,
    );
    return {
      all: figuresFor(cells, readings),
      queue: figuresFor(
        cells.filter((cell) => cell.population === "queue"),
        readings.filter((cell) => cell.population === "queue"),
      ),
      sample: figuresFor(
        cells.filter((cell) => cell.population === "sample"),
        readings.filter((cell) => cell.population === "sample"),
      ),
    };
  };

  const everything = slice(false);
  const sameOnly = slice(true);
  const sameJudged = sameOnly.all.judged;
  const sameEqual = report.cube
    .filter((cell) => cell.samePrompt && cell.original === cell.replay)
    .reduce((total, cell) => total + cell.count, 0);

  return Object.freeze({
    all: Object.freeze(everything),
    expectedNoiseFlipRate: rateOf(sameJudged - sameEqual, sameJudged),
    samePrompt: Object.freeze(sameOnly),
    wholeReplayIsBaseline:
      everything.all.judged > 0 && everything.all.judged === sameJudged,
  });
}

/** A request's two limits: whole numbers inside the ceilings, with room for at least one batch. */
export function isAutonomousJudgeReplayLimitValid(
  maxDecisions: number,
  costCapMicroUsd: number,
): boolean {
  return (
    Number.isSafeInteger(maxDecisions) &&
    maxDecisions >= 1 &&
    maxDecisions <= autonomousJudgeReplayMaxDecisions &&
    Number.isSafeInteger(costCapMicroUsd) &&
    costCapMicroUsd >= autonomousJudgeReplayReserveMicroUsd &&
    costCapMicroUsd <= autonomousJudgeReplayCostCapCeilingMicroUsd
  );
}

// ---------------------------------------------------------------------------
// PRO-663. The learning replay: a learning prompt row replayed on a time split.
// ---------------------------------------------------------------------------

/**
 * The learning step's own state. `pending` until the learnings are written, `completed` once they are,
 * `stopped` when the step could not finish. `abandoned` is only ever on a replay that has ended: it
 * ended another way (lost, retries exhausted) while the step was still pending. The replay's status
 * stays `queued`, `judging`, `completed` or `failed`, so its one-active rule is unchanged.
 */
export const autonomousLearningReplayStatuses = [
  "pending",
  "completed",
  "stopped",
  "abandoned",
] as const;
export type AutonomousLearningReplayStatus =
  (typeof autonomousLearningReplayStatuses)[number];

/**
 * Which learning states a replay's own status allows: a queued replay's step is pending, a judging
 * replay's is pending, completed or stopped, and a replay that ended (completed or failed) never leaves
 * the step pending. The database holds the same table as a check constraint.
 */
export function isAutonomousLearningStatePossible(
  replayStatus: AutonomousJudgeReplayStatus,
  learningStatus: AutonomousLearningReplayStatus,
): boolean {
  switch (replayStatus) {
    case "queued":
      return learningStatus === "pending";
    case "judging":
      return learningStatus !== "abandoned";
    case "completed":
    case "failed":
      return learningStatus !== "pending";
  }
}

/** The AI run capability of every learning attempt of a replay, so spend reports show it on its own line. */
export const autonomousLearningReplayCapability =
  "autonomous_sourcing_learning_replay";
/** The prefix of each learning attempt's AI run idempotency key, before the replay and attempt. */
export const autonomousLearningReplayIdempotencyKeyPrefix =
  "autonomous-sourcing-learning-replay:";
/**
 * What one learning attempt holds against the replay's cap until its cost is known, and is charged when the
 * cost is unknown or lost to a crash: the learning agent's own reserve.
 */
export const autonomousLearningReplayReserveMicroUsd = 250_000;
/** The learning step makes at most this many model calls: an invalid first answer is asked once more. */
export const autonomousLearningReplayAttemptsMaximum = 2;
/** A judge batch makes at most this many model calls, as in a prompt replay. */
export const autonomousLearningReplayJudgeAttemptsMaximum = 2;

/** Every answer of the learning request door, in the door's own words. */
export const autonomousLearningReplayRequestOutcomes = [
  "estimated",
  "requested",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "learning_prompt_not_found",
  "learning_prompt_retired",
  "learning_prompt_schema_unsupported",
  "role_not_found",
  "test_cycle_not_found",
  "test_cycle_not_decided",
  "too_few_decided_cycles",
  "judge_prompt_retired",
  "no_training_decisions",
  "nothing_to_replay",
  "cost_cap_too_low",
  "estimate_exceeded",
  "replay_active",
  "idempotency_conflict",
] as const;
export type AutonomousLearningReplayRequestOutcome =
  (typeof autonomousLearningReplayRequestOutcomes)[number];

export type AutonomousLearningReplayModelCalls = Readonly<{
  /** One learning call and one call for each batch. */
  expected: number;
  /** Two learning calls and two calls for each batch. */
  maximum: number;
  /** What the most calls could cost in millionths of a US dollar, at each call's reserve. */
  maximumCostMicroUsd: number;
}>;

/**
 * What a learning replay may call the model: the learning step once, twice when the first answer is
 * invalid, and each of the `batches` the judge's planner makes over the selected results once, twice
 * when its first answer is invalid. The request door computes the same three numbers in SQL.
 */
export function estimateAutonomousLearningReplayModelCalls(
  batches: number,
): AutonomousLearningReplayModelCalls {
  if (!Number.isSafeInteger(batches) || batches < 1) {
    throw new RangeError("A learning replay judges at least one batch.");
  }
  return Object.freeze({
    expected: 1 + batches,
    maximum:
      autonomousLearningReplayAttemptsMaximum +
      autonomousLearningReplayJudgeAttemptsMaximum * batches,
    maximumCostMicroUsd:
      autonomousLearningReplayAttemptsMaximum *
        autonomousLearningReplayReserveMicroUsd +
      autonomousLearningReplayJudgeAttemptsMaximum *
        batches *
        autonomousJudgeReplayReserveMicroUsd,
  });
}

/**
 * Whether a cycle is decided: it showed at least one result, and its Members decided at least `percent`
 * percent of the results it showed (the `cycle_decided_percent` of the policy version the cycle pinned).
 * The SQL helper `private.autonomous_sourcing_replay_decided_cycles` holds the same rule.
 */
export function isAutonomousSourcingCycleDecided(
  shown: number,
  decided: number,
  percent: number,
): boolean {
  if (
    !Number.isSafeInteger(shown) ||
    !Number.isSafeInteger(decided) ||
    !Number.isSafeInteger(percent) ||
    shown < 0 ||
    decided < 0 ||
    decided > shown ||
    percent < 1 ||
    percent > 100
  ) {
    throw new RangeError("A decided share needs counts and a whole percent.");
  }
  return shown > 0 && decided * 100 >= percent * shown;
}

/**
 * A learning request's limits: the prompt replay's, with room for the learning call and one judge
 * batch, because the learning step is admitted only when both fit under the cap.
 */
export function isAutonomousLearningReplayLimitValid(
  maxDecisions: number,
  costCapMicroUsd: number,
): boolean {
  return (
    isAutonomousJudgeReplayLimitValid(maxDecisions, costCapMicroUsd) &&
    costCapMicroUsd >=
      autonomousLearningReplayReserveMicroUsd +
        autonomousJudgeReplayReserveMicroUsd
  );
}
