/**
 * PRO-794. Replaying the fit judge over the decisions a Client Placement Lead already made, one decided
 * profile at a time. The fit judge of a round (`fit-judge.ts`) reads one profile per call against the
 * brief the round pinned; a replay reads each decided profile against the Role's current brief, which
 * one step snapshots and pins before any call, and runs every profile exactly as the round's step runs
 * one: the answer, one repair turn for what code rejected and one fresh attempt for an answer that is
 * still invalid, at most two attempts of two calls. The request builder, the output resolver and the
 * repair rule are the round's own, so a replay measures the judge the engine would run.
 *
 * The order around a call is the round's too: the begin door writes the AI run and claims the
 * profile's batch before the call, the settle door stores what the call cost and returned, and a crash
 * between the two leaves a claimed batch the next claim settles as interrupted and charged, never
 * resent. What a replay keeps of an answer is the reading and basis of each must-have, the keys of the
 * anti-patterns found, the verdicts, the turns, the rank and the confidence. A quote, an inference, the
 * reason and the line on what is still to check are dropped here, before the settle door, and a step
 * carries counts and codes only.
 */

import { resolveAutonomousSourcingFitJudgeOutput } from "@provena/contracts";
import {
  autonomousSourcingFitJudgeMaximumAttempts,
  autonomousSourcingFitRepairRequest,
  type AiRunCost,
  type AutonomousFitJudgeReplayBeginOutcome,
  type AutonomousFitJudgeReplayFinalizeOutcome,
  type AutonomousFitJudgeReplayPinOutcome,
  type AutonomousFitJudgeReplaySettleKind,
  type AutonomousFitJudgeReplaySettleOutcome,
  type AutonomousSourcingFitBasis,
  type AutonomousSourcingFitConfidence,
  type AutonomousSourcingFitJudgeInvalidReason,
  type AutonomousSourcingFitRejection,
  type AutonomousSourcingReading,
  type AutonomousSourcingVerdict,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "../ai-run-cost.ts";
import type { AutonomousJudgeReplayWorkerPort } from "../autonomous-sourcing-judge-replay.ts";
import {
  snapshotAutonomousSourcingBrief,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
} from "./brief.ts";
import {
  buildAutonomousSourcingFitJudgeRequest,
  toAutonomousSourcingFitSettleRow,
  type AutonomousSourcingFitJudgeFailureCode,
  type AutonomousSourcingFitJudgeOutcome,
  type AutonomousSourcingFitJudgePort,
  type AutonomousSourcingFitJudgeRequest,
  type AutonomousSourcingFitJudgementSettleRow,
  type BeginAutonomousSourcingFitJudgementPortResult,
} from "./fit-judge.ts";

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

/** A decided profile still to judge, in the order its decision was made, newest first. */
export type AutonomousFitJudgeReplayPendingBatch = Readonly<{
  batchId: string;
  batchIndex: number;
  /** Attempts already made: 0 for a profile no call reached, 1 for one that was retried. */
  attemptCount: number;
  resultId: string;
}>;

export type ClaimAutonomousFitJudgeReplayPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      roleId: string;
      /** The brief the replay pinned, or null before the first step pinned one. */
      briefId: string | null;
      pending: readonly AutonomousFitJudgeReplayPendingBatch[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

export type PinAutonomousFitJudgeReplayBriefPortResult = Readonly<{
  outcome: AutonomousFitJudgeReplayPinOutcome;
}>;

export type BeginAutonomousFitJudgeReplayBatchCommand = Readonly<{
  replayId: string;
  claimToken: string;
  batchId: string;
  /** The AI run of the first turn this call repairs; null for the first turn. */
  repairOfAiRunId: string | null;
}>;

/** What the begin door admits: the columns of the round's own begin door, for one decided profile. */
export type AutonomousFitJudgeReplayBegun = Extract<
  BeginAutonomousSourcingFitJudgementPortResult,
  { outcome: "admitted" }
>;

export type BeginAutonomousFitJudgeReplayBatchPortResult =
  | AutonomousFitJudgeReplayBegun
  | Readonly<{
      outcome: Exclude<AutonomousFitJudgeReplayBeginOutcome, "admitted">;
    }>;

/** One answered profile as the settle door stores it: counts and keys, no text. */
export type AutonomousFitJudgeReplaySettleRow =
  | Readonly<{
      status: "judged";
      resultId: string;
      modelVerdict: AutonomousSourcingVerdict;
      verdict: AutonomousSourcingVerdict;
      mustHaves: readonly Readonly<{
        key: string;
        reading: AutonomousSourcingReading;
        basis: AutonomousSourcingFitBasis;
      }>[];
      antiPatternHitKeys: readonly string[];
      fitRank: number;
      confidence: AutonomousSourcingFitConfidence;
      turns: 1 | 2;
    }>
  | Readonly<{
      status: "invalid";
      resultId: string;
      invalidReason: AutonomousSourcingFitJudgeInvalidReason;
      turns: 1 | 2;
    }>;

type DoorFailureCode = Exclude<
  AutonomousSourcingFitJudgeFailureCode,
  "autonomous_sourcing_fit_judge_output_invalid"
>;

export type SettleAutonomousFitJudgeReplayBatchCommand = Readonly<{
  batchId: string;
  batchClaimToken: string;
  aiRunId: string;
  kind: AutonomousFitJudgeReplaySettleKind;
  /** Set for `answered` only. */
  row: AutonomousFitJudgeReplaySettleRow | null;
  /** Set for `repair_requested` only: codes and ids, never a quote. */
  repairRejections: readonly AutonomousSourcingFitRejection[] | null;
  /** Set for `provider_failed` and `judge_unavailable` only. */
  errorCode: DoorFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type SettleAutonomousFitJudgeReplayBatchPortResult =
  | Readonly<{
      outcome: Extract<
        AutonomousFitJudgeReplaySettleOutcome,
        "settled" | "replayed"
      >;
      judgedCount: number;
      invalidCount: number;
      notReachedCount: number;
      batchStatus: "pending" | "persisted";
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousFitJudgeReplaySettleOutcome,
        "settled" | "replayed"
      >;
    }>;

/** Why a fit replay stopped. */
export type AutonomousFitJudgeReplayStopReason =
  | "brief_not_ready"
  | "cost_cap_reached"
  | "judge_unavailable"
  | "prompt_unavailable"
  | "rounds_exhausted";

export type FinalizeAutonomousFitJudgeReplayPortResult =
  | Readonly<{
      outcome: Extract<
        AutonomousFitJudgeReplayFinalizeOutcome,
        "finalized" | "replayed"
      >;
      judgedCount: number;
      invalidCount: number;
      skippedCount: number;
      notReachedCount: number;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousFitJudgeReplayFinalizeOutcome,
        "finalized" | "replayed"
      >;
    }>;

/**
 * The worker's doors of a fit replay. The batch judge replay's release and dead letter doors serve it
 * unchanged: neither reads the kind.
 */
export interface AutonomousFitJudgeReplayWorkerPort extends Pick<
  AutonomousJudgeReplayWorkerPort,
  "deadLetterAutonomousJudgeReplay" | "releaseAutonomousJudgeReplay"
> {
  claimAutonomousFitJudgeReplay: (
    replayId: string,
  ) => Promise<ClaimAutonomousFitJudgeReplayPortResult>;
  pinAutonomousFitJudgeReplayBrief: (
    command: Readonly<{
      replayId: string;
      claimToken: string;
      briefId: string;
    }>,
  ) => Promise<PinAutonomousFitJudgeReplayBriefPortResult>;
  beginAutonomousFitJudgeReplayBatch: (
    command: BeginAutonomousFitJudgeReplayBatchCommand,
  ) => Promise<BeginAutonomousFitJudgeReplayBatchPortResult>;
  /** Not fenced by the replay claim: the provider was paid either way. */
  settleAutonomousFitJudgeReplayBatch: (
    command: SettleAutonomousFitJudgeReplayBatchCommand,
  ) => Promise<SettleAutonomousFitJudgeReplayBatchPortResult>;
  finalizeAutonomousFitJudgeReplay: (
    command: Readonly<{
      replayId: string;
      claimToken: string;
      stopReason: AutonomousFitJudgeReplayStopReason | null;
    }>,
  ) => Promise<FinalizeAutonomousFitJudgeReplayPortResult>;
}

const replayErrors = Object.freeze({
  briefPinRefused: "autonomous_fit_judge_replay_brief_pin_refused",
  briefSourcesChanged: "autonomous_fit_judge_replay_brief_sources_changed",
  briefStoreRefused: "autonomous_fit_judge_replay_brief_store_refused",
  briefNotPinned: "autonomous_fit_judge_replay_brief_not_pinned",
  finalizeRefused: "autonomous_fit_judge_replay_finalize_refused",
  settleRefused: "autonomous_fit_judge_replay_settle_refused",
});

// ---------------------------------------------------------------------------
// What a replay keeps of an answer
// ---------------------------------------------------------------------------

/**
 * The row the settle door stores for an answer the fit judge's code resolved: the reading and basis
 * of each must-have, the keys of the anti-patterns found, the verdicts, the turns, the rank and the
 * confidence. The quotes, the inference lines, the reason, the line on what is still to check and the
 * nice-to-have readings are dropped here.
 */
export function toAutonomousFitJudgeReplaySettleRow(
  row: AutonomousSourcingFitJudgementSettleRow,
): AutonomousFitJudgeReplaySettleRow {
  if (row.status === "invalid") {
    return Object.freeze({
      invalidReason: row.invalidReason,
      resultId: row.resultId,
      status: "invalid" as const,
      turns: row.turns,
    });
  }
  return Object.freeze({
    antiPatternHitKeys: Object.freeze(
      row.antiPatternHits.map((hit) => hit.key),
    ),
    confidence: row.confidence,
    fitRank: row.fitRank,
    modelVerdict: row.modelVerdict,
    mustHaves: Object.freeze(
      row.mustHaves.map((reading) =>
        Object.freeze({
          basis: reading.basis,
          key: reading.key,
          reading: reading.reading,
        }),
      ),
    ),
    resultId: row.resultId,
    status: "judged" as const,
    turns: row.turns,
    verdict: row.verdict,
  });
}

// ---------------------------------------------------------------------------
// Worker: pin the Role's brief
// ---------------------------------------------------------------------------

export type AutonomousFitJudgeReplayBriefStepResult =
  | Readonly<{ outcome: "ready" }>
  | Readonly<{ outcome: "stopped"; stopReason: "brief_not_ready" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Pins the Role's brief on the replay under its claim and releases the claim. A replay that already
 * holds a brief keeps it. A brief that cannot be built, because a part of it is missing or screened
 * out, stops the replay before any call. A change of the Role's sources between the read and the
 * save, or a refusal that is a defect, throws after the claim is released, so a retry builds the
 * brief again.
 */
export async function prepareAutonomousFitJudgeReplayBrief(
  dependencies: Readonly<{
    briefSource: Pick<
      AutonomousSourcingBriefSource,
      "loadAutonomousSourcingBriefInputs"
    >;
    briefStore: Pick<
      AutonomousSourcingBriefSnapshotStore,
      "saveAutonomousSourcingBriefSnapshot"
    >;
    doors: Pick<
      AutonomousFitJudgeReplayWorkerPort,
      | "claimAutonomousFitJudgeReplay"
      | "pinAutonomousFitJudgeReplayBrief"
      | "releaseAutonomousJudgeReplay"
    >;
  }>,
  command: Readonly<{ replayId: string }>,
): Promise<AutonomousFitJudgeReplayBriefStepResult> {
  const { doors } = dependencies;
  const claim = await doors.claimAutonomousFitJudgeReplay(command.replayId);
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ outcome: claim.outcome });
  }
  const release = () =>
    doors.releaseAutonomousJudgeReplay({
      claimToken: claim.claimToken,
      replayId: command.replayId,
    });
  try {
    if (claim.briefId !== null) {
      await release();
      return Object.freeze({ outcome: "ready" as const });
    }
    const snapshot = await snapshotAutonomousSourcingBrief(
      { source: dependencies.briefSource, store: dependencies.briefStore },
      claim.roleId,
    );
    if (snapshot.outcome === "saved" || snapshot.outcome === "existing") {
      const pinned = await doors.pinAutonomousFitJudgeReplayBrief({
        briefId: snapshot.briefId,
        claimToken: claim.claimToken,
        replayId: command.replayId,
      });
      await release();
      if (pinned.outcome === "pinned" || pinned.outcome === "replayed") {
        return Object.freeze({ outcome: "ready" as const });
      }
      if (pinned.outcome === "stale" || pinned.outcome === "not_found") {
        return Object.freeze({ outcome: pinned.outcome });
      }
      throw new Error(replayErrors.briefPinRefused);
    }
    await release();
    if (
      snapshot.outcome === "not_ready" ||
      snapshot.outcome === "role_not_found"
    ) {
      return Object.freeze({
        outcome: "stopped" as const,
        stopReason: "brief_not_ready" as const,
      });
    }
    throw new Error(
      snapshot.outcome === "sources_changed"
        ? replayErrors.briefSourcesChanged
        : replayErrors.briefStoreRefused,
    );
  } catch (error) {
    // A claim is released on every path; a second release of one already released is harmless.
    await release().catch(() => undefined);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Worker: judge the decided profiles
// ---------------------------------------------------------------------------

export type AutonomousFitJudgeReplayStepDependencies = Readonly<{
  doors: Pick<
    AutonomousFitJudgeReplayWorkerPort,
    | "beginAutonomousFitJudgeReplayBatch"
    | "claimAutonomousFitJudgeReplay"
    | "releaseAutonomousJudgeReplay"
    | "settleAutonomousFitJudgeReplayBatch"
  >;
  judge: AutonomousSourcingFitJudgePort;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 450 seconds. */
  budgetMilliseconds?: number;
  /** How many profiles run at once. Defaults to six. */
  waveSize?: number;
}>;

export type AutonomousFitJudgeReplayStepResult = Readonly<{
  /**
   * `replay_done`: every pending profile was handled, or a stop reason ended the replay.
   * `replay_yielded`: the step ran out of time with profiles left. `replay_backoff`: the provider
   * rate-limited the judge, so the next step waits until `retryAt`.
   */
  outcome:
    | "replay_done"
    | "replay_yielded"
    | "replay_backoff"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousFitJudgeReplayStopReason | null;
  /** Profiles answered with a verdict this step. */
  judged: number;
  /** Profiles that ended invalid this step. */
  invalid: number;
  /** Profiles skipped this step: redacted, consent withdrawn or suppressed since the request. */
  skipped: number;
  /** Profiles left not reached after the second attempt or a closed attempt. */
  notReached: number;
  /** Model calls this step made. */
  calls: number;
  /** Of those, the second turns that repaired an answer. */
  repairTurns: number;
  /** Profiles this step left for a later step. */
  pending: number;
  /** When a busy lease ends, or when a rate-limited judge may be asked again. */
  retryAt: string | null;
}>;

/**
 * A profile starts only when its two calls (150 seconds each, and the margin to settle them) still
 * fit in the step's budget, so a step stays inside the route's limit and the lease.
 */
const profileMarginMilliseconds = 330_000;
const defaultBudgetMilliseconds = 450_000;
const defaultWaveSize = 6;
const rateLimitBackoffMilliseconds = 30_000;
/** The most rejections a repair request carries; the table holds no more. */
const maximumRejections = 200;

function stepResult(
  outcome: AutonomousFitJudgeReplayStepResult["outcome"],
  fields: Partial<Omit<AutonomousFitJudgeReplayStepResult, "outcome">> = {},
): AutonomousFitJudgeReplayStepResult {
  return Object.freeze({
    calls: 0,
    invalid: 0,
    judged: 0,
    notReached: 0,
    pending: 0,
    repairTurns: 0,
    retryAt: null,
    skipped: 0,
    stopReason: null,
    ...fields,
    outcome,
  });
}

/** The first that applies wins when two profiles of one wave stop for different reasons. */
const stopPrecedence: readonly AutonomousFitJudgeReplayStopReason[] = [
  "cost_cap_reached",
  "prompt_unavailable",
  "judge_unavailable",
];

/** The provider refusals of the judge itself: no later call of this replay can succeed. */
const judgeUnavailableCodes: ReadonlySet<AutonomousSourcingFitJudgeFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

type Measured = Readonly<{
  cost: AiRunCost;
  inputTokenCount: number;
  outputTokenCount: number;
}>;

type ProfileRun = Readonly<{
  judged: number;
  invalid: number;
  skipped: number;
  notReached: number;
  calls: number;
  repairTurns: number;
  stopReason: AutonomousFitJudgeReplayStopReason | null;
  /** The attempt number that was rate-limited, when one was. */
  rateLimitedAttempt: number | null;
  /** True once the profile needs nothing more from this replay. */
  finished: boolean;
  stale: boolean;
}>;

type CallEnd = Readonly<{
  attemptNumber: number;
  rateLimited: boolean;
  settled: Extract<
    SettleAutonomousFitJudgeReplayBatchPortResult,
    { outcome: "settled" | "replayed" }
  >;
  unavailable: boolean;
}>;

/**
 * Runs one decided profile's attempts, a call at a time: begin, judge, settle. An attempt is the
 * answer and, when code rejected part of it, one repair turn, both in this step. A second attempt
 * in the same step starts only when the budget still allows two calls. A refusal from the settle
 * door throws: the call was paid and its answer cannot be kept, so the batch stays claimed and the
 * next claim settles it as interrupted instead of sending it again.
 */
async function runProfile(
  dependencies: AutonomousFitJudgeReplayStepDependencies,
  claim: Readonly<{ claimToken: string }>,
  replayId: string,
  pending: AutonomousFitJudgeReplayPendingBatch,
  hasBudgetForAnAttempt: () => boolean,
): Promise<ProfileRun> {
  const clock = dependencies.clock ?? systemAiRunClock;
  const now = dependencies.now ?? (() => new Date());
  const { doors } = dependencies;
  let judged = 0;
  let invalid = 0;
  let skipped = 0;
  let notReached = 0;
  let calls = 0;
  let repairTurns = 0;
  const run = (fields: Partial<ProfileRun>): ProfileRun =>
    Object.freeze({
      calls,
      finished: false,
      invalid,
      judged,
      notReached,
      rateLimitedAttempt: null,
      repairTurns,
      skipped,
      stale: false,
      stopReason: null,
      ...fields,
    });

  const callJudge = async (
    request: AutonomousSourcingFitJudgeRequest,
  ): Promise<AutonomousSourcingFitJudgeOutcome> => {
    try {
      return await dependencies.judge.judge(request);
    } catch {
      return {
        errorCode: "provider_unknown_failure",
        outcome: "failed",
        retryable: false,
      };
    }
  };
  const measure = (
    begun: AutonomousFitJudgeReplayBegun,
    outcome: AutonomousSourcingFitJudgeOutcome,
  ): Measured => ({
    cost: priceOpenAiRun(begun.model, outcome.usage ?? null, clock),
    inputTokenCount: outcome.inputTokenCount ?? 0,
    outputTokenCount: outcome.outputTokenCount ?? 0,
  });
  /** Settles one call and adds what the door says it wrote. A refusal throws, after the call is paid. */
  const settle = async (
    begun: AutonomousFitJudgeReplayBegun,
    measured: Measured,
    fields: Pick<
      SettleAutonomousFitJudgeReplayBatchCommand,
      "errorCode" | "kind" | "repairRejections" | "row"
    >,
  ): Promise<CallEnd | "stale"> => {
    const settled = await doors.settleAutonomousFitJudgeReplayBatch({
      ...fields,
      aiRunId: begun.aiRunId,
      batchClaimToken: begun.batchClaimToken,
      batchId: pending.batchId,
      cost: measured.cost,
      inputTokenCount: measured.inputTokenCount,
      outputTokenCount: measured.outputTokenCount,
    });
    if (settled.outcome === "stale") return "stale";
    if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
      throw new Error(replayErrors.settleRefused);
    }
    judged += settled.judgedCount;
    invalid += settled.invalidCount;
    notReached += settled.notReachedCount;
    return {
      attemptNumber: begun.attemptNumber,
      rateLimited: fields.errorCode === "provider_rate_limited",
      settled,
      unavailable: fields.kind === "judge_unavailable",
    };
  };
  const answeredRow = (
    row: AutonomousSourcingFitJudgementSettleRow,
  ): Pick<
    SettleAutonomousFitJudgeReplayBatchCommand,
    "errorCode" | "kind" | "repairRejections" | "row"
  > => ({
    errorCode: null,
    kind: "answered",
    repairRejections: null,
    row: toAutonomousFitJudgeReplaySettleRow(row),
  });
  const settleFailure = (
    begun: AutonomousFitJudgeReplayBegun,
    measured: Measured,
    code: AutonomousSourcingFitJudgeFailureCode,
    turns: 1 | 2,
    resultId: string,
  ): Promise<CallEnd | "stale"> => {
    if (code === "autonomous_sourcing_fit_judge_output_invalid") {
      return settle(
        begun,
        measured,
        answeredRow({
          invalidReason: "output_invalid",
          resultId,
          status: "invalid",
          turns,
        }),
      );
    }
    return settle(begun, measured, {
      errorCode: code,
      kind: judgeUnavailableCodes.has(code)
        ? "judge_unavailable"
        : "provider_failed",
      repairRejections: null,
      row: null,
    });
  };

  let attemptsMade = pending.attemptCount;

  /**
   * What an ended call means for the profile: null when it needs another attempt, or its final run
   * state when the profile is done, the judge is unavailable or it was rate-limited.
   */
  const finishAttempt = (ended: CallEnd): ProfileRun | null => {
    if (ended.unavailable) return run({ stopReason: "judge_unavailable" });
    if (ended.settled.batchStatus === "persisted") {
      return run({ finished: true });
    }
    if (ended.rateLimited) {
      return run({ rateLimitedAttempt: ended.attemptNumber });
    }
    return null;
  };

  /** The begin outcomes that end the replay's judging, or the profile's, without a call. */
  const beginEnds = (
    begun: BeginAutonomousFitJudgeReplayBatchPortResult,
  ): ProfileRun | null => {
    if (begun.outcome === "already_settled") return run({ finished: true });
    if (begun.outcome === "skipped") {
      skipped += 1;
      return run({ finished: true });
    }
    if (begun.outcome === "cost_cap_reached") {
      return run({ stopReason: "cost_cap_reached" });
    }
    if (begun.outcome === "prompt_unavailable") {
      return run({ stopReason: "prompt_unavailable" });
    }
    if (begun.outcome === "brief_not_pinned") {
      throw new Error(replayErrors.briefNotPinned);
    }
    return null;
  };

  /**
   * One attempt: the answer and, when code rejected part of it, one repair turn. It returns the
   * profile's final state when the profile must stop here, "retry" when the repair cannot be asked
   * for and the next attempt should start from scratch, or how the last call ended.
   */
  const attempt = async (): Promise<ProfileRun | CallEnd | "retry"> => {
    const begun = await doors.beginAutonomousFitJudgeReplayBatch({
      batchId: pending.batchId,
      claimToken: claim.claimToken,
      repairOfAiRunId: null,
      replayId,
    });
    const ended = beginEnds(begun);
    if (ended !== null) return ended;
    if (begun.outcome !== "admitted") return run({ stale: true });
    attemptsMade = begun.attemptNumber;

    const built = buildAutonomousSourcingFitJudgeRequest(begun, now());
    const readingOf = (output: unknown) =>
      resolveAutonomousSourcingFitJudgeOutput(output, {
        brief: built.context.brief,
        profileTexts: built.context.profileTexts,
        seniorityFit: built.context.seniority.fit,
      });
    const first = await callJudge(built.request);
    calls += 1;
    const firstMeasured = measure(begun, first);
    if (first.outcome === "failed") {
      const failed = await settleFailure(
        begun,
        firstMeasured,
        first.errorCode,
        1,
        built.context.resultId,
      );
      return failed === "stale" ? run({ stale: true }) : failed;
    }

    const resolution = readingOf(first.output);
    const repair = autonomousSourcingFitRepairRequest(resolution);
    if (repair === null) {
      const answered = await settle(
        begun,
        firstMeasured,
        answeredRow(
          toAutonomousSourcingFitSettleRow(resolution, built.context, {
            turns: 1,
          }),
        ),
      );
      return answered === "stale" ? run({ stale: true }) : answered;
    }

    // Code could use part of the answer: keep only what it rejected, then ask once more.
    const rejections = repair.rejections.slice(0, maximumRejections);
    const requested = await settle(begun, firstMeasured, {
      errorCode: null,
      kind: "repair_requested",
      repairRejections: rejections,
      row: null,
    });
    if (requested === "stale") return run({ stale: true });
    const second = await doors.beginAutonomousFitJudgeReplayBatch({
      batchId: pending.batchId,
      claimToken: claim.claimToken,
      repairOfAiRunId: begun.aiRunId,
      replayId,
    });
    if (second.outcome === "repair_unavailable") return "retry";
    const secondEnded = beginEnds(second);
    if (secondEnded !== null) return secondEnded;
    if (second.outcome !== "admitted") return run({ stale: true });

    const repaired = await callJudge(
      Object.freeze({
        ...built.request,
        repair: Object.freeze({ previousOutput: first.output, rejections }),
      }),
    );
    calls += 1;
    repairTurns += 1;
    const secondMeasured = measure(second, repaired);
    if (repaired.outcome === "failed") {
      const failed = await settleFailure(
        second,
        secondMeasured,
        repaired.errorCode,
        2,
        built.context.resultId,
      );
      return failed === "stale" ? run({ stale: true }) : failed;
    }
    // The second answer is final: the code's reading of it stands, rejections and all.
    const answered = await settle(
      second,
      secondMeasured,
      answeredRow(
        toAutonomousSourcingFitSettleRow(
          readingOf(repaired.output),
          built.context,
          { turns: 2 },
        ),
      ),
    );
    return answered === "stale" ? run({ stale: true }) : answered;
  };

  let attempts = 0;
  while (attemptsMade < autonomousSourcingFitJudgeMaximumAttempts) {
    if (attempts > 0 && !hasBudgetForAnAttempt()) return run({});
    attempts += 1;
    const result = await attempt();
    if (result === "retry") continue;
    if (!("settled" in result)) return result;
    const finished = finishAttempt(result);
    if (finished !== null) return finished;
  }
  return run({ finished: true });
}

/**
 * Judges the decided profiles of a replay under its claim and releases the claim, so the next step
 * claims cleanly. Each profile gets at most two attempts of at most two calls, six profiles at a
 * time. A cap the replay would pass, a prompt row retired since the request, or a judge that is not
 * configured or not allowed ends the replay's judging and leaves the rest pending; a rate limit ends
 * the step with a time to come back. It never finalizes the replay, and it never pins the brief: a
 * step that finds no brief throws, because the brief step ran first. The claim token stays inside
 * this step.
 */
export async function runAutonomousFitJudgeReplayStep(
  dependencies: AutonomousFitJudgeReplayStepDependencies,
  command: Readonly<{ replayId: string }>,
): Promise<AutonomousFitJudgeReplayStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const waveSize = Math.max(1, dependencies.waveSize ?? defaultWaveSize);
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { replayId } = command;
  const hasBudgetForAProfile = () =>
    now().getTime() - startedAt + profileMarginMilliseconds <= budget;

  const claim = await doors.claimAutonomousFitJudgeReplay(replayId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const release = () =>
    doors.releaseAutonomousJudgeReplay({
      claimToken: claim.claimToken,
      replayId,
    });
  const leave = async (
    outcome: AutonomousFitJudgeReplayStepResult["outcome"],
    fields: Partial<Omit<AutonomousFitJudgeReplayStepResult, "outcome">> = {},
  ) => {
    const released = await release();
    return released.outcome === "released"
      ? stepResult(outcome, fields)
      : stepResult("stale");
  };

  if (claim.briefId === null) {
    await release();
    throw new Error(replayErrors.briefNotPinned);
  }

  const queue = [...claim.pending];
  let judged = 0;
  let invalid = 0;
  let skipped = 0;
  let notReached = 0;
  let calls = 0;
  let repairTurns = 0;
  let unfinished = 0;
  let stopReason: AutonomousFitJudgeReplayStopReason | null = null;
  let backoffAttempt: number | null = null;

  try {
    while (queue.length > 0 && stopReason === null && backoffAttempt === null) {
      if (!hasBudgetForAProfile()) break;
      const wave = queue.splice(0, waveSize);
      const settled = await Promise.allSettled(
        wave.map((batch) =>
          runProfile(
            dependencies,
            claim,
            replayId,
            batch,
            hasBudgetForAProfile,
          ),
        ),
      );
      // Every profile of the wave settles before a failure is raised, so none is left running
      // without its result being read.
      const rejected = settled.find(
        (entry): entry is PromiseRejectedResult => entry.status === "rejected",
      );
      if (rejected !== undefined) throw rejected.reason;

      for (const entry of settled) {
        if (entry.status !== "fulfilled") continue;
        const result = entry.value;
        if (result.stale) {
          await release().catch(() => undefined);
          return stepResult("stale");
        }
        judged += result.judged;
        invalid += result.invalid;
        skipped += result.skipped;
        notReached += result.notReached;
        calls += result.calls;
        repairTurns += result.repairTurns;
        if (!result.finished) unfinished += 1;
        if (
          result.stopReason !== null &&
          (stopReason === null ||
            stopPrecedence.indexOf(result.stopReason) <
              stopPrecedence.indexOf(stopReason))
        ) {
          stopReason = result.stopReason;
        }
        if (result.rateLimitedAttempt !== null) {
          backoffAttempt = Math.max(
            backoffAttempt ?? 0,
            result.rateLimitedAttempt,
          );
        }
      }
    }
  } catch (error) {
    // The claim is released on a throw too, so a retry claims at once; what a profile left claimed is
    // settled as interrupted and charged by that claim, never sent again.
    await release().catch(() => undefined);
    throw error;
  }

  const remaining = queue.length + unfinished;
  const totals = {
    calls,
    invalid,
    judged,
    notReached,
    pending: remaining,
    repairTurns,
    skipped,
  };
  if (backoffAttempt !== null) {
    return leave("replay_backoff", {
      ...totals,
      retryAt: new Date(
        now().getTime() + rateLimitBackoffMilliseconds * backoffAttempt,
      ).toISOString(),
      stopReason,
    });
  }
  return leave(
    remaining > 0 && stopReason === null ? "replay_yielded" : "replay_done",
    { ...totals, stopReason },
  );
}

// ---------------------------------------------------------------------------
// Worker: finish the replay
// ---------------------------------------------------------------------------

export type AutonomousFitJudgeReplayFinalizeResult = Readonly<{
  outcome: "finalized" | "replayed" | "busy" | "stale" | "not_found";
  judged: number;
  invalid: number;
  skipped: number;
  notReached: number;
  retryAt: string | null;
}>;

/**
 * Claims the replay once more and ends it: whatever still waits becomes not reached, the stop reason
 * is recorded, and the job run succeeds. The claim token stays inside this step.
 */
export async function finalizeAutonomousFitJudgeReplay(
  doors: Pick<
    AutonomousFitJudgeReplayWorkerPort,
    "claimAutonomousFitJudgeReplay" | "finalizeAutonomousFitJudgeReplay"
  >,
  command: Readonly<{
    replayId: string;
    stopReason: AutonomousFitJudgeReplayStopReason | null;
  }>,
): Promise<AutonomousFitJudgeReplayFinalizeResult> {
  const result = (
    outcome: AutonomousFitJudgeReplayFinalizeResult["outcome"],
    fields: Partial<
      Omit<AutonomousFitJudgeReplayFinalizeResult, "outcome">
    > = {},
  ): AutonomousFitJudgeReplayFinalizeResult =>
    Object.freeze({
      invalid: 0,
      judged: 0,
      notReached: 0,
      retryAt: null,
      skipped: 0,
      ...fields,
      outcome,
    });
  const claim = await doors.claimAutonomousFitJudgeReplay(command.replayId);
  if (claim.outcome === "busy") {
    return result("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return result(claim.outcome);
  const finalized = await doors.finalizeAutonomousFitJudgeReplay({
    claimToken: claim.claimToken,
    replayId: command.replayId,
    stopReason: command.stopReason,
  });
  if (finalized.outcome === "finalized" || finalized.outcome === "replayed") {
    return result(finalized.outcome, {
      invalid: finalized.invalidCount,
      judged: finalized.judgedCount,
      notReached: finalized.notReachedCount,
      skipped: finalized.skippedCount,
    });
  }
  throw new Error(replayErrors.finalizeRefused);
}
