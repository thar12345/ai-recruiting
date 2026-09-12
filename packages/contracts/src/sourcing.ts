import { z } from "zod";

import { sourcingDevPlatformEvidenceValueSchema } from "./sourcing-enrichment.ts";
import { strategyCrustdataWireFilterSchemaV3 } from "./strategy-crustdata.ts";

export const sourcingContractVersion = 1 as const;
export const sourcingProfileSchemaVersion = 1 as const;
export const sourcingProfileSchemaVersionV2 = 2 as const;
export const sourcingScoringPolicyVersion = 1 as const;
export const sourcingScoringPolicyVersionV2 = 2 as const;
export const sourcingThresholdsVersion = 1 as const;

export const sourcingFieldAvailabilities = [
  "present",
  "absent",
  "not_entitled",
  "not_requested",
  "unsupported",
] as const;

export const sourcingFieldAvailabilitySchema = z.enum(
  sourcingFieldAvailabilities,
);

export const sourcingEvidenceScopes = [
  "search",
  "profile_enrich",
  "import",
] as const;

export const sourcingEvidenceScopeSchema = z.enum(sourcingEvidenceScopes);

export const sourcingRunPolicyV1 = Object.freeze({
  source: "crust_search",
  requestedBatchSize: Object.freeze({
    default: 300,
    minimum: 100,
    maximum: 500,
  }),
  retrieval: Object.freeze({
    indexedSearchRequests: 1,
    automaticCursorRequests: 0,
    automaticBackfillRequests: 0,
    responseBytesMaximum: 20 * 1024 * 1024,
    receiptIngestionChunkSize: 50,
  }),
  exclusions: Object.freeze({
    provenaIdentityMaximum: 5_000,
    serializedRequestBytesMaximum: 256 * 1024,
    overflowOutcome: "exclusion_capacity_reached",
    excludeByName: false,
    providerMaximum: "requires_fresh_capability_evidence",
  }),
  searchCost: Object.freeze({
    milliCreditsPerReturnedProfile: 30,
    initialReservedMilliCreditsPerRequestedProfile: 30,
    automaticReplacementRequests: 0,
    memberAuthorizedReplacementRequestsMaximum: 1,
  }),
  completion: Object.freeze({
    cleanTerminalStatus: "completed",
    retainedPartialStatus: "partially_completed",
    closePartialAsStatus: "failed",
    closePartialFailureCode: "partial_results_retained",
    cancellationStatus: "cancelled",
  }),
  qualifiedTiers: Object.freeze([1, 2] as const),
  expansionQualifiedCountThreshold: 20,
  recentContactWindowDays: 90,
} as const);

export const sourcingScoringPolicyV1 = Object.freeze({
  scoreMinimum: 0,
  scoreMaximum: 100,
  decimalPlaces: 4,
  positiveMagnitudeWeights: Object.freeze({ 1: 1, 2: 2, 3: 3 }),
  penaltyMaximumPoints: Object.freeze({ 1: 10, 2: 25, 3: 50 }),
  denominator: "sum_all_positive_magnitude_weights",
  unknownPositiveContribution: 0,
  unknownPenaltyDeduction: 0,
  notApplicablePositiveContribution: 0,
  thresholds: Object.freeze({ tier1Minimum: 80, tier2Minimum: 50 }),
  limitedEvidence: Object.freeze({
    anyUnknownPositiveCriterion: true,
    allUnknownRequiresManualReview: true,
    hiddenByTier3Collapse: false,
  }),
} as const);

/**
 * Policy v2 keeps the V1 arithmetic for criteria the evidence scope can
 * resolve. A positive criterion the Run's pinned evidence profile marks
 * unresolvable on this scope must stay unknown, leaves the score denominator
 * and still counts against evidence coverage; coverage floors cap the tier.
 */
export const sourcingScoringPolicyV2 = Object.freeze({
  scoreMinimum: 0,
  scoreMaximum: 100,
  decimalPlaces: 4,
  positiveMagnitudeWeights: Object.freeze({ 1: 1, 2: 2, 3: 3 }),
  penaltyMaximumPoints: Object.freeze({ 1: 10, 2: 25, 3: 50 }),
  denominator: "sum_resolvable_positive_magnitude_weights",
  unresolvableCriterionOutcome: "unknown",
  evidenceCoverage:
    "known_positive_weight_over_resolvable_plus_unresolvable_positive_weight",
  unknownPositiveContribution: 0,
  unknownPenaltyDeduction: 0,
  notApplicablePositiveContribution: 0,
  thresholds: Object.freeze({ tier1Minimum: 80, tier2Minimum: 50 }),
  coverageFloors: Object.freeze({ tier1Minimum: 0.5, tier2Minimum: 0.35 }),
  zeroResolvableDenominator: "manual_review_tier_3",
  needsEnrichedEvidence: "coverage_capped_tier_or_zero_resolvable_denominator",
} as const);

export const sourcingProfileCanonicalizationV1 = Object.freeze({
  checksumAlgorithm: "sha256",
  checksumInput: "canonical_normalized_snapshot_json_without_record_metadata",
  jsonObjectKeyOrder: "ascending UTF-8 bytes",
  arrayOrder: "schema_defined_preserved_order",
  stringNormalization: "trim_stable_nfc",
} as const);

export const sourcingProfessionalSearchProjectionV1 = Object.freeze([
  "crustdata_person_id",
  "basic_profile.name",
  "basic_profile.headline",
  "basic_profile.current_title",
  "basic_profile.location",
  "professional_network.profile_picture_permalink",
  "social_handles.professional_network_identifier.profile_url",
  "experience.employment_details.current",
  "experience.employment_details.past",
  "education.schools",
] as const);

/**
 * V1 plus three additive Search response fields the account returns at no
 * extra cost. Admission proof still covers the V1 base projection; a V2 field
 * the provider omits is recorded as absent evidence, never a failed row.
 */
export const sourcingProfessionalSearchProjectionV2 = Object.freeze([
  ...sourcingProfessionalSearchProjectionV1,
  "metadata.updated_at",
  "profile_ranking",
  "basic_profile.normalized_title",
] as const);

export type SourcingProfessionalSearchProjection =
  | typeof sourcingProfessionalSearchProjectionV1
  | typeof sourcingProfessionalSearchProjectionV2;

/** The snapshot schema a request's exact projection produces. */
export function sourcingProfileSchemaVersionForProjection(
  fields: readonly string[],
): 1 | 2 | null {
  const same = (projection: readonly string[]) =>
    fields.length === projection.length &&
    fields.every((field, index) => field === projection[index]);
  if (same(sourcingProfessionalSearchProjectionV1))
    return sourcingProfileSchemaVersion;
  if (same(sourcingProfessionalSearchProjectionV2))
    return sourcingProfileSchemaVersionV2;
  return null;
}

export const sourcingCapabilityGatedSearchProjectionV1 = Object.freeze([
  "experience.employment_details.current.description",
  "experience.employment_details.past.description",
] as const);

/**
 * Query paths and response property names are not symmetric. These aliases are
 * data for the A5-06 normalizer; consumers must not guess a response name by
 * copying a filter path.
 */
export const sourcingCrustResponseAliasManifestV1 = Object.freeze({
  identity: Object.freeze({
    providerPersonId: "crustdata_person_id",
    fullName: "basic_profile.name",
    headline: "basic_profile.headline",
    photoUrl: "basic_profile.profile_picture_permalink",
    profileUrl: "social_handles.professional_network_identifier.profile_url",
  }),
  employment: Object.freeze({
    positionId: "position_id",
    filterCompanyProviderId: "company_id",
    returnedCompanyProviderId: "crustdata_company_id",
    filterCompanyName: "company_name",
    returnedCompanyName: "name",
    filterCompanyDomain: "company_website_domain",
    returnedCompanyWebsite: "company_website",
  }),
} as const);

/** Additive V2 response names; dotted paths are read as nested properties. */
export const sourcingCrustResponseAliasManifestV2 = Object.freeze({
  ...sourcingCrustResponseAliasManifestV1,
  profile: Object.freeze({
    profileUpdatedAt: "metadata.updated_at",
    profileRanking: "profile_ranking",
    normalizedTitle: "basic_profile.normalized_title",
  }),
  employmentFacts: Object.freeze({
    seniorityLevel: "seniority_level",
    functionCategory: "function_category",
    yearsAtCompanyRaw: "years_at_company_raw",
    companyStatus: "company_status",
    companyHeadcountRange: "company_headcount_range",
    employmentType: "employment_type",
    isDefault: "is_default",
    location: "location",
  }),
} as const);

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

const httpsUrl = z.url({ protocol: /^https$/u }).max(2_048);
const professionalWebsiteUrl = z
  .url({ protocol: /^https?$/u })
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return url.username === "" && url.password === "";
  }, "Professional websites cannot contain credentials.");
const linkedInProfileUrl = httpsUrl.refine((value) => {
  const url = new URL(value);
  return (
    (url.hostname === "linkedin.com" || url.hostname === "www.linkedin.com") &&
    /^\/in\/[A-Za-z0-9_%.-]+\/?$/u.test(url.pathname) &&
    url.search === "" &&
    url.hash === ""
  );
}, "Expected a canonical HTTPS LinkedIn profile URL.");

const sourceFieldId = z
  .string()
  .min(1)
  .max(160)
  .regex(
    /^(?:basic_profile|professional_network|social_handles|employment\.(?:current|past)\.\d{1,3}|education\.\d{1,2})\.[a-z][a-z0-9_]*$/u,
  );

const truncationSchema = z
  .object({
    retainedCodePoints: z.number().int().min(1).max(20_000),
    originalCodePoints: z.number().int().min(1).max(10_000_000).nullable(),
  })
  .strict();

const collectionEvidenceSchema = z
  .object({
    originalCount: z.number().int().min(0).max(100_000).nullable(),
    retainedCount: z.number().int().min(0).max(500),
    truncated: z.boolean(),
  })
  .strict()
  .superRefine((evidence, context) => {
    if (
      evidence.originalCount !== null &&
      evidence.retainedCount > evidence.originalCount
    )
      context.addIssue({
        code: "custom",
        message: "A retained collection cannot exceed its observed size.",
        path: ["retainedCount"],
      });
    if (
      evidence.originalCount !== null &&
      evidence.truncated !== evidence.retainedCount < evidence.originalCount
    )
      context.addIssue({
        code: "custom",
        message: "Collection truncation must match its observed counts.",
        path: ["truncated"],
      });
  });

function evidenceValueSchema<T extends z.ZodType>(valueSchema: T) {
  return z.union([
    z
      .object({
        availability: z.literal("present"),
        sourceFieldId,
        truncation: truncationSchema.nullable(),
        value: valueSchema,
      })
      .strict(),
    z
      .object({
        availability: z.enum([
          "absent",
          "not_entitled",
          "not_requested",
          "unsupported",
        ]),
        sourceFieldId,
        truncation: z.null(),
        value: z.null(),
      })
      .strict(),
  ]);
}

const partialDateSchema = z.discriminatedUnion("precision", [
  z
    .object({
      precision: z.literal("year"),
      value: z.string().regex(/^\d{4}$/u),
    })
    .strict(),
  z
    .object({
      precision: z.literal("month"),
      value: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/u),
    })
    .strict(),
  z.object({ precision: z.literal("day"), value: z.iso.date() }).strict(),
]);

const nullableTextEvidence = (maximum: number) =>
  evidenceValueSchema(nullableCanonicalText(maximum));

const locationSchema = z
  .object({
    raw: nullableTextEvidence(500),
    city: nullableTextEvidence(200),
    region: nullableTextEvidence(200),
    country: nullableTextEvidence(200),
  })
  .strict();

const employmentEvidenceShapeV1 = {
  ordinal: z.number().int().min(0).max(999),
  scope: z.enum(["current", "past"]),
  positionId: nullableTextEvidence(200),
  companyProviderId: evidenceValueSchema(z.number().int().positive()),
  companyName: nullableTextEvidence(500),
  companyProfessionalNetworkId: nullableTextEvidence(300),
  companyWebsite: evidenceValueSchema(professionalWebsiteUrl.nullable()),
  companyLogoUrl: evidenceValueSchema(httpsUrl.nullable()),
  title: nullableTextEvidence(500),
  description: nullableTextEvidence(10_000),
  startDate: evidenceValueSchema(partialDateSchema.nullable()),
  endDate: evidenceValueSchema(partialDateSchema.nullable()),
  isPrimary: evidenceValueSchema(z.boolean()),
  industries: evidenceValueSchema(z.array(canonicalText(200)).max(50)),
  companyType: nullableTextEvidence(200),
  companyHeadcount: evidenceValueSchema(z.number().int().min(0).nullable()),
};

export const sourcingEmploymentEvidenceSchema = z
  .object(employmentEvidenceShapeV1)
  .strict();

export const sourcingEmploymentEvidenceV2Schema = z
  .object({
    ...employmentEvidenceShapeV1,
    seniorityLevel: nullableTextEvidence(200),
    functionCategory: nullableTextEvidence(200),
    yearsAtCompanyRaw: evidenceValueSchema(
      z.number().min(0).max(100).nullable(),
    ),
    companyStatus: nullableTextEvidence(100),
    companyHeadcountRange: nullableTextEvidence(100),
    employmentType: nullableTextEvidence(100),
    isDefault: evidenceValueSchema(z.boolean()),
    location: nullableTextEvidence(500),
  })
  .strict();

export const sourcingEducationEvidenceSchema = z
  .object({
    ordinal: z.number().int().min(0).max(99),
    school: nullableTextEvidence(500),
    degree: nullableTextEvidence(500),
    fieldOfStudy: nullableTextEvidence(500),
    description: nullableTextEvidence(5_000),
    startDate: evidenceValueSchema(partialDateSchema.nullable()),
    endDate: evidenceValueSchema(partialDateSchema.nullable()),
    logoUrl: evidenceValueSchema(httpsUrl.nullable()),
  })
  .strict();

const snapshotShapeV1 = {
  schemaVersion: z.literal(sourcingProfileSchemaVersion),
  apiVersion: z.literal("2025-11-01"),
  evidenceScope: sourcingEvidenceScopeSchema,
  providerPersonId: evidenceValueSchema(z.number().int().positive()),
  professionalNetworkProfileUrl: evidenceValueSchema(
    linkedInProfileUrl.nullable(),
  ),
  fullName: nullableTextEvidence(500),
  firstName: nullableTextEvidence(200),
  lastName: nullableTextEvidence(200),
  headline: nullableTextEvidence(1_000),
  profileSummary: nullableTextEvidence(10_000),
  photoUrl: evidenceValueSchema(httpsUrl.nullable()),
  location: locationSchema,
  currentEmployment: z.array(sourcingEmploymentEvidenceSchema).max(50),
  pastEmployment: z.array(sourcingEmploymentEvidenceSchema).max(100),
  education: z.array(sourcingEducationEvidenceSchema).max(50),
  collectionEvidence: z
    .object({
      currentEmployment: collectionEvidenceSchema,
      pastEmployment: collectionEvidenceSchema,
      education: collectionEvidenceSchema,
    })
    .strict(),
  skills: evidenceValueSchema(z.array(canonicalText(300)).max(500)),
  honors: evidenceValueSchema(z.array(canonicalText(1_000)).max(100)),
  certifications: evidenceValueSchema(z.array(canonicalText(1_000)).max(100)),
};

type SnapshotInvariantSubject = Readonly<{
  currentEmployment: readonly Readonly<{ scope: string }>[];
  pastEmployment: readonly Readonly<{ scope: string }>[];
  education: readonly unknown[];
  collectionEvidence: Readonly<
    Record<
      "currentEmployment" | "pastEmployment" | "education",
      Readonly<{ retainedCount: number }>
    >
  >;
}>;

function refineSnapshotInvariants(
  profile: SnapshotInvariantSubject,
  context: z.RefinementCtx,
): void {
  {
    const ids: string[] = [];
    const collect = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(collect);
        return;
      }
      if (value === null || typeof value !== "object") return;
      if ("sourceFieldId" in value && typeof value.sourceFieldId === "string")
        ids.push(value.sourceFieldId);
      Object.values(value).forEach(collect);
    };
    collect(profile);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Every snapshot evidence field ID must be unique.",
        path: [],
      });
    }
    if (profile.currentEmployment.some((job) => job.scope !== "current")) {
      context.addIssue({
        code: "custom",
        message: "Current employment entries must use current scope.",
        path: ["currentEmployment"],
      });
    }
    if (profile.pastEmployment.some((job) => job.scope !== "past")) {
      context.addIssue({
        code: "custom",
        message: "Past employment entries must use past scope.",
        path: ["pastEmployment"],
      });
    }
    for (const [field, retainedCount] of [
      ["currentEmployment", profile.currentEmployment.length],
      ["pastEmployment", profile.pastEmployment.length],
      ["education", profile.education.length],
    ] as const) {
      if (profile.collectionEvidence[field].retainedCount !== retainedCount)
        context.addIssue({
          code: "custom",
          message: "Collection evidence must match the retained rows.",
          path: ["collectionEvidence", field, "retainedCount"],
        });
    }
  }
}

/** Snapshot schema version 1, still produced by imports and V1 requests. */
export const sourcingProfessionalProfileSnapshotSchema = z
  .object(snapshotShapeV1)
  .strict()
  .superRefine(refineSnapshotInvariants);

/**
 * Snapshot schema version 2, produced by a V2 Search projection or by Person
 * Enrich (A5-21). Only a profile-enrich snapshot may carry GitHub evidence.
 */
export const sourcingProfessionalProfileSnapshotV2Schema = z
  .object({
    ...snapshotShapeV1,
    schemaVersion: z.literal(sourcingProfileSchemaVersionV2),
    currentEmployment: z.array(sourcingEmploymentEvidenceV2Schema).max(50),
    pastEmployment: z.array(sourcingEmploymentEvidenceV2Schema).max(100),
    profileUpdatedAt: evidenceValueSchema(partialDateSchema.nullable()),
    profileRanking: evidenceValueSchema(
      z.number().min(-1_000_000_000).max(1_000_000_000).nullable(),
    ),
    normalizedTitle: nullableTextEvidence(500),
    devPlatform: evidenceValueSchema(
      sourcingDevPlatformEvidenceValueSchema.nullable(),
    ).optional(),
  })
  .strict()
  .superRefine(refineSnapshotInvariants)
  .superRefine((profile, context) => {
    if (
      profile.devPlatform !== undefined &&
      (profile.evidenceScope !== "profile_enrich" ||
        profile.devPlatform.sourceFieldId !== "basic_profile.dev_platform")
    )
      context.addIssue({
        code: "custom",
        message:
          "Only a profile-enrich snapshot carries basic_profile.dev_platform evidence.",
        path: ["devPlatform"],
      });
  });

/** Readers of stored snapshots accept every retained schema version. */
export const sourcingStoredProfessionalProfileSnapshotSchema = z.union([
  sourcingProfessionalProfileSnapshotSchema,
  sourcingProfessionalProfileSnapshotV2Schema,
]);

export const sourcingProfessionalProfileSnapshotRecordSchema = z
  .object({
    contentChecksum: z.string().regex(/^[0-9a-f]{64}$/u),
    observedAt: z.iso.datetime({ offset: true }),
    snapshot: sourcingStoredProfessionalProfileSnapshotSchema,
  })
  .strict();

const projectionSchema = z
  .array(z.enum(sourcingProfessionalSearchProjectionV2))
  .superRefine((fields, context) => {
    if (sourcingProfileSchemaVersionForProjection(fields) === null)
      context.addIssue({
        code: "custom",
        message:
          "Search fields must use an exact version-1 or version-2 projection.",
        path: [],
      });
  });

const providerIdentitySort = z
  .object({
    field: z.literal("crustdata_person_id"),
    order: z.literal("asc"),
  })
  .strict();

function leadingSort<Field extends string, Order extends "asc" | "desc">(
  field: Field,
  order: Order,
) {
  return z.tuple([
    z.object({ field: z.literal(field), order: z.literal(order) }).strict(),
    providerIdentitySort,
  ]);
}

/**
 * The exact wire order of each retrieval-route sort. Every order but the
 * identity order breaks ties by provider identity, so it stays deterministic.
 */
export const sourcingCrustRouteSortWires = Object.freeze({
  provider_id: Object.freeze([
    Object.freeze({ field: "crustdata_person_id", order: "asc" }),
  ]),
  profile_updated: Object.freeze([
    Object.freeze({ field: "metadata.updated_at", order: "desc" }),
    Object.freeze({ field: "crustdata_person_id", order: "asc" }),
  ]),
  recently_changed_jobs: Object.freeze([
    Object.freeze({ field: "recently_changed_jobs", order: "desc" }),
    Object.freeze({ field: "crustdata_person_id", order: "asc" }),
  ]),
  // The account sorts employment dates and tenure only across every
  // employment: descending start date reads the latest employment start, so
  // the most recently started roles come first.
  role_started: Object.freeze([
    Object.freeze({
      field: "experience.employment_details.start_date",
      order: "desc",
    }),
    Object.freeze({ field: "crustdata_person_id", order: "asc" }),
  ]),
  company_tenure: Object.freeze([
    Object.freeze({
      field: "experience.employment_details.years_at_company_raw",
      order: "desc",
    }),
    Object.freeze({ field: "crustdata_person_id", order: "asc" }),
  ]),
} as const);

/**
 * Closed sort set. Historical frozen requests keep the identity-only order;
 * Strategy requests read recently updated profiles first unless a named route
 * chose one of the other reviewed route orders.
 */
export const sourcingCrustSearchSortsSchema = z.union([
  z.tuple([providerIdentitySort]),
  leadingSort("metadata.updated_at", "desc"),
  leadingSort("recently_changed_jobs", "desc"),
  leadingSort("experience.employment_details.start_date", "desc"),
  leadingSort("experience.employment_details.years_at_company_raw", "desc"),
]);

/** Fixed transport shape also supports separately bounded operator canaries. */
export const sourcingCrustSearchTransportRequestSchema = z
  .object({
    filters: strategyCrustdataWireFilterSchemaV3,
    fields: projectionSchema,
    limit: z.number().int().min(1).max(500),
    sorts: sourcingCrustSearchSortsSchema,
    post_processing: z
      .object({ exclude_profiles: z.array(linkedInProfileUrl).max(5_000) })
      .strict()
      .optional(),
  })
  .strict();

/** Product Run intent continues to require a normal 100–500 batch. */
export const sourcingCrustSearchRequestSchema =
  sourcingCrustSearchTransportRequestSchema.extend({
    limit: z.number().int().min(100).max(500),
  });

/**
 * Ranked Search returns the provider's relevance tier only when `fit` is
 * listed after the projection, and only within its top results; a ranked
 * request never asks for more rows than that window (A5-23 account canary).
 */
export const sourcingRankedSearchFitField = "fit" as const;
export const sourcingRankedSearchRowMaximum = 100 as const;

export const sourcingRetrievalFits = Object.freeze([
  "strong",
  "possible",
  "weak",
] as const);
export const sourcingRetrievalFitSchema = z.enum(sourcingRetrievalFits);
export type SourcingRetrievalFit = z.output<typeof sourcingRetrievalFitSchema>;

const rankedProjectionSchema = z
  .array(
    z.enum([
      ...sourcingProfessionalSearchProjectionV2,
      sourcingRankedSearchFitField,
    ]),
  )
  .superRefine((fields, context) => {
    if (
      fields.at(-1) !== sourcingRankedSearchFitField ||
      sourcingProfileSchemaVersionForProjection(fields.slice(0, -1)) === null
    )
      context.addIssue({
        code: "custom",
        message:
          "A ranked Search requests an exact version-1 or version-2 projection followed by fit.",
        path: [],
      });
  });

/**
 * A ranked Search: the filters define the exact pool (`mode: exact`) and the
 * provider ranks it by hybrid relevance to one plain query. The provider
 * refuses sorts beside a query, so a ranked request carries none.
 */
export const sourcingCrustRankedSearchTransportRequestSchema = z
  .object({
    filters: strategyCrustdataWireFilterSchemaV3,
    fields: rankedProjectionSchema,
    limit: z.number().int().min(1).max(sourcingRankedSearchRowMaximum),
    mode: z.literal("exact"),
    search: z
      .object({ mode: z.literal("hybrid"), query: canonicalText(200) })
      .strict(),
    post_processing: z
      .object({ exclude_profiles: z.array(linkedInProfileUrl).max(5_000) })
      .strict()
      .optional(),
  })
  .strict();

/** Either reviewed Search request shape: indexed with a sort, or ranked. */
export const sourcingCrustAnySearchTransportRequestSchema = z.union([
  sourcingCrustSearchTransportRequestSchema,
  sourcingCrustRankedSearchTransportRequestSchema,
]);

export type SourcingCrustRankedSearchRequest = z.output<
  typeof sourcingCrustRankedSearchTransportRequestSchema
>;
export type SourcingCrustAnySearchRequest = z.output<
  typeof sourcingCrustAnySearchTransportRequestSchema
>;

/** The snapshot schema a Search request produces; `fit` is not a profile field. */
export function sourcingProfileSchemaVersionForSearchRequest(
  request: Readonly<{ fields: readonly string[]; search?: unknown }>,
): 1 | 2 | null {
  if (request.search === undefined)
    return sourcingProfileSchemaVersionForProjection(request.fields);
  return request.fields.at(-1) === sourcingRankedSearchFitField
    ? sourcingProfileSchemaVersionForProjection(request.fields.slice(0, -1))
    : null;
}

export const sourcingCrustSearchResponseEnvelopeSchema = z
  .object({
    profiles: z.array(z.unknown()).max(500),
    total_count: z.number().int().min(0).optional(),
    next_cursor: z.string().min(1).max(16_384).nullable().optional(),
  })
  .passthrough();

export const sourcingCriterionAssessmentContractSchema = z
  .object({
    criterionId: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u),
    effect: z.enum(["positive", "penalty"]),
    magnitude: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    outcome: z.enum(["matched", "missed", "unknown", "not_applicable"]),
    fulfillment: z.number().min(0).max(1),
    severity: z.number().min(0).max(1),
    explanation: canonicalText(1_000),
    evidenceFieldIds: z.array(sourceFieldId).max(20),
  })
  .strict()
  .superRefine((assessment, context) => {
    if (assessment.effect === "positive" && assessment.severity !== 0)
      context.addIssue({
        code: "custom",
        message: "Positive criteria cannot carry penalty severity.",
        path: ["severity"],
      });
    if (assessment.effect === "penalty" && assessment.fulfillment !== 0)
      context.addIssue({
        code: "custom",
        message: "Penalty criteria cannot carry positive fulfillment.",
        path: ["fulfillment"],
      });
    if (
      assessment.outcome !== "matched" &&
      (assessment.fulfillment !== 0 || assessment.severity !== 0)
    )
      context.addIssue({
        code: "custom",
        message: "Only a supported match can contribute or deduct score.",
        path: ["outcome"],
      });
    if (
      assessment.outcome === "matched" &&
      assessment.evidenceFieldIds.length === 0
    )
      context.addIssue({
        code: "custom",
        message: "A matched assessment requires snapshot evidence.",
        path: ["evidenceFieldIds"],
      });
  });

export type SourcingCrustSearchRequest = z.output<
  typeof sourcingCrustSearchRequestSchema
>;
export type SourcingCrustSearchResponseEnvelope = z.output<
  typeof sourcingCrustSearchResponseEnvelopeSchema
>;
export type SourcingCriterionAssessmentContract = z.output<
  typeof sourcingCriterionAssessmentContractSchema
>;
export type SourcingEducationEvidence = z.output<
  typeof sourcingEducationEvidenceSchema
>;
export type SourcingEmploymentEvidence = z.output<
  typeof sourcingEmploymentEvidenceSchema
>;
export type SourcingFieldAvailability = z.output<
  typeof sourcingFieldAvailabilitySchema
>;
export type SourcingProfessionalProfileSnapshot = z.output<
  typeof sourcingProfessionalProfileSnapshotSchema
>;
export type SourcingProfessionalProfileSnapshotRecord = z.output<
  typeof sourcingProfessionalProfileSnapshotRecordSchema
>;
export type SourcingEmploymentEvidenceV2 = z.output<
  typeof sourcingEmploymentEvidenceV2Schema
>;
export type SourcingProfessionalProfileSnapshotV2 = z.output<
  typeof sourcingProfessionalProfileSnapshotV2Schema
>;
export type SourcingStoredProfessionalProfileSnapshot = z.output<
  typeof sourcingStoredProfessionalProfileSnapshotSchema
>;
