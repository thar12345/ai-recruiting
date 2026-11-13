import { z } from "zod";

import {
  sourcingSearchSignals,
  sourcingSearchCriterionWeights,
} from "./sourcing-search-spec.ts";
import { sourcingProfileSnapshotSchema } from "./sourcing-profile.ts";
import {
  sourcingChecklistBands,
  sourcingChecklistEvidenceV7Schema,
} from "./sourcing-checklist.ts";

/**
 * F6 (PRO-256). The normalized shape `packages/application/src/sourcing-run-normalizer.ts`
 * produces from one opaque Crustdata `/person/search` row, and
 * `private.persist_sourcing_run_chunk` accepts. Every field here is already
 * an allow-listed V1 projection value -- no contact data, no raw provider
 * envelope -- so this schema is also the boundary the DB layer's `rows jsonb`
 * argument is built from.
 */

/** Failure codes on a persisted run. Dedicated recovery and inactive-Role or
 * inactive-requester settlement paths write their own codes outside
 * `private.fail_sourcing_run`. */
export const sourcingRunFailureCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_invalid_request",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_invalid",
  "sourcing_search_outcome_unknown",
  "sourcing_run_spec_invalid",
  "sourcing_scoring_incomplete",
  "role_inactive",
  "requester_inactive",
  "workflow_retries_exhausted",
] as const;

export type SourcingRunFailureCode = (typeof sourcingRunFailureCodes)[number];

/** The codes `private.fail_sourcing_run` itself accepts. */
export const sourcingRunFailFunctionCodes = sourcingRunFailureCodes.filter(
  (code) =>
    code !== "workflow_retries_exhausted" &&
    code !== "role_inactive" &&
    code !== "requester_inactive" &&
    code !== "sourcing_scoring_incomplete",
);

export type SourcingRunFailFunctionCode =
  (typeof sourcingRunFailFunctionCodes)[number];

export const sourcingRunStatuses = [
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
  "cancelled",
] as const;

export type SourcingRunStatus = (typeof sourcingRunStatuses)[number];

/** The exact five sizes `request_sourcing_run` accepts. */
export const sourcingRunBatchSizes = [100, 200, 300, 400, 500] as const;

export type SourcingRunBatchSize = (typeof sourcingRunBatchSizes)[number];

export const sourcingRunBatchSizeSchema = z.union(
  sourcingRunBatchSizes.map((size) => z.literal(size)),
);

/**
 * S2 (PRO-301). A checklist run's "matches to find" target: `execute-sourcing-
 * scan-v1` scans provider pages, evaluating each as it arrives, until it
 * reaches this many banded matches, exhausts the provider's pool, or hits the
 * page or credit cap below. A legacy (non-checklist) version keeps the single
 * bounded `batchSize` request above untouched.
 */
export const sourcingRunRequestedMatchCounts = [25, 50, 100, 200] as const;

export type SourcingRunRequestedMatchCount =
  (typeof sourcingRunRequestedMatchCounts)[number];

export const sourcingRunRequestedMatchCountSchema = z.union(
  sourcingRunRequestedMatchCounts.map((count) => z.literal(count)),
);

/** The fixed page size a checklist scan requests per provider page. */
export const sourcingRunScanPageSize = 100 as const;

/** The default credit cap for a checklist scan, in milli-credits: 250
 * credits (PRO-320; 100 from PRO-315, 30 before). Forty pages of people search
 * cost about 120 of it at 0.03 credits a result; the rest is for company
 * facts. */
export const sourcingRunDefaultCreditCapMilli = 250_000 as const;

export const sourcingRunMinimumCreditCapMilli = 1_000 as const;
export const sourcingRunMaximumCreditCapMilli = 1_000_000 as const;

/** An Exa run is capped in dollars, in micro-dollars (PRO-481): $2.50 by
 * default, $10 at most, and $0.10 at least so one 100-result query always
 * fits. `private.request_sourcing_run` enforces the same range. */
export const sourcingRunDefaultCostCapMicroUsd = 2_500_000 as const;
export const sourcingRunMinimumCostCapMicroUsd = 100_000 as const;
export const sourcingRunMaximumCostCapMicroUsd = 10_000_000 as const;

/** The most query variants one Exa run may issue; each variant is one page. */
export const sourcingRunQueryVariantCap = 25 as const;

/** Refusals only an Exa run request can get: the approved version carries no
 * query plan, or a Find more request names a run whose plan has no variant
 * left to issue. */
export const sourcingRunRequestRefusalCodes = Object.freeze([
  "plan_missing",
  "plan_exhausted",
] as const);

export type SourcingRunRequestRefusalCode =
  (typeof sourcingRunRequestRefusalCodes)[number];

/** Why a checklist scan stopped issuing pages. `failed` covers a provider
 * failure or an ambiguous page -- `sourcing_runs.failure_code` names it.
 * PRO-462: `import_complete` ends a LinkedIn import run, which has no pages --
 * it stops when every one of its URLs has settled. */
export const sourcingScanStopReasons = [
  "target_reached",
  "pool_exhausted",
  "credit_cap",
  "page_cap",
  "import_complete",
  "failed",
] as const;

export type SourcingScanStopReason = (typeof sourcingScanStopReasons)[number];

/**
 * S5a (PRO-303). A checklist run's place in its own lineage: `continuation`
 * ("Find N more" -- resumes the lineage's stored provider cursor into a
 * child run) or `rescore` (a tuning edit re-checks every row the lineage has
 * already scanned from stored profile snapshots, spending nothing). `null`
 * (not part of this union) means the run is its own lineage root.
 */
export const sourcingRunLineageKinds = ["continuation", "rescore"] as const;

export type SourcingRunLineageKind = (typeof sourcingRunLineageKinds)[number];

/** Why `load_sourcing_workspace`'s `findMore` hint is unavailable on the
 * lineage tip. A best-effort read; the request door's own checks are
 * authoritative, in particular for `pool_changed`. */
export const sourcingRunFindMoreUnavailableReasons = [
  "not_completed",
  "pool_exhausted",
  "no_cursor",
  "not_approved",
  "pool_changed_possible",
] as const;

export type SourcingRunFindMoreUnavailableReason =
  (typeof sourcingRunFindMoreUnavailableReasons)[number];

/** One requirement's independent pass count across every scanned row on a
 * checklist run so far (D3: never a cumulative funnel). `id` mirrors a
 * requirement's own bounded, hyphenated slug id. */
export const sourcingRunRequirementPassCountSchema = z
  .object({
    id: z.string().min(1).max(64),
    passedCount: z.number().int().min(0),
  })
  .strict();

export type SourcingRunRequirementPassCount = z.infer<
  typeof sourcingRunRequirementPassCountSchema
>;

/** Closed controls for the persisted Sourcing results read. */
export const sourcingResultsPageSizes = [25, 50, 100] as const;
export const sourcingResultsPageSizeSchema = z.union(
  sourcingResultsPageSizes.map((size) => z.literal(size)),
);
export type SourcingResultsPageSize = z.infer<
  typeof sourcingResultsPageSizeSchema
>;

export const sourcingResultsTierFilters = [
  "all",
  "1",
  "2",
  "3",
  "not_fully_scored",
] as const;
export const sourcingResultsTierFilterSchema = z.enum(
  sourcingResultsTierFilters,
);
export type SourcingResultsTierFilter = z.infer<
  typeof sourcingResultsTierFilterSchema
>;

export const sourcingResultsScoreFilters = [
  "all",
  "80_plus",
  "50_to_80",
  "below_50",
] as const;
export const sourcingResultsScoreFilterSchema = z.enum(
  sourcingResultsScoreFilters,
);
export type SourcingResultsScoreFilter = z.infer<
  typeof sourcingResultsScoreFilterSchema
>;

/** S1 (PRO-300): a checklist run's Match/Near-miss filter, mirroring the tier
 * and score filters above. `private.load_sourcing_run_results_filtered_page`
 * refuses a request that sets both this and `tier` away from "all" at once,
 * since a legacy run's tier and a checklist run's band are two different
 * runs' own vocabulary. */
export const sourcingResultsBandFilters = [
  "all",
  "match",
  "near_miss",
] as const;
export const sourcingResultsBandFilterSchema = z.enum(
  sourcingResultsBandFilters,
);
export type SourcingResultsBandFilter = z.infer<
  typeof sourcingResultsBandFilterSchema
>;

/** PRO-329 (D7): the Decision filter over a run's review disposition,
 * applied in SQL before pagination. "undecided" is a stored `pending` or
 * `skipped` disposition (D4: a skipped row reads as undecided). */
export const sourcingResultsReviewFilters = [
  "all",
  "undecided",
  "approved",
  "rejected",
] as const;
export const sourcingResultsReviewFilterSchema = z.enum(
  sourcingResultsReviewFilters,
);
export type SourcingResultsReviewFilter = z.infer<
  typeof sourcingResultsReviewFilterSchema
>;

/** `linkedin.com/in/<slug>` canonicalized with the `https://www.` scheme this
 * feature stores, mirroring `normalizeSuppressionLinkedInUrl`'s own slug
 * character set (`packages/domain/src/company-suppression.ts`). */
export const sourcingRunLinkedInUrlPattern =
  /^https:\/\/www\.linkedin\.com\/in\/[\p{L}\p{N}_-]{1,200}$/u;

const sha256HexPattern = /^[0-9a-f]{64}$/u;

/**
 * A provider row already accepted by the normalizer: bounded, allow-listed,
 * and carrying at least one identity. `profileJson` is the snapshot's stored
 * evidence -- the V1 allow-list projection, never the raw provider envelope --
 * and `contentChecksum` is its sha256 over that canonical JSON.
 */
export const sourcingRunNormalizedRowSchema = z
  .object({
    contentChecksum: z.string().regex(sha256HexPattern),
    currentCompanyName: z.string().trim().min(1).max(300).nullable(),
    currentTitle: z.string().trim().min(1).max(300).nullable(),
    firstName: z.string().trim().min(1).max(150).nullable(),
    fullName: z.string().trim().min(1).max(300),
    headline: z.string().trim().min(1).max(500).nullable(),
    lastName: z.string().trim().min(1).max(150).nullable(),
    linkedinUrl: z.string().regex(sourcingRunLinkedInUrlPattern).nullable(),
    photoUrl: z.url().max(2048).nullable(),
    profileJson: sourcingProfileSnapshotSchema,
    providerPersonId: z.string().trim().min(1).max(200).nullable(),
    providerRank: z.number().int().positive(),
  })
  .strict()
  .refine((row) => row.providerPersonId !== null || row.linkedinUrl !== null, {
    message: "A normalized sourcing run row needs at least one identity.",
  });

export type SourcingRunNormalizedRow = z.infer<
  typeof sourcingRunNormalizedRowSchema
>;

/** Why a raw provider row never became a normalized one. Purely
 * observational -- the run's own counts, not a stored per-row reason. */
export const sourcingRunRowQuarantineReasons = [
  "invalid_row_shape",
  "missing_identity",
  "invalid_identity",
  "invalid_profile",
  "duplicate_identity",
] as const;

export type SourcingRunRowQuarantineReason =
  (typeof sourcingRunRowQuarantineReasons)[number];

/** A run result row's eligibility, as `persist_sourcing_run_chunk` records it.
 * S6 (PRO-305): `awaiting_judgement` is a checklist survivor of a version
 * with any judgement criterion, staged with no Candidacy until the judge
 * worker resolves it -- never a legacy row's own eligibility. */
export const sourcingRunResultEligibilities = [
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
  "awaiting_judgement",
] as const;

export type SourcingRunResultEligibility =
  (typeof sourcingRunResultEligibilities)[number];

/**
 * F7 (PRO-257). `packages/application/src/sourcing-signal-scorer.ts` is the
 * one pure, deterministic producer of this shape; this schema is what the
 * database's `signal_scores_json` column stores and the read path validates
 * on the way back out, so the two never drift.
 */
export const sourcingSignalScoreStatuses = [
  "scored",
  "unknown",
  "not_scorable",
] as const;

export type SourcingSignalScoreStatus =
  (typeof sourcingSignalScoreStatuses)[number];

export const sourcingSignalTrajectoryLabels = [
  "fast",
  "steady",
  "flat",
  "unknown",
] as const;

export type SourcingSignalTrajectoryLabel =
  (typeof sourcingSignalTrajectoryLabels)[number];

export const sourcingSignalCriterionScoreSchema = z
  .object({
    fulfilment: z.number().min(0).max(1),
    key: z.string().min(1),
    signal: z.enum(sourcingSearchSignals),
    status: z.enum(sourcingSignalScoreStatuses),
    weight: z.enum(sourcingSearchCriterionWeights),
  })
  .strict();

export type SourcingSignalCriterionScore = z.infer<
  typeof sourcingSignalCriterionScoreSchema
>;

export const sourcingSignalScoreFactsSchema = z
  .object({
    tenure: z
      .object({
        averageMonths: z.number().int().min(0).nullable(),
        currentMonths: z.number().int().min(0).nullable(),
        employers: z.number().int().min(0),
      })
      .strict(),
    trajectory: z
      .object({
        label: z.enum(sourcingSignalTrajectoryLabels),
        promotions: z.number().int().min(0),
        spanMonths: z.number().int().min(0).nullable(),
      })
      .strict(),
  })
  .strict();

export type SourcingSignalScoreFacts = z.infer<
  typeof sourcingSignalScoreFactsSchema
>;

export const sourcingSignalScoresSchema = z
  .object({
    criteria: z.array(sourcingSignalCriterionScoreSchema),
    facts: sourcingSignalScoreFactsSchema,
    judgementPending: z.number().int().min(0),
    schemaVersion: z.literal(1),
  })
  .strict();

export type SourcingSignalScores = z.infer<typeof sourcingSignalScoresSchema>;

/**
 * A normalized row after `scoreSourcingRunRows` has run: the same identity
 * and profile evidence `sourcingRunNormalizedRowSchema` describes, plus the
 * three columns `persist_sourcing_run_chunk` now writes alongside it.
 * `matchScore` is null exactly when no ranking criterion was scorable;
 * `matchRank` is always assigned (a dense rank over the whole batch, falling
 * back to provider order when nothing was scored, so an unranked run's order
 * is unchanged).
 */
/**
 * S1 (PRO-300): a checklist run's row carries a `band` and its evidence
 * alongside the same signal-score facts a legacy run always has (the
 * checklist evaluator's preference score reuses the scorer's blend, so
 * `signalScores` is populated either way). `band === null` is a legacy row;
 * `band === "hidden"` is a checklist row the evaluator filtered, which never
 * gets a rank.
 */
export const sourcingRunScoredRowSchema = z
  .object({
    band: z.enum(sourcingChecklistBands).nullable(),
    checklistEvidence: sourcingChecklistEvidenceV7Schema.nullable(),
    contentChecksum: z.string().regex(sha256HexPattern),
    currentCompanyName: z.string().trim().min(1).max(300).nullable(),
    currentTitle: z.string().trim().min(1).max(300).nullable(),
    firstName: z.string().trim().min(1).max(150).nullable(),
    fullName: z.string().trim().min(1).max(300),
    headline: z.string().trim().min(1).max(500).nullable(),
    lastName: z.string().trim().min(1).max(150).nullable(),
    linkedinUrl: z.string().regex(sourcingRunLinkedInUrlPattern).nullable(),
    matchRank: z.number().int().positive().nullable(),
    matchScore: z.number().min(0).max(100).nullable(),
    photoUrl: z.url().max(2048).nullable(),
    profileJson: sourcingProfileSnapshotSchema,
    providerPersonId: z.string().trim().min(1).max(200).nullable(),
    providerRank: z.number().int().positive(),
    signalScores: sourcingSignalScoresSchema,
  })
  .strict()
  .refine((row) => row.providerPersonId !== null || row.linkedinUrl !== null, {
    message: "A normalized sourcing run row needs at least one identity.",
  })
  .refine((row) => (row.band === "hidden") === (row.matchRank === null), {
    message:
      'A "hidden" row has no match rank, and only a "hidden" row has none.',
  })
  .refine((row) => (row.band === null) === (row.checklistEvidence === null), {
    message:
      "A legacy row (band null) carries no checklist evidence, and a checklist row always does.",
  });

export type SourcingRunScoredRow = z.infer<typeof sourcingRunScoredRowSchema>;
