import { sourcingScoringFailureSubCodes } from "@provena/domain";
import { z } from "zod";

import {
  candidateQuadrantSchema,
  candidateResultSignalsSchema,
  candidateResultsSortSchema,
  sourcingRunResultsSummarySchema,
} from "./candidate-signals.ts";
import {
  sourcingEnrichmentSources,
  sourcingEnrichmentStates,
} from "./sourcing-enrichment.ts";
import { sourcingRunStatusSchema } from "./sourcing-run.ts";
import { sourcingFieldAvailabilitySchema } from "./sourcing.ts";

export const sourcingSurfaceSchemaVersion = 1 as const;

const canonicalText = (maximum: number) =>
  z
    .string()
    .min(1)
    .max(maximum)
    .refine(
      (value) =>
        value === value.trim().normalize("NFC") &&
        !/[\p{Cc}\p{Cs}]/u.test(value),
      "Text must be trim-stable NFC without control or surrogate code points.",
    );

const nullableCanonicalText = (maximum: number) =>
  canonicalText(maximum).nullable();

export const sourcingSurfaceEligibilities = Object.freeze([
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
] as const);

export const sourcingSurfaceEligibilitySchema = z.enum(
  sourcingSurfaceEligibilities,
);

export const sourcingSurfaceExclusionReasons = Object.freeze([
  "company_suppressed",
  "recent_contact_other_role",
  "existing_candidacy",
  "identity_conflict",
] as const);

export const sourcingSurfaceExclusionReasonSchema = z.enum(
  sourcingSurfaceExclusionReasons,
);

export const sourcingSurfaceReviewDispositions = Object.freeze([
  "pending",
  "approved",
  "rejected",
  "skipped",
  "not_reviewable",
] as const);

export const sourcingSurfaceReviewDispositionSchema = z.enum(
  sourcingSurfaceReviewDispositions,
);

export const sourcingSurfaceCurrentReviewabilities = Object.freeze([
  "reviewable",
  "suppressed",
  "not_reviewable",
] as const);

export const sourcingSurfaceCurrentReviewabilitySchema = z.enum(
  sourcingSurfaceCurrentReviewabilities,
);

export const sourcingSurfaceCurrentSuppressionSchema = z
  .object({ suppressionId: z.uuid() })
  .strict()
  .nullable();

export const sourcingSurfaceRecentContactSchema = z
  .object({
    channel: z.enum(["email", "linkedin"]),
    checkedAt: z.iso.datetime({ offset: true }),
    contactSafetyCheckId: z.uuid(),
    expectedStateToken: z.string().regex(/^[0-9a-f]{64}$/u),
    messageId: z.uuid(),
    otherRoleId: z.uuid(),
    sentAt: z.iso.datetime({ offset: true }),
    windowDays: z.literal(90),
  })
  .strict();

export const sourcingSurfaceIdentityConflictSchema = z
  .object({
    displayName: nullableCanonicalText(500),
    id: z.uuid(),
    providerOrdinal: z.number().int().min(0).max(499),
  })
  .strict();

export const sourcingSurfaceResultSchema = z
  .object({
    candidacyId: z.uuid().nullable(),
    currentReviewability: sourcingSurfaceCurrentReviewabilitySchema,
    currentSuppression: sourcingSurfaceCurrentSuppressionSchema,
    display: z
      .object({
        currentCompanyName: nullableCanonicalText(500),
        currentTitle: nullableCanonicalText(500),
        fullName: canonicalText(500),
        headline: nullableCanonicalText(1_000),
        location: nullableCanonicalText(500),
      })
      .strict(),
    eligibility: sourcingSurfaceEligibilitySchema,
    evaluationWorkItemId: z.uuid().nullable(),
    exclusionReason: sourcingSurfaceExclusionReasonSchema.nullable(),
    id: z.uuid(),
    personId: z.uuid(),
    profileSnapshotId: z.uuid(),
    providerRank: z.number().int().positive().max(500).nullable(),
    recentContact: sourcingSurfaceRecentContactSchema.nullable(),
    reviewDisposition: sourcingSurfaceReviewDispositionSchema,
  })
  .strict()
  .superRefine((result, context) => {
    const eligible = result.eligibility === "eligible";
    if (eligible !== (result.candidacyId !== null)) {
      context.addIssue({
        code: "custom",
        message:
          "Eligibility must agree with Candidacy and exclusion evidence.",
        path: ["eligibility"],
      });
    }
    if (eligible !== (result.reviewDisposition !== "not_reviewable")) {
      context.addIssue({
        code: "custom",
        message: "Excluded results must remain not reviewable.",
        path: ["reviewDisposition"],
      });
    }
    if (eligible !== (result.exclusionReason === null)) {
      context.addIssue({
        code: "custom",
        message: "Eligible results cannot retain an exclusion reason.",
        path: ["exclusionReason"],
      });
    }
    if (eligible !== (result.evaluationWorkItemId !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only eligible results can own evaluation work.",
        path: ["evaluationWorkItemId"],
      });
    }
    if (
      result.currentSuppression !== null &&
      result.currentReviewability === "reviewable"
    ) {
      context.addIssue({
        code: "custom",
        message: "A currently suppressed result cannot be reviewable.",
        path: ["currentReviewability"],
      });
    }
    if (
      result.eligibility === "recent_contact" &&
      result.recentContact === null
    ) {
      context.addIssue({
        code: "custom",
        message: "A recent-contact exclusion requires exact message evidence.",
        path: ["recentContact"],
      });
    }
    if (
      (result.currentReviewability === "suppressed") !==
      (result.currentSuppression !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Current suppression and reviewability must agree.",
        path: ["currentSuppression"],
      });
    }
  });

export const sourcingSurfaceSnapshotSchema = z
  .object({
    companyId: z.uuid(),
    identityConflicts: z.array(sourcingSurfaceIdentityConflictSchema).max(500),
    results: z.array(sourcingSurfaceResultSchema).max(500),
    roleId: z.uuid(),
    run: z
      .object({
        id: z.uuid(),
        isLatest: z.boolean(),
        runNumber: z.number().int().positive(),
        source: z.enum([
          "crust_search",
          "candidate_csv",
          "linkedin_url_import",
        ]),
        status: sourcingRunStatusSchema,
      })
      .strict(),
    schemaVersion: z.literal(sourcingSurfaceSchemaVersion),
  })
  .strict()
  .superRefine((snapshot, context) => {
    if (snapshot.identityConflicts.length + snapshot.results.length > 500) {
      context.addIssue({
        code: "custom",
        message:
          "A surface snapshot cannot exceed the bounded provider result set.",
        path: ["identityConflicts"],
      });
    }
    if (
      new Set(snapshot.identityConflicts.map((conflict) => conflict.id))
        .size !== snapshot.identityConflicts.length
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A surface snapshot cannot contain duplicate identity conflicts.",
        path: ["identityConflicts"],
      });
    }
    if (
      new Set(snapshot.results.map((result) => result.id)).size !==
      snapshot.results.length
    ) {
      context.addIssue({
        code: "custom",
        message: "A surface snapshot cannot contain duplicate results.",
        path: ["results"],
      });
    }
  });

export const loadSourcingSurfaceSnapshotRequestSchema = z
  .object({
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

const sourcingReadFieldIdSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(
    /^(?:basic_profile|employment\.(?:current|past)\.\d{1,3}|education\.\d{1,2})\.[a-z][a-z0-9_]*$/u,
  );

const sourcingReadDecimalSchema = z
  .string()
  .regex(/^-?(?:0|[1-9]\d*)(?:\.\d{1,8})?$/u);

export const sourcingRunResultProfileFactSchema = z
  .object({
    availability: sourcingFieldAvailabilitySchema,
    fieldId: sourcingReadFieldIdSchema,
    value: nullableCanonicalText(10_000),
  })
  .strict()
  .superRefine((fact, context) => {
    if (fact.availability !== "present" && fact.value !== null) {
      context.addIssue({
        code: "custom",
        message: "Unavailable profile evidence cannot carry a value.",
        path: ["value"],
      });
    }
  });

export const sourcingRunResultEmploymentSchema = z
  .object({
    companyName: sourcingRunResultProfileFactSchema,
    description: sourcingRunResultProfileFactSchema,
    endDate: sourcingRunResultProfileFactSchema,
    ordinal: z.number().int().min(0).max(149),
    scope: z.enum(["current", "past"]),
    startDate: sourcingRunResultProfileFactSchema,
    title: sourcingRunResultProfileFactSchema,
  })
  .strict();

export const sourcingRunResultEducationSchema = z
  .object({
    degree: sourcingRunResultProfileFactSchema,
    description: sourcingRunResultProfileFactSchema,
    endDate: sourcingRunResultProfileFactSchema,
    fieldOfStudy: sourcingRunResultProfileFactSchema,
    ordinal: z.number().int().min(0).max(49),
    school: sourcingRunResultProfileFactSchema,
    startDate: sourcingRunResultProfileFactSchema,
  })
  .strict();

export const sourcingRunResultProfileSchema = z
  .object({
    collections: z
      .object({
        currentEmploymentTruncated: z.boolean(),
        educationTruncated: z.boolean(),
        pastEmploymentTruncated: z.boolean(),
      })
      .strict(),
    currentEmployment: z.array(sourcingRunResultEmploymentSchema).max(50),
    education: z.array(sourcingRunResultEducationSchema).max(50),
    pastEmployment: z.array(sourcingRunResultEmploymentSchema).max(100),
    photoState: z.enum(["available", "unavailable"]),
    profileSummary: sourcingRunResultProfileFactSchema,
  })
  .strict();

export const sourcingRunResultEvaluationEvidenceSchema = z
  .object({
    fieldId: sourcingReadFieldIdSchema,
    value: nullableCanonicalText(4_000),
  })
  .strict();

export const sourcingRunResultCriterionEvaluationSchema = z
  .object({
    criterionId: canonicalText(64).regex(/^[a-z][a-z0-9_]{0,63}$/u),
    description: canonicalText(1_000),
    effect: z.enum(["penalty", "positive"]),
    evidence: z.array(sourcingRunResultEvaluationEvidenceSchema).max(20),
    explanation: canonicalText(1_000),
    fulfillment: sourcingReadDecimalSchema,
    label: canonicalText(120),
    magnitude: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    outcome: z.enum(["matched", "missed", "not_applicable", "unknown"]),
    scoreContribution: sourcingReadDecimalSchema,
    severity: sourcingReadDecimalSchema,
  })
  .strict();

const sourcingRunResultWorkStatusSchema = z.enum([
  "awaiting_prompt",
  "cancelled",
  "failed",
  "pending",
  "processing",
  "succeeded",
]);

export const sourcingRunResultEvaluationSchema = z.discriminatedUnion(
  "outcome",
  [
    z.object({ outcome: z.literal("not_applicable") }).strict(),
    z
      .object({
        failureCode: nullableCanonicalText(160),
        outcome: z.enum(["failed", "pending"]),
        workGeneration: z.number().int().positive(),
        workItemId: z.uuid(),
        workStatus: sourcingRunResultWorkStatusSchema,
      })
      .strict(),
    z
      .object({
        allPositiveEvidenceUnknown: z.boolean(),
        candidateEvaluationId: z.uuid(),
        createdAt: z.iso.datetime({ offset: true }),
        criteria: z
          .array(sourcingRunResultCriterionEvaluationSchema)
          .min(1)
          .max(20),
        evidenceCoverage: sourcingReadDecimalSchema,
        /** 1 scored Search or import evidence; 2 scored Person Enrich evidence. */
        evidenceStage: z.union([z.literal(1), z.literal(2)]),
        hasLimitedEvidence: z.boolean(),
        manualReviewRequired: z.boolean(),
        /** Policy v2 only; null for policy v1 evaluations. */
        needsEnrichedEvidence: z.boolean().nullable(),
        outcome: z.literal("available"),
        rankingReason: canonicalText(1_000),
        rankingReasonEvidence: z
          .array(sourcingRunResultEvaluationEvidenceSchema)
          .max(20),
        score: sourcingReadDecimalSchema,
        scoringPolicyVersion: z.union([z.literal(1), z.literal(2)]),
        thresholdsVersion: z.literal(1),
        tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
      })
      .strict()
      .superRefine((evaluation, context) => {
        if (
          evaluation.manualReviewRequired !==
            evaluation.allPositiveEvidenceUnknown ||
          (evaluation.allPositiveEvidenceUnknown &&
            !evaluation.hasLimitedEvidence)
        ) {
          context.addIssue({
            code: "custom",
            message: "Manual-review and limited-evidence flags disagree.",
            path: ["manualReviewRequired"],
          });
        }
      }),
  ],
);

const readCountSchema = z.number().int().min(0).max(100_000_000);

export const sourcingRunResultSkillsFactSchema = z
  .object({
    availability: sourcingFieldAvailabilitySchema,
    fieldId: z
      .string()
      .max(160)
      .regex(/^(?:basic_profile|professional_network)\.[a-z][a-z0-9_]*$/u),
    values: z.array(canonicalText(300)).max(500),
  })
  .strict()
  .superRefine((fact, context) => {
    if (fact.availability !== "present" && fact.values.length !== 0) {
      context.addIssue({
        code: "custom",
        message: "Unavailable skills evidence cannot carry values.",
        path: ["values"],
      });
    }
  });

/** Identity-free GitHub totals; repository text never reaches the browser. */
export const sourcingRunResultDevPlatformSchema = z
  .object({
    availability: z.enum(["present", "absent"]),
    lastPushedOn: z.iso.date().nullable(),
    maximumRepositoryStars: readCountSchema.nullable(),
    primaryLanguages: z.array(canonicalText(50)).max(5),
    repositoryCount: readCountSchema.nullable(),
    totalStars: readCountSchema.nullable(),
  })
  .strict()
  .superRefine((devPlatform, context) => {
    if (
      devPlatform.availability === "absent" &&
      (devPlatform.lastPushedOn !== null ||
        devPlatform.maximumRepositoryStars !== null ||
        devPlatform.primaryLanguages.length !== 0 ||
        devPlatform.repositoryCount !== null ||
        devPlatform.totalStars !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Absent GitHub evidence cannot carry values.",
        path: ["availability"],
      });
    }
  });

/** The Stage-2 profile-enrich snapshot projected for display. */
export const sourcingRunResultEnrichedProfileSchema =
  sourcingRunResultProfileSchema
    .extend({
      /** Null when the snapshot never requested GitHub evidence. */
      devPlatform: sourcingRunResultDevPlatformSchema.nullable(),
      skills: sourcingRunResultSkillsFactSchema,
    })
    .strict();

export const sourcingEnrichmentRequestReasons = Object.freeze([
  "available",
  "already_enriched",
  "in_progress",
  "not_eligible",
  "not_latest",
  "policy_unavailable",
  "replacement_exhausted",
  "run_active",
  "suppressed",
] as const);

export const sourcingRunResultEnrichmentStage2Statuses = Object.freeze([
  "not_registered",
  "unavailable",
  "awaiting_prompt",
  "pending",
  "processing",
  "succeeded",
  "failed",
  "cancelled",
] as const);

const enrichmentGenerationSchema = z.union([z.literal(1), z.literal(2)]);
const enrichmentPriceSchema = z.number().int().positive().max(10_000_000);

/** Server-priced request availability; the browser never computes a price. */
export const sourcingRunResultEnrichmentRequestSchema = z
  .object({
    available: z.boolean(),
    generation: enrichmentGenerationSchema.nullable(),
    priceMilliCredits: enrichmentPriceSchema.nullable(),
    reason: z.enum(sourcingEnrichmentRequestReasons),
    scoringReservationMilliUsd: enrichmentPriceSchema.nullable(),
  })
  .strict()
  .superRefine((request, context) => {
    if (request.available !== (request.reason === "available")) {
      context.addIssue({
        code: "custom",
        message: "Request availability must agree with its reason.",
        path: ["reason"],
      });
    }
    if (
      request.available &&
      (request.generation === null ||
        request.priceMilliCredits === null ||
        request.scoringReservationMilliUsd === null)
    ) {
      context.addIssue({
        code: "custom",
        message: "An available request needs its generation and server price.",
        path: ["priceMilliCredits"],
      });
    }
  });

export const sourcingRunResultEnrichmentSchema = z
  .object({
    devPlatformState: z.enum(sourcingEnrichmentStates).nullable(),
    enrichedProfile: sourcingRunResultEnrichedProfileSchema.nullable(),
    generation: enrichmentGenerationSchema.nullable(),
    request: sourcingRunResultEnrichmentRequestSchema,
    source: z.enum(sourcingEnrichmentSources).nullable(),
    /** The closed cause of a failed Stage-2 scoring attempt, when recorded. */
    stage2FailureSubCode: z.enum(sourcingScoringFailureSubCodes).nullable(),
    stage2Status: z.enum(sourcingRunResultEnrichmentStage2Statuses),
    state: z.enum(["not_requested", ...sourcingEnrichmentStates] as const),
  })
  .strict()
  .superRefine((enrichment, context) => {
    const requested = enrichment.state !== "not_requested";
    if (
      requested !== (enrichment.source !== null) ||
      requested !== (enrichment.generation !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Only requested enrichment carries its source and generation.",
        path: ["state"],
      });
    }
    if (
      !requested &&
      (enrichment.devPlatformState !== null ||
        enrichment.stage2Status !== "not_registered")
    ) {
      context.addIssue({
        code: "custom",
        message: "Unrequested enrichment cannot have follow-up work.",
        path: ["stage2Status"],
      });
    }
    if (
      enrichment.stage2FailureSubCode !== null &&
      enrichment.stage2Status !== "failed"
    ) {
      context.addIssue({
        code: "custom",
        message: "Only failed Stage-2 scoring carries a failure sub-code.",
        path: ["stage2FailureSubCode"],
      });
    }
    if (enrichment.enrichedProfile !== null && enrichment.state !== "loaded") {
      context.addIssue({
        code: "custom",
        message: "Only loaded enrichment carries an enriched profile.",
        path: ["enrichedProfile"],
      });
    }
  });

export const sourcingRunResultsCandidateSchema = z
  .object({
    candidacyId: z.uuid().nullable(),
    currentReviewability: sourcingSurfaceCurrentReviewabilitySchema,
    currentSuppression: sourcingSurfaceCurrentSuppressionSchema,
    display: z
      .object({
        currentCompanyName: nullableCanonicalText(500),
        currentTitle: nullableCanonicalText(500),
        fullName: canonicalText(500),
        headline: nullableCanonicalText(1_000),
        location: nullableCanonicalText(500),
      })
      .strict(),
    eligibility: sourcingSurfaceEligibilitySchema,
    /** Stage-2 enrichment state and request availability for this result. */
    enrichment: sourcingRunResultEnrichmentSchema.nullable(),
    evaluation: sourcingRunResultEvaluationSchema,
    exclusionReason: sourcingSurfaceExclusionReasonSchema.nullable(),
    id: z.uuid(),
    kind: z.literal("candidate"),
    personId: z.uuid(),
    profile: sourcingRunResultProfileSchema,
    profileSnapshotId: z.uuid(),
    providerRank: z.number().int().positive().max(500).nullable(),
    quadrant: candidateQuadrantSchema,
    /** A ranked route's relevance tier: retrieval evidence, never profile evidence. */
    retrievalFit: z.enum(["strong", "possible", "weak"]).nullable(),
    recentContact: sourcingSurfaceRecentContactSchema.nullable(),
    reviewDisposition: sourcingSurfaceReviewDispositionSchema,
    signals: candidateResultSignalsSchema.nullable(),
  })
  .strict()
  .superRefine((result, context) => {
    const eligible = result.eligibility === "eligible";
    if (eligible !== (result.candidacyId !== null)) {
      context.addIssue({
        code: "custom",
        message: "Eligibility must agree with the Candidacy identity.",
        path: ["eligibility"],
      });
    }
    if (result.signals !== null && !eligible) {
      context.addIssue({
        code: "custom",
        message: "Only eligible results carry receptivity signals.",
        path: ["signals"],
      });
    }
    if (
      result.quadrant !== "unscored" &&
      (result.signals === null || result.evaluation.outcome !== "available")
    ) {
      context.addIssue({
        code: "custom",
        message: "A quadrant requires both a fit evaluation and signals.",
        path: ["quadrant"],
      });
    }
    if (eligible !== (result.exclusionReason === null)) {
      context.addIssue({
        code: "custom",
        message: "Exclusions require an immutable reason.",
        path: ["exclusionReason"],
      });
    }
    if (
      result.enrichment !== null &&
      (result.enrichment.request.available
        ? !eligible || result.currentSuppression !== null
        : !eligible && result.enrichment.state !== "not_requested")
    ) {
      context.addIssue({
        code: "custom",
        message: "Only an eligible, unsuppressed result can be enriched.",
        path: ["enrichment"],
      });
    }
    if (
      result.evaluation.outcome === "available" &&
      result.evaluation.evidenceStage === 2 &&
      result.enrichment?.state !== "loaded"
    ) {
      context.addIssue({
        code: "custom",
        message: "An enriched evaluation requires loaded enrichment evidence.",
        path: ["evaluation"],
      });
    }
    if (eligible === (result.evaluation.outcome === "not_applicable")) {
      context.addIssue({
        code: "custom",
        message: "Only excluded rows may omit evaluation work.",
        path: ["evaluation"],
      });
    }
    if (
      (result.currentReviewability === "suppressed") !==
      (result.currentSuppression !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Current suppression and reviewability must agree.",
        path: ["currentSuppression"],
      });
    }
  });

export const sourcingRunResultsIdentityConflictSchema = z
  .object({
    displayName: nullableCanonicalText(500),
    id: z.uuid(),
    kind: z.literal("identity_conflict"),
    providerOrdinal: z.number().int().min(0).max(499),
  })
  .strict();

export const sourcingRunResultsRowSchema = z.discriminatedUnion("kind", [
  sourcingRunResultsCandidateSchema,
  sourcingRunResultsIdentityConflictSchema,
]);

export const sourcingRunHistoryItemSchema = z
  .object({
    completedAt: z.iso.datetime({ offset: true }).nullable(),
    completionRevision: z.number().int().nonnegative(),
    createdAt: z.iso.datetime({ offset: true }),
    id: z.uuid(),
    qualifiedCount: z.number().int().nonnegative(),
    requestedBatchSize: z.number().int().positive().max(500),
    returnedCount: z.number().int().nonnegative(),
    runNumber: z.number().int().positive(),
    source: z.enum(["candidate_csv", "crust_search", "linkedin_url_import"]),
    status: sourcingRunStatusSchema,
    tierCounts: z
      .object({
        tier1: z.number().int().nonnegative(),
        tier2: z.number().int().nonnegative(),
        tier3: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const sourcingRunHistorySchema = z
  .object({
    companyId: z.uuid(),
    latestRunId: z.uuid().nullable(),
    roleId: z.uuid(),
    runs: z.array(sourcingRunHistoryItemSchema).max(50),
    schemaVersion: z.literal(1),
    truncated: z.boolean(),
  })
  .strict();

export const sourcingRunResultsPageSchema = z
  .object({
    company: z.object({ id: z.uuid(), name: canonicalText(500) }).strict(),
    page: z
      .object({
        number: z.number().int().positive(),
        size: z.literal(50),
        totalPages: z.number().int().nonnegative(),
        totalRows: z.number().int().nonnegative(),
      })
      .strict(),
    role: z.object({ id: z.uuid(), title: canonicalText(500) }).strict(),
    rows: z.array(sourcingRunResultsRowSchema).max(50),
    run: z
      .object({
        companyBrainVersionId: z.uuid().nullable(),
        completedAt: z.iso.datetime({ offset: true }).nullable(),
        completionRevision: z.number().int().nonnegative(),
        createdAt: z.iso.datetime({ offset: true }),
        failureCode: nullableCanonicalText(160),
        id: z.uuid(),
        isLatest: z.boolean(),
        provenance: z
          .object({
            companyBrainCurrent: z.boolean(),
            roleBrainCurrent: z.boolean(),
            strategyCurrent: z.boolean(),
          })
          .strict(),
        requestedBatchSize: z.number().int().positive().max(500),
        roleBrainVersionId: z.uuid(),
        runNumber: z.number().int().positive(),
        source: z.enum([
          "candidate_csv",
          "crust_search",
          "linkedin_url_import",
        ]),
        startedAt: z.iso.datetime({ offset: true }).nullable(),
        status: sourcingRunStatusSchema,
        strategyVersionId: z.uuid(),
      })
      .strict(),
    schemaVersion: z.literal(1),
    sort: candidateResultsSortSchema,
    summary: sourcingRunResultsSummarySchema,
  })
  .strict()
  .superRefine((page, context) => {
    const expectedPages =
      page.page.totalRows === 0
        ? 0
        : Math.ceil(page.page.totalRows / page.page.size);
    if (page.page.totalPages !== expectedPages) {
      context.addIssue({
        code: "custom",
        message: "Result-page totals do not reconcile.",
        path: ["page", "totalPages"],
      });
    }
    if (new Set(page.rows.map((row) => row.id)).size !== page.rows.length) {
      context.addIssue({
        code: "custom",
        message: "A result page cannot contain duplicate row identities.",
        path: ["rows"],
      });
    }
  });

export const loadSourcingRunHistoryRequestSchema = z
  .object({ roleId: z.uuid() })
  .strict();

export const loadSourcingRunResultsPageRequestSchema = z
  .object({
    page: z.number().int().positive().max(1_000_000),
    roleId: z.uuid(),
    runId: z.uuid().nullable(),
    sort: candidateResultsSortSchema,
  })
  .strict();

export const confirmRecentContactOverrideRequestSchema = z
  .object({
    companyId: z.uuid(),
    contactSafetyCheckId: z.uuid(),
    expectedStateToken: z.string().regex(/^[0-9a-f]{64}$/u),
    idempotencyKey: z.uuid(),
    personId: z.uuid(),
    reason: canonicalText(2_000),
    recentMessageId: z.uuid(),
    resultId: z.uuid(),
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

/** Form input; price and scoring reservation are the server-supplied quote. */
export const requestCandidateEnrichmentRequestSchema = z
  .object({
    expectedPriceMilliCredits: enrichmentPriceSchema,
    expectedScoringReservationMilliUsd: enrichmentPriceSchema,
    idempotencyKey: z.uuid(),
    resultId: z.uuid(),
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

export const requestCandidateEnrichmentFailureOutcomes = Object.freeze([
  "already_enriched",
  "forbidden",
  "idempotency_conflict",
  "in_progress",
  "inactive",
  "not_eligible",
  "not_found",
  "not_latest",
  "policy_unavailable",
  "price_changed",
  "replacement_exhausted",
  "run_active",
  "suppressed",
] as const);

/** Closed answer of `private.request_candidate_enrichment`. */
export const requestCandidateEnrichmentResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        completionRevision: z.number().int().min(1),
        enrichmentWorkItemId: z.uuid(),
        generation: enrichmentGenerationSchema,
        outcome: z.enum(["requested", "replayed"]),
        schemaVersion: z.literal(1),
      })
      .strict(),
    z
      .object({
        outcome: z.enum(requestCandidateEnrichmentFailureOutcomes),
        schemaVersion: z.literal(1),
      })
      .strict(),
  ],
);

export type RequestCandidateEnrichmentRequest = z.output<
  typeof requestCandidateEnrichmentRequestSchema
>;
export type RequestCandidateEnrichmentResult = z.output<
  typeof requestCandidateEnrichmentResultSchema
>;
export type SourcingRunResultDevPlatform = z.output<
  typeof sourcingRunResultDevPlatformSchema
>;
export type SourcingRunResultEnrichedProfile = z.output<
  typeof sourcingRunResultEnrichedProfileSchema
>;
export type SourcingRunResultEnrichment = z.output<
  typeof sourcingRunResultEnrichmentSchema
>;
export type ConfirmRecentContactOverrideRequest = z.output<
  typeof confirmRecentContactOverrideRequestSchema
>;
export type LoadSourcingRunHistoryRequest = z.output<
  typeof loadSourcingRunHistoryRequestSchema
>;
export type LoadSourcingRunResultsPageRequest = z.output<
  typeof loadSourcingRunResultsPageRequestSchema
>;
export type LoadSourcingSurfaceSnapshotRequest = z.output<
  typeof loadSourcingSurfaceSnapshotRequestSchema
>;
export type SourcingSurfaceCurrentReviewability = z.output<
  typeof sourcingSurfaceCurrentReviewabilitySchema
>;
export type SourcingSurfaceCurrentSuppression = z.output<
  typeof sourcingSurfaceCurrentSuppressionSchema
>;
export type SourcingSurfaceEligibility = z.output<
  typeof sourcingSurfaceEligibilitySchema
>;
export type SourcingSurfaceExclusionReason = z.output<
  typeof sourcingSurfaceExclusionReasonSchema
>;
export type SourcingSurfaceIdentityConflict = z.output<
  typeof sourcingSurfaceIdentityConflictSchema
>;
export type SourcingSurfaceResult = z.output<
  typeof sourcingSurfaceResultSchema
>;
export type SourcingSurfaceSnapshot = z.output<
  typeof sourcingSurfaceSnapshotSchema
>;
export type SourcingRunHistory = z.output<typeof sourcingRunHistorySchema>;
export type SourcingRunHistoryItem = z.output<
  typeof sourcingRunHistoryItemSchema
>;
export type SourcingRunResultCriterionEvaluation = z.output<
  typeof sourcingRunResultCriterionEvaluationSchema
>;
export type SourcingRunResultEducation = z.output<
  typeof sourcingRunResultEducationSchema
>;
export type SourcingRunResultEmployment = z.output<
  typeof sourcingRunResultEmploymentSchema
>;
export type SourcingRunResultEvaluation = z.output<
  typeof sourcingRunResultEvaluationSchema
>;
export type SourcingRunResultProfile = z.output<
  typeof sourcingRunResultProfileSchema
>;
export type SourcingRunResultsCandidate = z.output<
  typeof sourcingRunResultsCandidateSchema
>;
export type SourcingRunResultsPage = z.output<
  typeof sourcingRunResultsPageSchema
>;
export type SourcingRunResultsRow = z.output<
  typeof sourcingRunResultsRowSchema
>;
