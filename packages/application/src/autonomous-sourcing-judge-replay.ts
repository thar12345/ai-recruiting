/**
 * PRO-662. Replaying one stored judge prompt against the decisions Members already
 * made. A replay is a row of intent an operator's request wrote, with the results
 * it selected and the inputs each was originally judged with; this worker asks the
 * prompt to judge them again and keeps counts and codes, never a reason or a quote.
 *
 * The model call is the one paid side effect, so the order around it is fixed and is
 * the judge stage's: persist the intent (the claim plans the batches, the begin door
 * writes the AI run and claims the batch), call, then persist what it cost and
 * returned (the settle door). A crash between the two leaves the batch claimed, and
 * the next claim settles it as interrupted and charged instead of sending it again.
 * No batch is admitted when it could take the replay past its cost cap.
 *
 * The request is built, and the answer read, by the same code a cycle's judge uses:
 * `buildAutonomousJudgeRequest` and `resolveAutonomousJudgeAnswer`. The settle door
 * is handed only what a replay keeps: the readings and anti-pattern keys the code
 * accepted, the model's verdict and the final one. The evidence a reading quotes and
 * the reason a judgement gives are dropped here, before the port, so they never reach
 * the database, a step output or a log. A replay writes no judgement, batch, result
 * status, decision, candidacy or learning: it is read only against the engine.
 *
 * PRO-663. A learning replay adds one paid step before the judge batches: the learning
 * agent is asked to rebuild the Role's learnings from the decisions made before the test
 * cycle began, by the same request builder and answer resolver the engine's learning run
 * uses. The step is `runAutonomousJudgeReplayLearningStep`, with the same order around the
 * paid call: the begin door writes the AI run first, the record or complete door settles
 * what the call cost and returned, and a crash between the two is charged and never
 * repeated. The answer reaches the database only as line text and decision numbers inside
 * the complete door's arguments; nothing of it is a step output, a log or a count.
 */

import {
  autonomousSourcingJudgeReplayRequestedEnvelopeSchema,
  type AutonomousSourcingJudgementInvalidReason,
} from "@provena/contracts";
import type {
  AiRunCost,
  AutonomousJudgeReplayStopReason,
  AutonomousLearningReplayStopReason,
  AutonomousSourcingVerdict,
  RoleBrainSeniorityBand,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import {
  buildAutonomousJudgeRequest,
  isAutonomousJudgeUnavailableCode,
  resolveAutonomousJudgeAnswer,
  type AutonomousJudgeMapping,
  type AutonomousSourcingJudgeExample,
  type AutonomousSourcingJudgementBrain,
  type AutonomousSourcingJudgementFailureCode,
  type AutonomousSourcingJudgementRow,
  type AutonomousSourcingProfileJudgeOutcome,
  type AutonomousSourcingProfileJudgePort,
} from "./autonomous-sourcing-judgement.ts";
import {
  buildAutonomousSourcingLearningRequest,
  resolveAutonomousSourcingLearningAnswer,
  type AutonomousSourcingLearningAgentFailureCode,
  type AutonomousSourcingLearningAgentOutcome,
  type AutonomousSourcingLearningAgentPort,
  type AutonomousSourcingLearningAnswer,
  type AutonomousSourcingLearningAnswerCounts,
  type AutonomousSourcingLearningContext,
  type AutonomousSourcingLearningMapping,
  type AutonomousSourcingLearningPrompt,
  type AutonomousSourcingLearningProviderFailureCode,
} from "./autonomous-sourcing-learning-run.ts";

// ---------------------------------------------------------------------------
// Worker doors
// ---------------------------------------------------------------------------

export type AutonomousJudgeReplayPendingBatch = Readonly<{
  batchId: string;
  batchIndex: number;
  /** Model calls already made for this batch, at most one for a batch still pending. */
  attemptCount: number;
}>;

export type ClaimAutonomousJudgeReplayPortResult =
  | Readonly<{
      outcome: "claimed";
      claimToken: string;
      leaseExpiresAt: string;
      /** The pending batches, in plan order. */
      pending: readonly AutonomousJudgeReplayPendingBatch[];
    }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

export type BeginAutonomousJudgeReplayBatchCommand = Readonly<{
  replayId: string;
  claimToken: string;
  batchId: string;
}>;

/** Outcomes that end the replay's judging with a stop reason. */
export type AutonomousJudgeReplayStopOutcome =
  "cost_cap_reached" | "prompt_unavailable";

export type BeginAutonomousJudgeReplayBatchPortResult =
  | Readonly<{
      outcome: "admitted";
      batchClaimToken: string;
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      model: string;
      promptTemplate: string;
      jsonSchema: unknown;
      reasoningEffort: string | null;
      projectionVersion: number;
      /** The Role Brain version the original judgement was given. */
      roleBrain: AutonomousSourcingJudgementBrain;
      /** The learnings version the original judgement was given; null when it had none. */
      learningsVersionId: string | null;
      learnings: readonly string[];
      examples: readonly AutonomousSourcingJudgeExample[];
      /**
       * The seniority band of that same Role Brain version, or null when it has none. The replay
       * caps a verdict by it as the engine's judge does, so a replay scores what the engine would
       * decide now.
       */
      seniorityBand: RoleBrainSeniorityBand | null;
      rows: readonly AutonomousSourcingJudgementRow[];
    }>
  | Readonly<{
      outcome:
        | "invalid_request"
        | "stale"
        | "not_found"
        | "already_settled"
        | "busy"
        /** A learning replay's learnings are not written yet, which the worker's order prevents. */
        | "learning_not_ready"
        | AutonomousJudgeReplayStopOutcome;
    }>;

export type AutonomousJudgeReplaySettleOutcome =
  "answered" | "provider_failed" | "judge_unavailable";

type DoorFailureCode = Exclude<
  AutonomousSourcingJudgementFailureCode,
  "autonomous_sourcing_judgement_output_invalid"
>;

/**
 * One answered profile as the settle door stores it. A replay keeps no evidence and no
 * reason: a reading is its stable key and what the code accepted, and an anti-pattern
 * is its stable key.
 */
export type AutonomousJudgeReplaySettleRow =
  | Readonly<{
      status: "judged";
      resultId: string;
      modelVerdict: AutonomousSourcingVerdict;
      verdict: AutonomousSourcingVerdict;
      readings: readonly Readonly<{
        stableKey: string;
        reading: "met" | "not_met" | "cant_tell";
      }>[];
      antiPatternKeys: readonly string[];
    }>
  | Readonly<{
      status: "invalid";
      resultId: string;
      invalidReason: AutonomousSourcingJudgementInvalidReason;
    }>;

export type SettleAutonomousJudgeReplayBatchCommand = Readonly<{
  batchId: string;
  batchClaimToken: string;
  aiRunId: string;
  outcome: AutonomousJudgeReplaySettleOutcome;
  /** Set for `answered` only. */
  rows: readonly AutonomousJudgeReplaySettleRow[] | null;
  /** Set for `provider_failed` and `judge_unavailable` only. */
  errorCode: DoorFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type AutonomousJudgeReplayBatchStatusAfterSettle =
  "pending" | "persisted";

export type SettleAutonomousJudgeReplayBatchPortResult =
  | Readonly<{
      outcome: "settled" | "replayed";
      judgedCount: number;
      invalidCount: number;
      notReachedCount: number;
      batchStatus: AutonomousJudgeReplayBatchStatusAfterSettle;
    }>
  | Readonly<{ outcome: "stale" | "invalid_request" | "not_found" }>;

export type ReleaseAutonomousJudgeReplayPortResult = Readonly<{
  outcome: "released" | "stale" | "invalid_state";
}>;

export type FinalizeAutonomousJudgeReplayPortResult =
  | Readonly<{
      outcome: "finalized" | "replayed";
      judgedCount: number;
      invalidCount: number;
      skippedCount: number;
      notReachedCount: number;
    }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export type DeadLetterAutonomousJudgeReplayPortResult =
  | Readonly<{ outcome: "dead_lettered" | "replayed" | "not_found" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>;

/** Why a learning step stopped: its own six reasons, and the cap shared with the judge stage. */
export type AutonomousJudgeReplayLearningStopReason =
  AutonomousLearningReplayStopReason | "cost_cap_reached";

export type BeginAutonomousJudgeReplayLearningPortResult =
  | Readonly<{
      outcome: "admitted";
      aiRunId: string;
      attemptNumber: number;
      promptVersionId: string;
      prompt: AutonomousSourcingLearningPrompt;
      context: AutonomousSourcingLearningContext;
    }>
  | Readonly<{
      outcome: "stopped";
      stopReason: AutonomousJudgeReplayLearningStopReason;
    }>
  | Readonly<{
      outcome:
        | "not_applicable"
        | "already_completed"
        | "stale"
        | "not_found"
        | "invalid_request";
    }>;

export type RecordAutonomousJudgeReplayLearningAttemptCommand = Readonly<{
  replayId: string;
  aiRunId: string;
  outcome: "output_invalid" | "provider_failed" | "agent_unavailable";
  /** Set for `provider_failed` and `agent_unavailable` only. */
  errorCode: AutonomousSourcingLearningProviderFailureCode | null;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type RecordAutonomousJudgeReplayLearningAttemptPortResult =
  | Readonly<{ outcome: "retry" }>
  | Readonly<{
      outcome: "stopped";
      stopReason: AutonomousJudgeReplayLearningStopReason;
    }>
  | Readonly<{ outcome: "replayed" | "not_found" | "invalid_request" }>;

/** What the application counted of one answer: PRO-647's eight counts and the human lines it kept out. */
export type AutonomousJudgeReplayLearningCounts =
  AutonomousSourcingLearningAnswerCounts &
    Readonly<{ humanLinesScreenedOut: number }>;

export type CompleteAutonomousJudgeReplayLearningCommand = Readonly<{
  replayId: string;
  claimToken: string;
  aiRunId: string;
  answer: AutonomousSourcingLearningAnswer;
  counts: AutonomousJudgeReplayLearningCounts;
  inputTokenCount: number;
  outputTokenCount: number;
  cost: AiRunCost;
}>;

export type CompleteAutonomousJudgeReplayLearningPortResult =
  | Readonly<{
      outcome: "completed";
      humanLinesKept: number;
      agentLinesWritten: number;
      examplesWritten: number;
    }>
  /** The database would not keep the answer, and stopped the learning step. */
  | Readonly<{ outcome: "completion_refused" }>
  | Readonly<{
      outcome: "replayed" | "stale" | "not_found" | "invalid_request";
    }>;

export interface AutonomousJudgeReplayWorkerPort {
  claimAutonomousJudgeReplay: (
    replayId: string,
  ) => Promise<ClaimAutonomousJudgeReplayPortResult>;
  beginAutonomousJudgeReplayLearning: (
    command: Readonly<{ replayId: string; claimToken: string }>,
  ) => Promise<BeginAutonomousJudgeReplayLearningPortResult>;
  /** Not fenced by the replay claim: the provider was paid either way. */
  recordAutonomousJudgeReplayLearningAttempt: (
    command: RecordAutonomousJudgeReplayLearningAttemptCommand,
  ) => Promise<RecordAutonomousJudgeReplayLearningAttemptPortResult>;
  /** The cost is settled whatever the claim; the learnings need the claim. */
  completeAutonomousJudgeReplayLearning: (
    command: CompleteAutonomousJudgeReplayLearningCommand,
  ) => Promise<CompleteAutonomousJudgeReplayLearningPortResult>;
  beginAutonomousJudgeReplayBatch: (
    command: BeginAutonomousJudgeReplayBatchCommand,
  ) => Promise<BeginAutonomousJudgeReplayBatchPortResult>;
  /** Not fenced by the replay claim: the provider was paid either way. */
  settleAutonomousJudgeReplayBatch: (
    command: SettleAutonomousJudgeReplayBatchCommand,
  ) => Promise<SettleAutonomousJudgeReplayBatchPortResult>;
  releaseAutonomousJudgeReplay: (
    command: Readonly<{ replayId: string; claimToken: string }>,
  ) => Promise<ReleaseAutonomousJudgeReplayPortResult>;
  finalizeAutonomousJudgeReplay: (
    command: Readonly<{
      replayId: string;
      claimToken: string;
      stopReason: AutonomousJudgeReplayStopReason | null;
    }>,
  ) => Promise<FinalizeAutonomousJudgeReplayPortResult>;
  deadLetterAutonomousJudgeReplay: (
    replayId: string,
  ) => Promise<DeadLetterAutonomousJudgeReplayPortResult>;
}

// ---------------------------------------------------------------------------
// What a replay keeps of an answer
// ---------------------------------------------------------------------------

/**
 * The rows the settle door stores for an answer the judge code accepted or refused:
 * the reading each must-have got and the anti-patterns found, the model's verdict and
 * the final one. The evidence, the model's own reading and the one-sentence reason are
 * dropped here.
 */
export function toAutonomousJudgeReplayRows(
  output: unknown,
  mapping: AutonomousJudgeMapping,
): readonly AutonomousJudgeReplaySettleRow[] {
  return Object.freeze(
    resolveAutonomousJudgeAnswer(output, mapping).map(
      (row): AutonomousJudgeReplaySettleRow =>
        row.status === "judged"
          ? Object.freeze({
              antiPatternKeys: Object.freeze(
                row.antiPatternHits.map((hit) => hit.stableKey),
              ),
              modelVerdict: row.modelVerdict,
              readings: Object.freeze(
                row.mustHaveReadings.map((reading) =>
                  Object.freeze({
                    reading: reading.reading,
                    stableKey: reading.stableKey,
                  }),
                ),
              ),
              resultId: row.resultId,
              status: "judged" as const,
              verdict: row.verdict,
            })
          : Object.freeze({
              invalidReason: row.invalidReason,
              resultId: row.resultId,
              status: "invalid" as const,
            }),
    ),
  );
}

// ---------------------------------------------------------------------------
// Worker: judge the batches
// ---------------------------------------------------------------------------

export type AutonomousJudgeReplayStepDependencies = Readonly<{
  doors: AutonomousJudgeReplayWorkerPort;
  judge: AutonomousSourcingProfileJudgePort;
  clock?: AiRunClock;
  now?: () => Date;
  /** How long one step may spend before it yields. Defaults to 200 seconds. */
  budgetMilliseconds?: number;
  /** How many batches run at once. Defaults to four. */
  waveSize?: number;
}>;

export type AutonomousJudgeReplayStepResult = Readonly<{
  /**
   * `replay_done`: every pending batch was handled, or a stop reason ended the
   * replay. `replay_yielded`: the step ran out of time with batches left, so a later
   * step continues. `replay_backoff`: the provider rate-limited the judge, so the next
   * step waits until `retryAt`.
   */
  outcome:
    | "replay_done"
    | "replay_yielded"
    | "replay_backoff"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousJudgeReplayStopReason | null;
  /** Results judged strong, maybe or no this step. */
  judged: number;
  /** Results whose answer was invalid after the last attempt, or is waiting for it. */
  invalid: number;
  /** Results left unreached after a failed last attempt. */
  notReached: number;
  /** Model calls this step made. */
  calls: number;
  /** Batches this step left for a later step. */
  pending: number;
  /** When a busy lease ends, or when a rate-limited judge may be asked again. */
  retryAt: string | null;
}>;

const maximumAttempts = 2;
/**
 * A wave starts only when a full model call (150 seconds) and its settlement still
 * fit in the step's budget.
 */
const waveMarginMilliseconds = 165_000;
const defaultBudgetMilliseconds = 200_000;
const defaultWaveSize = 4;
const rateLimitBackoffMilliseconds = 30_000;

function stepResult(
  outcome: AutonomousJudgeReplayStepResult["outcome"],
  fields: Partial<Omit<AutonomousJudgeReplayStepResult, "outcome">> = {},
): AutonomousJudgeReplayStepResult {
  return Object.freeze({
    calls: 0,
    invalid: 0,
    judged: 0,
    notReached: 0,
    pending: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

const stopOutcomeReasons: Readonly<
  Record<AutonomousJudgeReplayStopOutcome, AutonomousJudgeReplayStopReason>
> = Object.freeze({
  cost_cap_reached: "cost_cap_reached",
  prompt_unavailable: "prompt_unavailable",
});

function isStopOutcome(
  outcome: string,
): outcome is AutonomousJudgeReplayStopOutcome {
  return Object.hasOwn(stopOutcomeReasons, outcome);
}

/** The first that applies wins when two batches of one wave stop for different reasons. */
const stopPrecedence: readonly AutonomousJudgeReplayStopReason[] = [
  "prompt_unavailable",
  "cost_cap_reached",
  "judge_unavailable",
];

type Begun = Extract<
  BeginAutonomousJudgeReplayBatchPortResult,
  { outcome: "admitted" }
>;

type ResolvedAttempt = Readonly<{
  command: SettleAutonomousJudgeReplayBatchCommand;
  unavailable: boolean;
  rateLimited: boolean;
}>;

/** The settle command for one attempt, from whatever the judge returned. */
function resolveAttempt(
  begun: Begun,
  batchId: string,
  mapping: AutonomousJudgeMapping,
  judged: AutonomousSourcingProfileJudgeOutcome,
  clock: AiRunClock,
): ResolvedAttempt {
  const base = {
    aiRunId: begun.aiRunId,
    batchClaimToken: begun.batchClaimToken,
    batchId,
    cost: priceOpenAiRun(begun.model, judged.usage ?? null, clock),
    inputTokenCount: judged.inputTokenCount ?? 0,
    outputTokenCount: judged.outputTokenCount ?? 0,
  };
  if (judged.outcome === "succeeded") {
    return {
      command: {
        ...base,
        errorCode: null,
        outcome: "answered",
        rows: toAutonomousJudgeReplayRows(judged.output, mapping),
      },
      rateLimited: false,
      unavailable: false,
    };
  }
  if (judged.errorCode === "autonomous_sourcing_judgement_output_invalid") {
    return {
      command: {
        ...base,
        errorCode: null,
        outcome: "answered",
        rows: toAutonomousJudgeReplayRows(null, mapping),
      },
      rateLimited: false,
      unavailable: false,
    };
  }
  const unavailable = isAutonomousJudgeUnavailableCode(judged.errorCode);
  return {
    command: {
      ...base,
      errorCode: judged.errorCode,
      outcome: unavailable ? "judge_unavailable" : "provider_failed",
      rows: null,
    },
    rateLimited: judged.errorCode === "provider_rate_limited",
    unavailable,
  };
}

type BatchRun = Readonly<{
  judged: number;
  invalid: number;
  notReached: number;
  calls: number;
  stopReason: AutonomousJudgeReplayStopReason | null;
  /** The attempt number that was rate-limited, when one was. */
  rateLimitedAttempt: number | null;
  /** True once the batch needs nothing more. */
  finished: boolean;
  stale: boolean;
}>;

/**
 * Runs one batch's attempts, a call at a time: begin, judge, settle. A second attempt
 * in the same step starts only when the budget still allows a full call. A throw from
 * the settle door propagates: the batch stays claimed, and the next claim after the
 * lease settles it as interrupted instead of sending it again.
 */
async function runBatch(
  dependencies: AutonomousJudgeReplayStepDependencies,
  claim: Extract<ClaimAutonomousJudgeReplayPortResult, { outcome: "claimed" }>,
  replayId: string,
  batch: AutonomousJudgeReplayPendingBatch,
  hasBudgetForAnotherCall: () => boolean,
): Promise<BatchRun> {
  const clock = dependencies.clock ?? systemAiRunClock;
  const { doors } = dependencies;
  let judged = 0;
  let invalid = 0;
  let notReached = 0;
  let calls = 0;
  const run = (fields: Partial<BatchRun>): BatchRun =>
    Object.freeze({
      calls,
      finished: false,
      invalid,
      judged,
      notReached,
      rateLimitedAttempt: null,
      stale: false,
      stopReason: null,
      ...fields,
    });

  let attemptsMade = batch.attemptCount;
  while (attemptsMade < maximumAttempts) {
    if (calls > 0 && !hasBudgetForAnotherCall()) return run({});

    const begun = await doors.beginAutonomousJudgeReplayBatch({
      batchId: batch.batchId,
      claimToken: claim.claimToken,
      replayId,
    });
    if (begun.outcome === "already_settled") return run({ finished: true });
    // The worker's order writes the learnings before any batch is judged, so this is a defect, and a
    // thrown error lets the retries and the failure handler end the replay.
    if (begun.outcome === "learning_not_ready") {
      throw new Error("autonomous_judge_replay_learning_not_ready");
    }
    if (isStopOutcome(begun.outcome)) {
      return run({ stopReason: stopOutcomeReasons[begun.outcome] });
    }
    if (begun.outcome !== "admitted") return run({ stale: true });

    const { mapping, request } = buildAutonomousJudgeRequest(
      begun,
      (dependencies.now ?? (() => new Date()))(),
    );
    let outcome: AutonomousSourcingProfileJudgeOutcome;
    try {
      outcome = await dependencies.judge.judge(request);
    } catch {
      outcome = {
        errorCode: "provider_unknown_failure",
        outcome: "failed",
        retryable: false,
      };
    }
    calls += 1;
    attemptsMade = begun.attemptNumber;

    const resolved = resolveAttempt(
      begun,
      batch.batchId,
      mapping,
      outcome,
      clock,
    );
    const settled = await doors.settleAutonomousJudgeReplayBatch(
      resolved.command,
    );
    if (settled.outcome === "stale") return run({ stale: true });
    if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
      // The call was paid and the answer cannot be kept, so retrying the step
      // must not send the batch again as the same attempt: it stays claimed
      // until its lease lapses.
      throw new Error("autonomous_judge_replay_settle_refused");
    }
    judged += settled.judgedCount;
    invalid += settled.invalidCount;
    notReached += settled.notReachedCount;

    if (resolved.unavailable) return run({ stopReason: "judge_unavailable" });
    if (resolved.rateLimited && settled.batchStatus !== "persisted") {
      return run({ rateLimitedAttempt: begun.attemptNumber });
    }
    if (settled.batchStatus === "persisted") return run({ finished: true });
  }
  return run({ finished: true });
}

/**
 * Judges the batches one claim lists, a wave of up to four at a time, and ends with
 * the claim released so the next step claims cleanly. It never finalizes the replay.
 * The claim token stays inside this step.
 *
 * Each batch gets at most two calls. A stop outcome (the cap, the prompt retired) or a
 * judge that is not configured or not allowed ends the replay and leaves the rest
 * pending. A rate limit ends the step with a time to come back.
 */
export async function runAutonomousJudgeReplayStep(
  dependencies: AutonomousJudgeReplayStepDependencies,
  command: Readonly<{ replayId: string }>,
): Promise<AutonomousJudgeReplayStepResult> {
  const now = dependencies.now ?? (() => new Date());
  const budget = dependencies.budgetMilliseconds ?? defaultBudgetMilliseconds;
  const waveSize = Math.max(1, dependencies.waveSize ?? defaultWaveSize);
  const startedAt = now().getTime();
  const { doors } = dependencies;
  const { replayId } = command;
  const hasBudgetForAnotherCall = () =>
    now().getTime() - startedAt + waveMarginMilliseconds <= budget;

  const claim = await doors.claimAutonomousJudgeReplay(replayId);
  if (claim.outcome === "busy") {
    return stepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return stepResult(claim.outcome);

  const queue = [...claim.pending];
  let judged = 0;
  let invalid = 0;
  let notReached = 0;
  let calls = 0;
  let unfinished = 0;
  let stopReason: AutonomousJudgeReplayStopReason | null = null;
  let backoffAttempt: number | null = null;

  while (queue.length > 0 && stopReason === null && backoffAttempt === null) {
    if (!hasBudgetForAnotherCall()) break;
    const wave = queue.splice(0, waveSize);
    const settled = await Promise.allSettled(
      wave.map((batch) =>
        runBatch(dependencies, claim, replayId, batch, hasBudgetForAnotherCall),
      ),
    );
    // Every batch of the wave settles before a failure is raised, so none is
    // left running without its result being read.
    const rejected = settled.find(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected",
    );
    if (rejected !== undefined) throw rejected.reason;

    for (const entry of settled) {
      if (entry.status !== "fulfilled") continue;
      const result = entry.value;
      if (result.stale) return stepResult("stale");
      judged += result.judged;
      invalid += result.invalid;
      notReached += result.notReached;
      calls += result.calls;
      if (!result.finished) unfinished += 1;
      if (result.stopReason !== null) {
        if (
          stopReason === null ||
          stopPrecedence.indexOf(result.stopReason) <
            stopPrecedence.indexOf(stopReason)
        ) {
          stopReason = result.stopReason;
        }
      }
      if (result.rateLimitedAttempt !== null) {
        backoffAttempt = Math.max(
          backoffAttempt ?? 0,
          result.rateLimitedAttempt,
        );
      }
    }
  }

  const released = await doors.releaseAutonomousJudgeReplay({
    claimToken: claim.claimToken,
    replayId,
  });
  if (released.outcome !== "released") return stepResult("stale");

  const remaining = queue.length + unfinished;
  const totals = { calls, invalid, judged, notReached, pending: remaining };
  if (backoffAttempt !== null) {
    return stepResult("replay_backoff", {
      ...totals,
      retryAt: new Date(
        now().getTime() + rateLimitBackoffMilliseconds * backoffAttempt,
      ).toISOString(),
      stopReason,
    });
  }
  return stepResult(
    remaining > 0 && stopReason === null ? "replay_yielded" : "replay_done",
    { ...totals, stopReason },
  );
}

// ---------------------------------------------------------------------------
// Worker: the learning step of a learning replay
// ---------------------------------------------------------------------------

export type AutonomousJudgeReplayLearningStepDependencies = Readonly<{
  doors: Pick<
    AutonomousJudgeReplayWorkerPort,
    | "beginAutonomousJudgeReplayLearning"
    | "claimAutonomousJudgeReplay"
    | "completeAutonomousJudgeReplayLearning"
    | "recordAutonomousJudgeReplayLearningAttempt"
    | "releaseAutonomousJudgeReplay"
  >;
  agent: AutonomousSourcingLearningAgentPort;
  clock?: AiRunClock;
}>;

export type AutonomousJudgeReplayLearningStepResult = Readonly<{
  /**
   * `not_applicable`: a prompt replay has no learning step. `already_completed`: an earlier step wrote the
   * learnings. `completed`: this step did. `retry`: the answer was invalid and one attempt is left.
   * `stopped`: the step ended with `stopReason` and the replay is to be finalized with it. `busy`,
   * `stale` and `not_found` leave the replay as it is.
   */
  outcome:
    | "not_applicable"
    | "already_completed"
    | "completed"
    | "retry"
    | "stopped"
    | "busy"
    | "stale"
    | "not_found";
  stopReason: AutonomousJudgeReplayLearningStopReason | null;
  /** Whether this step called the agent. */
  agentCalled: boolean;
  /** What code dropped, filled and wrote: counts only. */
  counts: Readonly<
    Partial<AutonomousJudgeReplayLearningCounts> & {
      agentLinesWritten?: number;
      examplesWritten?: number;
      humanLinesKept?: number;
    }
  > | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function learningStepResult(
  outcome: AutonomousJudgeReplayLearningStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousJudgeReplayLearningStepResult, "outcome">
  > = {},
): AutonomousJudgeReplayLearningStepResult {
  return Object.freeze({
    agentCalled: false,
    counts: null,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

const learningAgentUnavailableCodes: ReadonlySet<AutonomousSourcingLearningAgentFailureCode> =
  new Set([
    "configuration_unavailable",
    "provider_authentication_failed",
    "provider_credits_exhausted",
    "provider_permission_denied",
  ]);

type SettledLearningAttempt =
  | Readonly<{
      kind: "record";
      command: Omit<
        RecordAutonomousJudgeReplayLearningAttemptCommand,
        "aiRunId" | "replayId"
      >;
    }>
  | Readonly<{
      kind: "complete";
      command: Omit<
        CompleteAutonomousJudgeReplayLearningCommand,
        "aiRunId" | "claimToken" | "replayId"
      >;
    }>;

/**
 * What to settle for one agent outcome. A call is priced from the usage it reported whether it answered or
 * failed after a paid response, and a call with none is never given an amount, so the door charges the
 * reserve. An answer that does not resolve is invalid output, never repaired.
 */
function settleLearningAttempt(
  agentOutcome: AutonomousSourcingLearningAgentOutcome,
  mapping: AutonomousSourcingLearningMapping,
  model: string,
  humanLinesScreenedOut: number,
  clock: AiRunClock,
): SettledLearningAttempt {
  const cost = priceOpenAiRun(model, agentOutcome.usage ?? null, clock);
  const tokens = {
    inputTokenCount: agentOutcome.inputTokenCount ?? 0,
    outputTokenCount: agentOutcome.outputTokenCount ?? 0,
  };
  if (agentOutcome.outcome === "failed") {
    const code = agentOutcome.errorCode;
    if (code === "learning_output_invalid") {
      return {
        command: {
          ...tokens,
          cost,
          errorCode: null,
          outcome: "output_invalid",
        },
        kind: "record",
      };
    }
    return {
      command: {
        ...tokens,
        cost,
        errorCode: code,
        outcome: learningAgentUnavailableCodes.has(code)
          ? "agent_unavailable"
          : "provider_failed",
      },
      kind: "record",
    };
  }
  const resolved = resolveAutonomousSourcingLearningAnswer(
    agentOutcome.output,
    mapping,
  );
  if (resolved.outcome === "invalid") {
    return {
      command: { ...tokens, cost, errorCode: null, outcome: "output_invalid" },
      kind: "record",
    };
  }
  return {
    command: {
      ...tokens,
      answer: resolved.answer,
      cost,
      counts: { ...resolved.counts, humanLinesScreenedOut },
    },
    kind: "complete",
  };
}

/**
 * One attempt of one claim of a learning replay: claim, begin, call, resolve, settle, release (a retry is
 * released by the record door itself). A prompt
 * replay, and a learning replay whose learnings are already written, make no call. The claim token, the
 * decisions the agent was shown and its answer stay inside this step, and so does everything of them: the
 * result carries a closed outcome, a stop reason and counts. An attempt a crash left open was charged the
 * reserve by the claim and is never sent again, and a replay that made two calls makes no third. A refusal
 * before the call (the prompt was retired, a Company withdrew its consent, the cap has no room for a judge
 * batch after the learning call) stops the step at no cost and is returned for finalizing. A throw from a
 * settling door propagates: the AI run stays processing and the next claim after the lease settles it as
 * interrupted instead of calling again.
 */
export async function runAutonomousJudgeReplayLearningStep(
  dependencies: AutonomousJudgeReplayLearningStepDependencies,
  command: Readonly<{ replayId: string }>,
): Promise<AutonomousJudgeReplayLearningStepResult> {
  const { doors } = dependencies;
  const clock = dependencies.clock ?? systemAiRunClock;
  const { replayId } = command;

  const claim = await doors.claimAutonomousJudgeReplay(replayId);
  if (claim.outcome === "busy") {
    return learningStepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return learningStepResult(claim.outcome);
  const { claimToken } = claim;

  const release = async (
    result: AutonomousJudgeReplayLearningStepResult,
  ): Promise<AutonomousJudgeReplayLearningStepResult> => {
    const released = await doors.releaseAutonomousJudgeReplay({
      claimToken,
      replayId,
    });
    return released.outcome === "released"
      ? result
      : learningStepResult("stale");
  };

  const begun = await doors.beginAutonomousJudgeReplayLearning({
    claimToken,
    replayId,
  });
  switch (begun.outcome) {
    case "not_applicable":
    case "already_completed":
      return release(learningStepResult(begun.outcome));
    case "stopped":
      return release(
        learningStepResult("stopped", { stopReason: begun.stopReason }),
      );
    case "stale":
    case "invalid_request":
      return learningStepResult("stale");
    case "not_found":
      return learningStepResult("not_found");
    case "admitted":
      break;
  }

  const { mapping, request } = buildAutonomousSourcingLearningRequest(
    begun.prompt,
    begun.context,
  );
  const humanLinesScreenedOut =
    begun.context.lines.filter((line) => line.origin === "human").length -
    request.input.currentLines.filter((line) => line.origin === "human").length;
  let agentOutcome: AutonomousSourcingLearningAgentOutcome;
  try {
    agentOutcome = await dependencies.agent.draftLearnings(request);
  } catch {
    // The call may have been sent, so the attempt is settled as a failure the door charges the reserve
    // for, instead of left processing for a lease to find.
    agentOutcome = {
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: false,
    };
  }
  const settled = settleLearningAttempt(
    agentOutcome,
    mapping,
    begun.prompt.model,
    humanLinesScreenedOut,
    clock,
  );

  if (settled.kind === "record") {
    const recorded = await doors.recordAutonomousJudgeReplayLearningAttempt({
      ...settled.command,
      aiRunId: begun.aiRunId,
      replayId,
    });
    switch (recorded.outcome) {
      case "retry":
        // The door has already returned the job run to pending with no claim, so a release would answer
        // stale and end the step early. The next step claims it and asks once more.
        return learningStepResult("retry", { agentCalled: true });
      case "stopped":
        return release(
          learningStepResult("stopped", {
            agentCalled: true,
            stopReason: recorded.stopReason,
          }),
        );
      case "replayed":
        return learningStepResult("stale", { agentCalled: true });
      case "not_found":
        return learningStepResult("not_found", { agentCalled: true });
      case "invalid_request":
        // The call was paid and cannot be recorded, so retrying the step must not call the agent again:
        // the AI run stays processing until its lease lapses.
        throw new Error("autonomous_judge_replay_learning_record_refused");
    }
  }

  const completed = await doors.completeAutonomousJudgeReplayLearning({
    ...settled.command,
    aiRunId: begun.aiRunId,
    claimToken,
    replayId,
  });
  const counts = settled.command.counts;
  switch (completed.outcome) {
    case "completed":
      return release(
        learningStepResult("completed", {
          agentCalled: true,
          counts: {
            ...counts,
            agentLinesWritten: completed.agentLinesWritten,
            examplesWritten: completed.examplesWritten,
            humanLinesKept: completed.humanLinesKept,
          },
        }),
      );
    case "completion_refused":
      return release(
        learningStepResult("stopped", {
          agentCalled: true,
          counts,
          stopReason: "learning_completion_refused",
        }),
      );
    case "replayed":
    case "stale":
      return learningStepResult("stale", { agentCalled: true });
    case "not_found":
      return learningStepResult("not_found", { agentCalled: true });
    case "invalid_request":
      throw new Error("autonomous_judge_replay_learning_complete_refused");
  }
}

// ---------------------------------------------------------------------------
// Worker: finish the replay
// ---------------------------------------------------------------------------

export type AutonomousJudgeReplayFinalizeResult = Readonly<{
  outcome: "finalized" | "replayed" | "busy" | "stale" | "not_found";
  judged: number;
  invalid: number;
  skipped: number;
  notReached: number;
  retryAt: string | null;
}>;

/**
 * Claims the replay once more and ends it: whatever still waits becomes not reached,
 * the stop reason is recorded, and the job run succeeds. The claim token stays inside
 * this step.
 */
export async function finalizeAutonomousJudgeReplay(
  doors: Pick<
    AutonomousJudgeReplayWorkerPort,
    "claimAutonomousJudgeReplay" | "finalizeAutonomousJudgeReplay"
  >,
  command: Readonly<{
    replayId: string;
    stopReason: AutonomousJudgeReplayStopReason | null;
  }>,
): Promise<AutonomousJudgeReplayFinalizeResult> {
  const result = (
    outcome: AutonomousJudgeReplayFinalizeResult["outcome"],
    fields: Partial<Omit<AutonomousJudgeReplayFinalizeResult, "outcome">> = {},
  ): AutonomousJudgeReplayFinalizeResult =>
    Object.freeze({
      invalid: 0,
      judged: 0,
      notReached: 0,
      retryAt: null,
      skipped: 0,
      ...fields,
      outcome,
    });
  const claim = await doors.claimAutonomousJudgeReplay(command.replayId);
  if (claim.outcome === "busy") {
    return result("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return result(claim.outcome);
  const finalized = await doors.finalizeAutonomousJudgeReplay({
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
  throw new Error("autonomous_judge_replay_finalize_refused");
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`:
 * guessing at a record id would dead-letter somebody else's replay.
 */
export async function deadLetterAutonomousJudgeReplay(
  doors: Pick<
    AutonomousJudgeReplayWorkerPort,
    "deadLetterAutonomousJudgeReplay"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousJudgeReplayPortResult> {
  const original =
    autonomousSourcingJudgeReplayRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousJudgeReplay(original.data.recordId);
}
