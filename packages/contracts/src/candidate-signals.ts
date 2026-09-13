import {
  candidateQuadrants,
  candidateResultsSorts,
  candidateSignalFlagKeys,
  candidateSignalMeasureKeys,
  candidateSignalOutcomes,
  candidateSignalPolicyV1,
  candidateSignalPolicyV2,
  candidateSignalsSchemaVersion,
  reviewedCandidateSignalPolicies,
  reviewedCandidateSignalPolicy,
  strategyRouteKindsV3,
  strategyRouteMaximumCountV3,
  type CandidateSignalFlagKey,
  type CandidateSignalMeasureKey,
} from "@provena/domain";
import { z } from "zod";

import { sourcingRunRouteEmptyPoolCauses } from "./strategy-company-cohort.ts";

export {
  candidateQuadrants,
  candidateResultsSorts,
  candidateSignalFlagKeys,
  candidateSignalMeasureKeys,
  candidateSignalOutcomes,
  candidateSignalPolicyV1,
  candidateSignalPolicyV2,
  candidateSignalsSchemaVersion,
  reviewedCandidateSignalPolicies,
  reviewedCandidateSignalPolicy,
};

const uuid = z.uuid();
const checksum = z.string().regex(/^[0-9a-f]{64}$/u);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const integer = z.number().int().min(-1_000_000).max(1_000_000);
const isoDate = z.iso.date();
const policyIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,127}$/u);

export const candidateSignalOutcomeSchema = z.enum(candidateSignalOutcomes);
export const candidateQuadrantSchema = z.enum(candidateQuadrants);
export const candidateResultsSortSchema = z.enum(candidateResultsSorts);

function exactKeyObject<K extends string, T extends z.ZodType>(
  keys: readonly K[],
  value: T,
) {
  return z
    .object(Object.fromEntries(keys.map((key) => [key, value])) as Record<K, T>)
    .strict();
}

export const candidateSignalFlagsSchema = exactKeyObject<
  CandidateSignalFlagKey,
  typeof candidateSignalOutcomeSchema
>(candidateSignalFlagKeys, candidateSignalOutcomeSchema);

const monthSpanSchema = z
  .object({
    maximumMonths: z.number().int().min(0).max(12_000),
    minimumMonths: z.number().int().min(0).max(12_000),
  })
  .strict()
  .refine((span) => span.minimumMonths <= span.maximumMonths);

export const candidateSignalMeasuresSchema = exactKeyObject<
  CandidateSignalMeasureKey,
  z.ZodNullable<typeof monthSpanSchema>
>(candidateSignalMeasureKeys, monthSpanSchema.nullable());

/** The immutable JSON stored in `app.candidate_signal_evaluations.signals_json`. */
export const candidateSignalsJsonSchema = z
  .object({
    flags: candidateSignalFlagsSchema,
    measures: candidateSignalMeasuresSchema,
    schemaVersion: z.literal(candidateSignalsSchemaVersion),
  })
  .strict();

/** Which optional inputs the computation actually had; never person data. */
export const candidateSignalInputsSchema = z
  .object({
    companyEvents: z.enum(["loaded", "unavailable"]),
    employerFacts: z.enum(["loaded", "incomplete", "not_requested"]),
    retrievalFlags: z.enum(["loaded", "incomplete", "not_requested"]),
    schemaVersion: z.literal(1),
  })
  .strict();

export const candidateSignalPolicyContentSchema = z
  .object({
    baselineScore: integer,
    quadrant: z
      .object({
        likelyToMoveMinimumScore: integer,
        strongFitTiers: z
          .array(z.union([z.literal(1), z.literal(2), z.literal(3)]))
          .min(1)
          .max(3)
          .readonly(),
      })
      .strict(),
    schemaVersion: z.literal(1),
    scoreMaximum: integer,
    scoreMinimum: integer,
    thresholds: z
      .object({
        bigCompanyMinimumHeadcount: integer,
        fullyVestedMinimumMonths: integer,
        headcountDecline6mMaximumBp: integer,
        layoffEventMaximumDays: integer,
        nextRoundTriggerMaximumDays: integer,
        postCliffMaximumMonths: integer,
        postCliffMinimumMonths: integer,
        preCliffMonthsBelow: integer,
        profileUpdatedMaximumDays: integer,
        recentlyLeftMaximumDays: integer,
        recentlyStartedMonthsBelow: integer,
        staleFundingMinimumMonths: integer,
        titleStagnationMinimumMonths: integer,
      })
      .strict(),
    weights: exactKeyObject<CandidateSignalFlagKey, typeof integer>(
      candidateSignalFlagKeys,
      integer,
    ),
  })
  .strict();

/** Row-level receptivity on the protected results page. */
export const candidateResultSignalsSchema = z
  .object({
    flags: candidateSignalFlagsSchema,
    inputs: candidateSignalInputsSchema,
    measures: candidateSignalMeasuresSchema,
    policyId: policyIdSchema,
    receptivityScore: z.number().int().min(0).max(100),
    signalCoverageBp: z.number().int().min(0).max(10_000),
  })
  .strict();

/** Why a route allocation gave a route's whole share to the other routes. */
export const sourcingRunRouteReleaseReasons = [
  "released_empty_cohort",
  "released_empty_pool",
] as const;

const sourcingRunRouteReleaseSchema = z
  .object({
    /** The cohort condition's own count, present when it settled. */
    cohortPoolTotal: count.nullable(),
    /** The narrowed person pool that was counted, or null when no company matched. */
    personPoolTotal: count.nullable(),
    reason: z.enum(sourcingRunRouteReleaseReasons),
    /** Why a counted cohort's narrowed pool was too small for a route. */
    zeroCountCause: z.enum(sourcingRunRouteEmptyPoolCauses).nullable(),
  })
  .strict()
  .refine(
    (release) =>
      (release.reason === "released_empty_cohort") ===
        (release.personPoolTotal === null) &&
      (release.cohortPoolTotal === null) ===
        (release.zeroCountCause === null) &&
      (release.zeroCountCause === null ||
        release.reason === "released_empty_pool"),
  );

/** One retrieval route's own provider pool, from its selected receipt. */
export const sourcingRunRoutePoolSchema = z
  .object({
    /**
     * The pool estimate pinned when the Run was requested. A company cohort
     * route's estimate counts its person template before the cohort narrows
     * it, so it is an upper bound.
     */
    estimatedTotalCount: count.nullable(),
    intent: z.string().min(1).max(320).nullable(),
    kind: z.enum(strategyRouteKindsV3),
    ordinal: z.number().int().min(0),
    /** A released route searched no one: it counts its narrowed pool, or zero. */
    release: sourcingRunRouteReleaseSchema.nullable(),
    totalCount: count.nullable(),
  })
  .strict()
  .refine(
    (pool) =>
      pool.release === null ||
      pool.totalCount === (pool.release.personPoolTotal ?? 0),
    { message: "A released route counts its narrowed pool or zero." },
  );

const evidenceCoverageSchema = z.string().regex(/^(?:0\.\d{4}|1\.0000)$/u);

export const sourcingRunResultsSummarySchema = z
  .object({
    /**
     * The sum of every route's pool, present only when each route reported
     * one. A profile can match several routes, so it is not a distinct count.
     */
    aggregatePoolSize: count.nullable(),
    candidateCount: count,
    /** Results with a loaded Person Enrich profile, scored or not. */
    enrichedProfileCount: count,
    evaluatedCount: count,
    medianSignalCoverageBp: z.number().int().min(0).max(10_000).nullable(),
    needsEnrichedEvidenceCount: count,
    quadrantCounts: exactKeyObject(candidateQuadrants, count),
    /** Empty for a Run without Search routes, such as a candidate import. */
    routePools: z
      .array(sourcingRunRoutePoolSchema)
      .max(strategyRouteMaximumCountV3)
      .refine((pools) => pools.every((pool, index) => pool.ordinal === index), {
        message: "Route pool ordinals must be contiguous from zero.",
      }),
    signalsComputedCount: count,
    /** Median coverage of the Search-evidence evaluation of every scored result. */
    stage1MedianEvidenceCoverage: evidenceCoverageSchema.nullable(),
    /** Median coverage of the enriched-evidence evaluations only. */
    stage2MedianEvidenceCoverage: evidenceCoverageSchema.nullable(),
    /** Results whose accepted evaluation is Stage 2, on enriched evidence. */
    stage2ScoredCount: count,
  })
  .strict()
  .refine(
    (summary) =>
      summary.evaluatedCount <= summary.candidateCount &&
      summary.enrichedProfileCount <= summary.candidateCount &&
      summary.stage2ScoredCount <= summary.evaluatedCount &&
      summary.stage2ScoredCount <= summary.enrichedProfileCount &&
      summary.signalsComputedCount <= summary.candidateCount &&
      summary.needsEnrichedEvidenceCount <= summary.evaluatedCount &&
      (summary.evaluatedCount === 0) ===
        (summary.stage1MedianEvidenceCoverage === null) &&
      (summary.stage2ScoredCount === 0) ===
        (summary.stage2MedianEvidenceCoverage === null) &&
      (summary.signalsComputedCount === 0) ===
        (summary.medianSignalCoverageBp === null),
  )
  .refine(
    (summary) =>
      summary.aggregatePoolSize ===
      (summary.routePools.length > 0 &&
      summary.routePools.every((pool) => pool.totalCount !== null)
        ? summary.routePools.reduce(
            (total, pool) => total + (pool.totalCount ?? 0),
            0,
          )
        : null),
    {
      message:
        "The aggregate pool is the sum of reported route pools, or unavailable.",
    },
  );

const evidenceValueSchema = z
  .object({
    availability: z.enum([
      "present",
      "absent",
      "not_entitled",
      "not_requested",
      "unsupported",
    ]),
    sourceFieldId: z.string().min(1).max(160),
    truncation: z.unknown(),
    value: z.unknown(),
  })
  .strict();

// Null marks a field the stored snapshot schema does not carry (for example
// company status on a version-1 snapshot); signals read it as unknown.
const signalEmploymentShape = {
  companyHeadcount: evidenceValueSchema.nullable(),
  companyName: evidenceValueSchema.nullable(),
  companyProviderId: evidenceValueSchema.nullable(),
  companyStatus: evidenceValueSchema.nullable(),
  endDate: evidenceValueSchema.nullable(),
  ordinal: z.number().int().min(0).max(999),
  startDate: evidenceValueSchema.nullable(),
  title: evidenceValueSchema.nullable(),
};

/** The bounded professional projection signals read; no names, photos or URLs. */
export const candidateSignalProfileSchema = z
  .object({
    collectionEvidence: z
      .object({
        currentEmployment: z.object({ truncated: z.boolean() }).strict(),
        pastEmployment: z.object({ truncated: z.boolean() }).strict(),
      })
      .strict(),
    currentEmployment: z
      .array(
        z
          .object({ ...signalEmploymentShape, scope: z.literal("current") })
          .strict(),
      )
      .max(50),
    pastEmployment: z
      .array(
        z
          .object({ ...signalEmploymentShape, scope: z.literal("past") })
          .strict(),
      )
      .max(100),
    profileUpdatedAt: evidenceValueSchema.nullable(),
    schemaVersion: z.union([z.literal(1), z.literal(2)]),
  })
  .strict();

export const candidateEmployerFactSchema = z
  .object({
    acquisitionStatus: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_]{0,79}$/u)
      .nullable(),
    headcountGrowth6mBp: z
      .number()
      .int()
      .min(-10_000)
      .max(1_000_000)
      .nullable(),
    headcountTotal: count.nullable(),
    lastFundraiseOn: isoDate.nullable(),
    providerCompanyId: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  })
  .strict();

export const candidateCompanyEventSchema = z
  .object({
    eventDate: isoDate,
    kind: z.enum(["layoff", "shutdown", "acquisition", "hiring_freeze", "rto"]),
    normalizedCompanyName: z.string().min(1).max(300),
    providerCompanyId: z
      .number()
      .int()
      .min(1)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
  })
  .strict();

export const candidateSignalInputItemSchema = z
  .object({
    companyEvents: z.array(candidateCompanyEventSchema).max(500).nullable(),
    employerFacts: z.array(candidateEmployerFactSchema).max(150).nullable(),
    profile: candidateSignalProfileSchema,
    profileSnapshotId: uuid,
    resultId: uuid,
    retrievalFlags: z
      .object({
        openToWork: z.boolean().nullable(),
        recentlyChangedJobs: z.boolean().nullable(),
      })
      .strict(),
  })
  .strict();

export const candidateSignalMaximumChunkRows = 50 as const;

export const loadCandidateSignalInputsResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        asOfDateUtc: isoDate,
        companyEvents: z.enum(["loaded", "unavailable"]),
        employerFacts: z.enum(["loaded", "incomplete", "not_requested"]),
        generation: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        items: z
          .array(candidateSignalInputItemSchema)
          .max(candidateSignalMaximumChunkRows),
        nextAfterResultId: uuid.nullable(),
        outcome: z.literal("ready"),
        policy: z
          .object({
            checksum,
            content: candidateSignalPolicyContentSchema,
            id: policyIdSchema,
            versionNumber: z.number().int().min(1),
          })
          .strict(),
        retrievalFlags: z.enum(["loaded", "incomplete", "not_requested"]),
        roleTitle: z.string().min(1).max(500),
        schemaVersion: z.literal(1),
        sourcingRunId: uuid,
      })
      .strict(),
    z
      .object({
        // Signals compute once, after the Run generation's employer facts settle.
        outcome: z.enum([
          "not_found",
          "stale",
          "inactive",
          "policy_unavailable",
          "employer_facts_pending",
        ]),
        schemaVersion: z.literal(1),
      })
      .strict(),
  ],
);

export const candidateSignalEvaluationSettlementSchema = z
  .object({
    inputs: candidateSignalInputsSchema,
    profileSnapshotId: uuid,
    receptivityScore: z.number().int().min(0).max(100),
    resultId: uuid,
    signalCoverageBp: z.number().int().min(0).max(10_000),
    signals: candidateSignalsJsonSchema,
  })
  .strict();

export const settleCandidateSignalEvaluationsCommandSchema = z
  .object({
    correlationId: uuid,
    evaluations: z
      .array(candidateSignalEvaluationSettlementSchema)
      .min(1)
      .max(candidateSignalMaximumChunkRows),
    expectedGeneration: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    policyChecksum: checksum,
    policyId: policyIdSchema,
    schemaVersion: z.literal(1),
    sourcingRunId: uuid,
  })
  .strict();

export const settleCandidateSignalEvaluationsResultSchema =
  z.discriminatedUnion("outcome", [
    z
      .object({
        insertedCount: count,
        outcome: z.literal("settled"),
        replayedCount: count,
        schemaVersion: z.literal(1),
        skippedCount: count,
      })
      .strict(),
    z
      .object({
        outcome: z.enum([
          "invalid_input",
          "inactive",
          "not_found",
          "policy_unavailable",
          "stale",
        ]),
        schemaVersion: z.literal(1),
      })
      .strict(),
  ]);

export type CandidateCompanyEventInput = z.output<
  typeof candidateCompanyEventSchema
>;
export type CandidateEmployerFactInput = z.output<
  typeof candidateEmployerFactSchema
>;
export type CandidateResultSignals = z.output<
  typeof candidateResultSignalsSchema
>;
export type CandidateSignalEvaluationSettlement = z.output<
  typeof candidateSignalEvaluationSettlementSchema
>;
export type CandidateSignalInputItem = z.output<
  typeof candidateSignalInputItemSchema
>;
export type CandidateSignalInputs = z.output<
  typeof candidateSignalInputsSchema
>;
export type CandidateSignalsJson = z.output<typeof candidateSignalsJsonSchema>;
export type LoadCandidateSignalInputsResult = z.output<
  typeof loadCandidateSignalInputsResultSchema
>;
export type SettleCandidateSignalEvaluationsCommand = z.output<
  typeof settleCandidateSignalEvaluationsCommandSchema
>;
export type SettleCandidateSignalEvaluationsResult = z.output<
  typeof settleCandidateSignalEvaluationsResultSchema
>;
export type SourcingRunResultsSummary = z.output<
  typeof sourcingRunResultsSummarySchema
>;
