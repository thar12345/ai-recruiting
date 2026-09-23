/**
 * F13 (PRO-263). The worker-side flow that scores one batch of a run's
 * eligible rows against its judgement criteria: begin (claim the batch and
 * load its criteria/rows) -> judge (one OpenAI call) -> validate the output
 * covers exactly the supplied refs and criterion indices -> blend in code
 * (`sourcing-judgement-blend.ts`) -> persist (write candidate_evaluations,
 * criterion_evaluations and the Candidacy projection).
 *
 * A retryable provider failure throws an opaque error -- never a message
 * containing profile text or a criterion's plain English, since Inngest
 * persists a thrown step's error message. A non-retryable failure (missing
 * configuration, exhausted credits, a refusal, invalid output) settles the
 * batch's AI run failed and returns a value instead: the caller (the worker
 * function) decides whether that failure should short-circuit the run's
 * remaining batches.
 */

import {
  sourcingProfileJudgementOutputSchema,
  type SourcingProfileJudgementVerdict,
  type SourcingSearchCriterionWeight,
  type SourcingSignalScores,
} from "@provena/contracts";

import {
  blendSourcingJudgement,
  type SourcingCriterionEvaluationOutcome,
} from "./sourcing-judgement-blend.ts";
import { toModelPreviewSample } from "./sourcing-profile-projection.ts";

// ---------------------------------------------------------------------------
// The profile judge port -- the OpenAI adapter's shape, modelled on
// ReplyClassificationRequest/ReplyClassifierOutcome.
// ---------------------------------------------------------------------------

/** Every code a judgement batch may settle failed with. The database column
 * constraint holds this same closed set; adding one needs a migration, so
 * this list and the SQL move together or not at all. */
export const sourcingProfileJudgementFailureCodes = Object.freeze([
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "sourcing_profile_judgement_output_invalid",
] as const);

export type SourcingProfileJudgementFailureCode =
  (typeof sourcingProfileJudgementFailureCodes)[number];

export type SourcingProfileJudgeCriterionInput = Readonly<{
  strategyCriterionId: string;
  text: string;
  weight: SourcingSearchCriterionWeight;
}>;

export type SourcingProfileJudgeRowInput = Readonly<{
  /** The batch-scoped opaque ref (`p1`..`p25`) this profile is addressed by
   * in the request and must be echoed by in the response -- never a name or
   * a UUID. */
  profileJson: unknown;
  ref: string;
}>;

export type SourcingProfileJudgeRequest = Readonly<{
  criteria: readonly SourcingProfileJudgeCriterionInput[];
  jsonSchema: unknown;
  model: string;
  promptTemplate: string;
  rows: readonly SourcingProfileJudgeRowInput[];
}>;

export type SourcingProfileJudgeOutcome =
  | Readonly<{
      costMinor: number;
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
    }>
  | Readonly<{
      errorCode: SourcingProfileJudgementFailureCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface SourcingProfileJudgePort {
  readonly judge: (
    request: SourcingProfileJudgeRequest,
  ) => Promise<SourcingProfileJudgeOutcome>;
}

/** What the worker holds when `OPENAI_API_KEY` is missing. Fails closed with
 * the state the card names rather than leaving a batch processing forever. */
export const unavailableSourcingProfileJudge: SourcingProfileJudgePort =
  Object.freeze({
    judge: async () =>
      Object.freeze({
        errorCode: "configuration_unavailable" as const,
        outcome: "failed" as const,
        retryable: false,
      }),
  });

// ---------------------------------------------------------------------------
// The five worker-only database doors
// ---------------------------------------------------------------------------

export type BeginSourcingRunEvaluationPortResult =
  | Readonly<{
      outcome: "already_settled" | "not_found" | "stale" | "role_inactive";
    }>
  | Readonly<{ batchCount: number; outcome: "claimed"; runId: string }>;

export type SourcingJudgementBatchCriterion = Readonly<{
  strategyCriterionId: string;
  text: string;
  weight: SourcingSearchCriterionWeight;
}>;

export type SourcingJudgementBatchRow = Readonly<{
  profileJson: unknown;
  resultId: string;
  signalScoresJson: SourcingSignalScores;
}>;

export type BeginSourcingJudgementBatchPortResult =
  | Readonly<{
      outcome:
        "already_scored" | "prompt_unavailable" | "stale" | "role_inactive";
    }>
  | Readonly<{
      aiRunId: string;
      criteria: readonly SourcingJudgementBatchCriterion[];
      model: string;
      outcome: "claimed";
      outputSchemaJson: unknown;
      promptTemplate: string;
      rows: readonly SourcingJudgementBatchRow[];
    }>;

export type SourcingJudgementCandidateRowCommand = Readonly<{
  assessments: readonly Readonly<{
    explanation: string;
    outcome: SourcingCriterionEvaluationOutcome;
    scoreContribution: number;
    strategyCriterionId: string;
  }>[];
  rankingReason: string;
  resultId: string;
  score: number;
  thresholdsVersion: number;
  tier: number;
}>;

export type CompleteSourcingJudgementBatchCommand = Readonly<{
  aiRunId: string;
  costMinor: number;
  inputTokenCount: number;
  jobId: string;
  outputTokenCount: number;
  rows: readonly SourcingJudgementCandidateRowCommand[];
}>;

export type CompleteSourcingJudgementBatchPortResult = Readonly<{
  outcome: "completed" | "not_found" | "replayed" | "stale";
  scoredCount: number | null;
}>;

export type FailSourcingJudgementBatchCommand = Readonly<{
  aiRunId: string;
  errorCode: SourcingProfileJudgementFailureCode;
  jobId: string;
}>;

export type FailSourcingJudgementBatchPortResult = Readonly<{
  outcome: "failed" | "not_found" | "replayed" | "stale";
}>;

export type FinalizeSourcingRunEvaluationPortResult = Readonly<{
  eligibleCount: number | null;
  outcome:
    | "already_settled"
    | "completed"
    | "not_found"
    | "replayed"
    | "role_inactive";
  runId: string | null;
  scoredCount: number | null;
}>;

export interface SourcingRunEvaluationPort {
  readonly beginSourcingJudgementBatch: (
    command: Readonly<{ batchIndex: number; jobId: string }>,
  ) => Promise<BeginSourcingJudgementBatchPortResult>;
  readonly beginSourcingRunEvaluation: (
    jobId: string,
  ) => Promise<BeginSourcingRunEvaluationPortResult>;
  readonly completeSourcingJudgementBatch: (
    command: CompleteSourcingJudgementBatchCommand,
  ) => Promise<CompleteSourcingJudgementBatchPortResult>;
  readonly failSourcingJudgementBatch: (
    command: FailSourcingJudgementBatchCommand,
  ) => Promise<FailSourcingJudgementBatchPortResult>;
  readonly finalizeSourcingRunEvaluation: (
    jobId: string,
  ) => Promise<FinalizeSourcingRunEvaluationPortResult>;
}

// ---------------------------------------------------------------------------
// runSourcingJudgementBatch: begin -> judge -> validate -> blend -> persist
// ---------------------------------------------------------------------------

export type RunSourcingJudgementBatchOutcome =
  | Readonly<{ outcome: "already_scored" | "stale" | "role_inactive" }>
  | Readonly<{
      errorCode: SourcingProfileJudgementFailureCode;
      outcome: "unscored";
      /** True when this exact attempt's own failure might succeed on a fresh
       * attempt (a transport timeout, a 5xx, a rate limit) -- `runSourcingJudgementBatchWithRetries`
       * is what actually spends a bounded number of them; this flag is what
       * it decides on. */
      retryable: boolean;
    }>
  | Readonly<{ outcome: "scored"; scoredCount: number }>;

function batchRef(index: number): string {
  return `p${index + 1}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function verdictOf(value: unknown): SourcingProfileJudgementVerdict | null {
  return value === "met" ||
    value === "partly" ||
    value === "not" ||
    value === "not_enough_evidence"
    ? value
    : null;
}

/**
 * Validates that the model addressed exactly the supplied profile refs, and
 * that every profile assessed exactly the supplied criterion indices once
 * each and no others -- anything else is invalid output. This is the guard
 * the model is never trusted to enforce on itself.
 */
function coversBatchExactly(
  output: {
    profiles: readonly {
      assessments: readonly { criterion: number; verdict: string }[];
      ref: string;
    }[];
  },
  expectedRefs: ReadonlySet<string>,
  criterionCount: number,
): boolean {
  const returnedRefs = new Set(output.profiles.map((profile) => profile.ref));
  if (
    returnedRefs.size !== output.profiles.length ||
    returnedRefs.size !== expectedRefs.size ||
    ![...expectedRefs].every((ref) => returnedRefs.has(ref))
  ) {
    return false;
  }
  return output.profiles.every((profile) => {
    const indices = new Set(profile.assessments.map((a) => a.criterion));
    return (
      indices.size === profile.assessments.length &&
      indices.size === criterionCount &&
      profile.assessments.every(
        (assessment) =>
          assessment.criterion >= 0 &&
          assessment.criterion < criterionCount &&
          verdictOf(assessment.verdict) !== null,
      )
    );
  });
}

/**
 * Runs one batch attempt to completion: begin, judge, validate, blend,
 * persist. Every exit -- scored, already scored, stale, or a settled
 * failure -- returns a value; nothing here throws for an expected outcome,
 * so no profile text or plain-English criterion can ever reach a thrown
 * error message Inngest would persist. A retryable failure still settles
 * this attempt's AI run failed (a fresh attempt gets its own AI run row,
 * per `begin_sourcing_judgement_batch`'s own idempotency key), and reports
 * `retryable: true` so `runSourcingJudgementBatchWithRetries` can decide to
 * spend another attempt entirely inside its own step.
 */
export async function runSourcingJudgementBatch(
  port: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  jobId: string,
  batchIndex: number,
): Promise<RunSourcingJudgementBatchOutcome> {
  const begin = await port.beginSourcingJudgementBatch({ batchIndex, jobId });

  if (begin.outcome !== "claimed") {
    if (begin.outcome === "prompt_unavailable") {
      return Object.freeze({
        errorCode: "configuration_unavailable" as const,
        outcome: "unscored" as const,
        retryable: false,
      });
    }
    return Object.freeze({ outcome: begin.outcome });
  }

  const { aiRunId, criteria, model, outputSchemaJson, promptTemplate, rows } =
    begin;
  const resultIdByRef = new Map(
    rows.map((row, index) => [batchRef(index), row.resultId]),
  );

  const settleFailed = async (
    errorCode: SourcingProfileJudgementFailureCode,
    retryable: boolean,
  ): Promise<RunSourcingJudgementBatchOutcome> => {
    await port.failSourcingJudgementBatch({ aiRunId, errorCode, jobId });
    return Object.freeze({
      errorCode,
      outcome: "unscored" as const,
      retryable,
    });
  };

  let judged: SourcingProfileJudgeOutcome;
  try {
    judged = await judge.judge({
      criteria,
      jsonSchema: outputSchemaJson,
      model,
      promptTemplate,
      rows: rows.map((row, index) => ({
        // Identity-stripped before it ever reaches the model -- the same
        // seven-key projection F9's preview_people tool trusts.
        profileJson: toModelPreviewSample(
          isRecord(row.profileJson) ? row.profileJson : {},
        ),
        ref: batchRef(index),
      })),
    });
  } catch {
    // The adapter is never trusted not to throw; an unclassified throw is
    // worth one retry, exactly like the reply classifier's own contract.
    judged = Object.freeze({
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
      retryable: true,
    });
  }

  if (judged.outcome === "failed") {
    return settleFailed(judged.errorCode, judged.retryable);
  }

  const parsed = sourcingProfileJudgementOutputSchema.safeParse(judged.output);
  if (
    !parsed.success ||
    !coversBatchExactly(
      parsed.data,
      new Set(resultIdByRef.keys()),
      criteria.length,
    )
  ) {
    return settleFailed("sourcing_profile_judgement_output_invalid", false);
  }

  const commandRows: SourcingJudgementCandidateRowCommand[] =
    parsed.data.profiles.map((profile) => {
      const resultId = resultIdByRef.get(profile.ref);
      const row = rows.find((candidate) => candidate.resultId === resultId);
      if (resultId === undefined || row === undefined) {
        throw new Error("sourcing_judgement_batch_ref_unresolved");
      }
      const assessmentInputs = profile.assessments.map((assessment) => {
        const criterion = criteria[assessment.criterion];
        if (criterion === undefined) {
          throw new Error("sourcing_judgement_batch_criterion_unresolved");
        }
        const verdict = verdictOf(assessment.verdict);
        if (verdict === null) {
          throw new Error("sourcing_judgement_batch_verdict_invalid");
        }
        return Object.freeze({
          explanation: assessment.explanation,
          strategyCriterionId: criterion.strategyCriterionId,
          verdict,
          weight: criterion.weight,
        });
      });
      const blend = blendSourcingJudgement(
        row.signalScoresJson,
        assessmentInputs,
      );
      return Object.freeze({
        assessments: blend.criteria,
        rankingReason: profile.reason,
        resultId,
        score: blend.score,
        thresholdsVersion: blend.thresholdsVersion,
        tier: blend.tier,
      });
    });

  const completed = await port.completeSourcingJudgementBatch({
    aiRunId,
    costMinor: judged.costMinor,
    inputTokenCount: judged.inputTokenCount,
    jobId,
    outputTokenCount: judged.outputTokenCount,
    rows: commandRows,
  });

  if (completed.outcome === "completed" || completed.outcome === "replayed") {
    return Object.freeze({
      outcome: "scored" as const,
      scoredCount: completed.scoredCount ?? 0,
    });
  }
  return Object.freeze({ outcome: "stale" as const });
}

/** At most this many attempts of one batch index, including the first. */
export const sourcingJudgementBatchMaxAttempts = 3;

/**
 * `evaluate-sourcing-run-v1`'s own `score-judgement-batch-${i}` step calls
 * this once: every attempt happens inside the one step, so a transient
 * provider failure is retried here rather than by Inngest re-invoking the
 * whole function. A permanent (non-retryable) failure or an exhausted
 * retryable one both leave the batch's rows on their F7 code score -- this
 * never throws for an expected outcome.
 */
export async function runSourcingJudgementBatchWithRetries(
  port: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  jobId: string,
  batchIndex: number,
  maxAttempts: number = sourcingJudgementBatchMaxAttempts,
): Promise<RunSourcingJudgementBatchOutcome> {
  let last: RunSourcingJudgementBatchOutcome = Object.freeze({
    errorCode: "provider_unavailable" as const,
    outcome: "unscored" as const,
    retryable: false,
  });
  for (let attempt = 0; attempt < Math.max(1, maxAttempts); attempt += 1) {
    last = await runSourcingJudgementBatch(port, judge, jobId, batchIndex);
    if (last.outcome !== "unscored" || !last.retryable) return last;
  }
  return last;
}
