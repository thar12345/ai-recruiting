/**
 * F13 (PRO-263). The worker-side flow that scores one batch of a run's
 * eligible rows against its judgement criteria: claim one durable attempt,
 * judge only its unresolved profiles, validate each response independently,
 * then atomically retain valid evaluations and settle the attempt.
 *
 * The database owns the three-attempt budget across duplicate delivery and
 * crashes. Failures return closed codes and safe counts; neither rejected
 * model text nor profile data reaches a worker step result or error.
 */

import {
  type SourcingChecklistBand,
  type SourcingChecklistEvidence,
  sourcingJudgeBaseProjectionVersion,
  sourcingJudgeProfileProjectionVersion,
  type SourcingSearchCriterionWeight,
  type SourcingSignalScores,
} from "@provena/contracts";

import { resolveSourcingChecklistJudgement } from "./sourcing-checklist-judgement.ts";
import {
  blendSourcingJudgement,
  type SourcingCriterionEvaluationOutcome,
} from "./sourcing-judgement-blend.ts";
import type { CompanyFactsStorePort } from "./sourcing-company-facts.ts";
import type { SourcingEvidenceWarningSink } from "./sourcing-evidence-warning.ts";
import {
  toJudgeProfile,
  toModelPreviewSample,
} from "./sourcing-profile-projection.ts";
import { currentEmployerEntry, readProfile } from "./sourcing-profile-facts.ts";
import {
  validateSourcingJudgementOutput,
  type SourcingJudgementDiagnostics,
} from "./sourcing-judgement-validation.ts";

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

/** S6 (PRO-305): `role` distinguishes a requirement's hard admission gate
 * from a preference the judge worker still blends by weight -- sent to the
 * model so its reply frames the two differently, per prompt v2's own
 * instructions. A legacy run's criteria are always `"preference"`. */
export type SourcingProfileJudgeCriterionInput = Readonly<{
  role: "preference" | "requirement";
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
  /** S6 (PRO-305): threaded from the claimed prompt row, falling back to
   * `"low"` at the adapter for an older row with none stored -- the same
   * rule the sourcing chat adapter's own `reasoningEffortOf` already uses. */
  reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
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
      diagnostics?: SourcingJudgementDiagnostics;
      inputTokenCount?: number;
      outputTokenCount?: number;
      costMinor?: number;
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
  | Readonly<{
      batchCount: number;
      /** The row count of each durable batch, in batch order, read from the
       * stored batches so the worker sizes its waves from database state. */
      batchRowCounts: readonly number[];
      outcome: "claimed";
      runId: string;
    }>;

export type SourcingJudgementBatchCriterion = Readonly<{
  /** S6 (PRO-305): non-null only for `role: "requirement"`, naming the
   * checklist requirement id this verdict resolves back to. */
  requirementId: string | null;
  role: "preference" | "requirement";
  strategyCriterionId: string;
  text: string;
  weight: SourcingSearchCriterionWeight;
}>;

export type SourcingJudgementBatchRow = Readonly<{
  /** S6 (PRO-305): the row's staged code evidence
   * (`code_checklist_evidence_json`) and provisional band/score, non-null
   * only for a checklist run's row -- `null` for a legacy row. */
  codeChecklistEvidence: SourcingChecklistEvidence | null;
  profileJson: unknown;
  provisionalBand: SourcingChecklistBand | null;
  provisionalMatchScore: number | null;
  resultId: string;
  signalScoresJson: SourcingSignalScores;
}>;

export type BeginSourcingJudgementBatchPortResult =
  | Readonly<{
      outcome:
        | "already_scored"
        | "busy"
        | "retry_exhausted"
        | "prompt_unavailable"
        | "stale"
        | "role_inactive";
    }>
  | Readonly<{
      aiRunId: string;
      attemptNumber: number;
      claimToken: string;
      criteria: readonly SourcingJudgementBatchCriterion[];
      model: string;
      outcome: "claimed";
      outputSchemaJson: unknown;
      promptTemplate: string;
      /** S6 (PRO-305): `reasoningEffort` and `runKind` come from the claim
       * so the caller never has to re-derive them from a strategy version
       * it did not load. */
      reasoningEffort: "high" | "low" | "medium" | "minimal" | null;
      rows: readonly SourcingJudgementBatchRow[];
      /** PRO-462: `checklist_import` is a LinkedIn import run, which resolves
       * like a checklist run except that no person is ever hidden. */
      runKind: "checklist" | "checklist_import" | "legacy";
    }>;

type SourcingJudgementRowAssessment = Readonly<{
  explanation: string;
  outcome: SourcingCriterionEvaluationOutcome;
  scoreContribution: number;
  strategyCriterionId: string;
}>;

export type SourcingJudgementCandidateRowCommand = Readonly<{
  assessments: readonly SourcingJudgementRowAssessment[];
  kind: "legacy";
  rankingReason: string;
  resultId: string;
  score: number;
  thresholdsVersion: number;
  tier: number;
}>;

/** S6 (PRO-305): a judged checklist row's settle payload -- `assessments`
 * carries one entry per judged criterion of both roles (a requirement's
 * carries a zero score contribution; the evidence copy in
 * `checklistEvidenceJson` is for display). A judgement requirement's "not" verdict can
 * still flip a provisional Match/Near-miss to Hidden, so `band` may be
 * "hidden" here too, with `tier` null -- the row is settled `filtered` and
 * carries no assessments in that case. */
export type SourcingJudgementChecklistRowCommand = Readonly<{
  assessments: readonly SourcingJudgementRowAssessment[];
  band: SourcingChecklistBand;
  checklistEvidenceJson: SourcingChecklistEvidence;
  kind: "checklist";
  resultId: string;
  score: number | null;
  tier: 1 | 2 | null;
}>;

export type SourcingJudgementSettleRowCommand =
  SourcingJudgementCandidateRowCommand | SourcingJudgementChecklistRowCommand;

export type SettleSourcingJudgementBatchCommand = Readonly<{
  aiRunId: string;
  batchIndex: number;
  claimToken: string;
  costMinor: number;
  diagnostics: SourcingJudgementDiagnostics;
  errorCode: SourcingProfileJudgementFailureCode | null;
  inputTokenCount: number;
  jobId: string;
  outputTokenCount: number;
  /** The `toJudgeProfile` projection version the batch was judged on. */
  projectionVersion: number;
  retryable: boolean;
  rows: readonly SourcingJudgementSettleRowCommand[];
}>;

export type SettleSourcingJudgementBatchPortResult = Readonly<{
  outcome: "settled" | "not_found" | "replayed" | "stale";
  scoredCount: number | null;
}>;

/**
 * `scan_resumed`: a scan that paused on provisional matches ended with fewer
 * judged matches than the Member asked for, so the same run returned to
 * running under a new scan job. The evaluation is finished and nothing more
 * is owed to it.
 */
export type FinalizeSourcingRunEvaluationPortResult = Readonly<{
  eligibleCount: number | null;
  outcome:
    | "already_settled"
    | "completed"
    | "failed"
    | "busy"
    | "not_found"
    | "replayed"
    | "role_inactive"
    | "scan_resumed";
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
  readonly settleSourcingJudgementBatch: (
    command: SettleSourcingJudgementBatchCommand,
  ) => Promise<SettleSourcingJudgementBatchPortResult>;
  readonly finalizeSourcingRunEvaluation: (
    jobId: string,
  ) => Promise<FinalizeSourcingRunEvaluationPortResult>;
}

// ---------------------------------------------------------------------------
// runSourcingJudgementBatch: begin -> judge -> validate -> blend -> persist
// ---------------------------------------------------------------------------

export type RunSourcingJudgementBatchOutcome =
  | Readonly<{
      outcome:
        | "already_scored"
        | "busy"
        | "retry_exhausted"
        | "stale"
        | "role_inactive";
    }>
  | Readonly<{
      errorCode: SourcingProfileJudgementFailureCode;
      outcome: "unscored";
      /** True when this exact attempt's own failure might succeed on a fresh
       * attempt (a transport timeout, a 5xx, a rate limit). The worker spends
       * at most `sourcingJudgementBatchMaxAttempts` of them, one per step, and
       * this flag is what it decides on. */
      retryable: boolean;
    }>
  | Readonly<{ outcome: "scored"; scoredCount: number }>;

function batchRef(index: number): string {
  return `p${index + 1}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * What the cache holds about each row's current employer, as the judge reads
 * it: one description per row index, null where there is none. Only an Exa
 * profile has one. A cache that cannot be read means no descriptions, since
 * the judge can answer without them and a batch is not worth a paid attempt
 * to retry for a cache read.
 */
async function currentEmployerDescriptions(
  rows: readonly SourcingJudgementBatchRow[],
  companyFacts: Pick<CompanyFactsStorePort, "loadCompanyFacts"> | undefined,
  onUnreadable: () => void,
): Promise<readonly (string | null)[]> {
  const ids = rows.map((row) => {
    const profile = readProfile(row.profileJson);
    return profile.provider === "exa"
      ? (currentEmployerEntry(profile)?.providerCompanyId ?? null)
      : null;
  });
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (companyFacts === undefined || wanted.length === 0) {
    return ids.map(() => null);
  }
  try {
    const facts = await companyFacts.loadCompanyFacts("exa", wanted);
    return ids.map((id) =>
      id === null ? null : (facts.get(id)?.description ?? null),
    );
  } catch {
    onUnreadable();
    return ids.map(() => null);
  }
}

/**
 * Whether the run's pinned judge prompt describes the evidence fields. A run is
 * pinned to the prompt version that was active when its evaluation began, and
 * the claim carries the pinned template but not its version number, so the
 * template itself is the record of what it was written to read: only a prompt
 * that names both `profileText` and `currentEmployerDescription` is sent them,
 * and an older pin is sent exactly the input it was written for.
 */
export function judgePromptReadsEvidence(promptTemplate: string): boolean {
  return (
    promptTemplate.includes("profileText") &&
    promptTemplate.includes("currentEmployerDescription")
  );
}

/**
 * Runs one batch attempt to completion: begin, judge, validate, blend,
 * persist. Every exit -- scored, already scored, stale, or a settled
 * failure -- returns a value; nothing here throws for an expected outcome,
 * so no profile text or plain-English criterion can ever reach a thrown
 * error message Inngest would persist. A retryable failure settles the
 * attempt and lets the caller ask the protected claim door for another
 * attempt against only unresolved rows.
 */
export async function runSourcingJudgementBatch(
  port: SourcingRunEvaluationPort,
  judge: SourcingProfileJudgePort,
  jobId: string,
  batchIndex: number,
  companyFacts?: Pick<CompanyFactsStorePort, "loadCompanyFacts">,
  warn?: SourcingEvidenceWarningSink,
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

  const {
    aiRunId,
    claimToken,
    criteria,
    model,
    outputSchemaJson,
    promptTemplate,
    reasoningEffort,
    rows,
    runKind,
  } = begin;
  const resultIdByRef = new Map(
    rows.map((row, index) => [batchRef(index), row.resultId]),
  );
  const evidenceInInput = judgePromptReadsEvidence(promptTemplate);
  const employerDescriptions = evidenceInInput
    ? await currentEmployerDescriptions(rows, companyFacts, () =>
        warn?.(
          Object.freeze({
            code: "judge_description_cache_unreadable" as const,
            jobId,
            lookupsMade: null,
          }),
        ),
      )
    : rows.map(() => null);
  let judged: SourcingProfileJudgeOutcome;
  try {
    judged = await judge.judge({
      criteria,
      jsonSchema: outputSchemaJson,
      model,
      promptTemplate,
      reasoningEffort,
      rows: rows.map((row, index) => ({
        profileJson: evidenceInInput
          ? toJudgeProfile(isRecord(row.profileJson) ? row.profileJson : {}, {
              currentEmployerDescription: employerDescriptions[index] ?? null,
            })
          : toModelPreviewSample(
              isRecord(row.profileJson) ? row.profileJson : {},
            ),
        ref: batchRef(index),
      })),
    });
  } catch {
    judged = Object.freeze({
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
      retryable: true,
    });
  }

  const validation =
    judged.outcome === "succeeded"
      ? validateSourcingJudgementOutput(
          judged.output,
          [...resultIdByRef.keys()],
          criteria.length,
        )
      : null;
  const commandRows: SourcingJudgementSettleRowCommand[] = [];
  if (validation !== null) {
    for (const profile of validation.profiles) {
      const resultId = resultIdByRef.get(profile.ref)!;
      const row = rows.find((candidate) => candidate.resultId === resultId)!;
      const assessmentInputs = profile.assessments.map((assessment) => {
        const criterion = criteria[assessment.criterion]!;
        return Object.freeze({
          explanation: assessment.explanation,
          requirementId: criterion.requirementId,
          role: criterion.role,
          strategyCriterionId: criterion.strategyCriterionId,
          verdict: assessment.verdict,
          weight: criterion.weight,
        });
      });

      if (runKind === "checklist" || runKind === "checklist_import") {
        const resolution = resolveSourcingChecklistJudgement({
          assessments: assessmentInputs,
          codeEvidence: row.codeChecklistEvidence!,
          hiddenFloor: runKind === "checklist_import",
          signalScores: row.signalScoresJson,
        });
        commandRows.push(
          Object.freeze({
            assessments: [
              ...resolution.requirementAssessments,
              ...resolution.preferenceAssessments,
            ],
            band: resolution.band,
            checklistEvidenceJson: resolution.checklistEvidence,
            kind: "checklist" as const,
            resultId,
            score: resolution.matchScore,
            tier: resolution.tier,
          }),
        );
        continue;
      }

      const blend = blendSourcingJudgement(
        row.signalScoresJson,
        assessmentInputs,
      );
      commandRows.push(
        Object.freeze({
          assessments: blend.criteria,
          kind: "legacy" as const,
          rankingReason: profile.reason,
          resultId,
          score: blend.score,
          thresholdsVersion: blend.thresholdsVersion,
          tier: blend.tier,
        }),
      );
    }
  }
  const diagnostics: SourcingJudgementDiagnostics =
    validation?.diagnostics ??
    (judged.outcome === "failed" && judged.diagnostics !== undefined
      ? Object.freeze({
          expectedCount: rows.length,
          validCount: 0,
          missingCount: rows.length,
          invalidCount: 0,
          reasons: judged.diagnostics.reasons,
        })
      : Object.freeze({
          expectedCount: rows.length,
          validCount: 0,
          missingCount: rows.length,
          invalidCount: 0,
          reasons: Object.freeze({}),
        }));
  const errorCode =
    judged.outcome === "failed"
      ? judged.errorCode
      : diagnostics.missingCount > 0
        ? ("sourcing_profile_judgement_output_invalid" as const)
        : null;
  const settled = await port.settleSourcingJudgementBatch({
    aiRunId,
    batchIndex,
    claimToken,
    costMinor: judged.costMinor ?? 0,
    diagnostics,
    errorCode,
    inputTokenCount: judged.inputTokenCount ?? 0,
    jobId,
    outputTokenCount: judged.outputTokenCount ?? 0,
    projectionVersion: evidenceInInput
      ? sourcingJudgeProfileProjectionVersion
      : sourcingJudgeBaseProjectionVersion,
    retryable: judged.outcome === "succeeded" || judged.retryable,
    rows: commandRows,
  });
  if (settled.outcome !== "settled" && settled.outcome !== "replayed") {
    return Object.freeze({ outcome: "stale" as const });
  }
  if (errorCode !== null) {
    return Object.freeze({
      errorCode,
      outcome: "unscored" as const,
      retryable: judged.outcome === "succeeded" || judged.retryable,
    });
  }
  return Object.freeze({
    outcome: "scored" as const,
    scoredCount: settled.scoredCount ?? 0,
  });
}

/** At most this many attempts of one batch index, including the first. The
 * database owns the budget across duplicate delivery; `evaluate-sourcing-run-v1`
 * runs each attempt in its own step and stops at the first scored or
 * non-retryable outcome. Exhaustion leaves successfully scored peers intact
 * and causes run finalization to fail closed. */
export const sourcingJudgementBatchMaxAttempts = 3;

/**
 * Rows in flight across one wave of judgement batches: four full batches
 * (4 x 25). Because a batch holds at most 25 rows and a wave at most
 * `sourcingJudgementWaveMaxBatches` batches, the budget is a ceiling on
 * profile text in flight that only a larger wave could reach.
 */
export const sourcingJudgementWaveRowBudget = 100;

/**
 * The most batches one wave runs at once. A wave of N batches is N concurrent
 * worker steps and provider calls. The function's step concurrency (per Role
 * 4, 8 in all, set on `evaluate-sourcing-run-v1`) is what lets them overlap:
 * Inngest's `concurrency.limit` caps concurrent steps, not runs, so this
 * ceiling matches the per-Role limit and a wave never queues behind itself.
 * Eight steps in flight system-wide hold at most about 64,000 input tokens at
 * the 32,000 character batch budget. The judge adapter retries nothing itself
 * (`maxRetries: 0`), so a rate limit surfaces as one retryable batch attempt.
 * Kept small because every member of a wave still runs after a sibling fails
 * with a short-circuit code.
 */
export const sourcingJudgementWaveMaxBatches = 4;

/**
 * Splits batch indexes into waves, in order: a wave takes batches while their
 * rows stay within `sourcingJudgementWaveRowBudget` and the count stays within
 * `sourcingJudgementWaveMaxBatches`, and always takes at least one. Full
 * batches of 25 rows make waves of four.
 */
export function planSourcingJudgementWaves(
  batchRowCounts: readonly number[],
): readonly (readonly number[])[] {
  const waves: number[][] = [];
  let current: number[] = [];
  let rows = 0;
  batchRowCounts.forEach((batchRows, batchIndex) => {
    if (
      current.length > 0 &&
      (current.length >= sourcingJudgementWaveMaxBatches ||
        rows + batchRows > sourcingJudgementWaveRowBudget)
    ) {
      waves.push(current);
      current = [];
      rows = 0;
    }
    current.push(batchIndex);
    rows += batchRows;
  });
  if (current.length > 0) waves.push(current);
  return waves;
}

/**
 * The waves of one evaluation from its begin result. A begin output stored by
 * a worker that predates the plan door carries no `batchRowCounts`, so a
 * replay of that run, or any stored value that is not exactly one count of
 * 1 to 25 per batch, plans the batches as full ones: waves of four.
 */
export function planSourcingJudgementWavesForRun(
  batchCount: number,
  batchRowCounts: unknown,
): readonly (readonly number[])[] {
  const stored =
    Array.isArray(batchRowCounts) &&
    batchRowCounts.length === batchCount &&
    batchRowCounts.every(
      (count) => Number.isInteger(count) && count >= 1 && count <= 25,
    )
      ? (batchRowCounts as readonly number[])
      : null;
  return planSourcingJudgementWaves(
    stored ?? Array.from({ length: batchCount }, () => 25),
  );
}
