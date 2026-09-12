import { z } from "zod";

/**
 * A5-21 Stage 2. A completed Crust Run enriches at most K policy-pinned,
 * Stage-1-ranked results through Person Enrich and rescores them on the
 * enriched evidence. The event carries identifiers only; every private input
 * reloads under the paid-call fence.
 */
export const sourcingRunEnrichRequestedEventName =
  "provena/sourcing-run.enrich.requested.v1" as const;

export const sourcingEnrichmentPhases = Object.freeze([
  "profile",
  "dev_platform",
] as const);
export type SourcingEnrichmentPhase = (typeof sourcingEnrichmentPhases)[number];

export const sourcingEnrichmentSources = Object.freeze([
  "automatic",
  "manual",
] as const);
export type SourcingEnrichmentSource =
  (typeof sourcingEnrichmentSources)[number];

export const sourcingEnrichmentStates = Object.freeze([
  "pending",
  "calling",
  "loaded",
  "not_found",
  "redacted",
  "identity_mismatch",
  "unknown",
  "failed",
  "skipped_budget",
  "skipped_suppressed",
  "skipped_disabled",
  "cancelled",
] as const);
export type SourcingEnrichmentState = (typeof sourcingEnrichmentStates)[number];

export const sourcingEnrichmentStage2States = Object.freeze([
  "not_registered",
  "registered",
  "unavailable",
] as const);

/**
 * Reviewed bounds, mirrored by the seeded `app.sourcing_enrichment_policies`
 * row. A dev-platform call is a separate Person Enrich call that requests only
 * `dev_platform_profiles`, because thinness is known only after the profile
 * call; its reservation covers the base profile credit plus the GitHub credit.
 */
export const sourcingEnrichmentPolicyV1 = Object.freeze({
  id: "sourcing-enrichment-2026-09-12-v1",
  versionNumber: 1,
  topK: 60,
  profileMilliCreditsPerCall: 1_000,
  devPlatformMilliCreditsPerCall: 2_000,
  maximumAttemptsPerProfile: 2,
  githubEnrichMaximumPerRun: 30,
  callsPerChunk: 15,
  rateLimitRpm: 15,
  thinDescriptionMaximumCodePoints: 200,
  engineeringClassifierVersion: "role-engineering-classifier-v1",
  rankingVersion: "sourcing-enrichment-rank-v1",
  stage2ScoringReservationMilliUsdPerResult: 176,
} as const);

export const sourcingEnrichmentRunCeilingMilliCreditsV1 =
  sourcingEnrichmentPolicyV1.topK *
    sourcingEnrichmentPolicyV1.profileMilliCreditsPerCall +
  sourcingEnrichmentPolicyV1.githubEnrichMaximumPerRun *
    sourcingEnrichmentPolicyV1.devPlatformMilliCreditsPerCall;

export const sourcingEnrichmentStage2ScoringCeilingMilliUsdV1 =
  sourcingEnrichmentPolicyV1.topK *
  sourcingEnrichmentPolicyV1.stage2ScoringReservationMilliUsdPerResult;

const shortText = (maximum: number) =>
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

const boundedCount = z.number().int().min(0).max(100_000_000);

/**
 * Bounded, identity-free GitHub evidence. Usernames, handles, profile or
 * repository URLs, repository names and addresses never enter it; descriptions
 * are redacted before they are stored.
 */
export const sourcingDevPlatformRepositoryEvidenceSchema = z
  .object({
    description: shortText(300).nullable(),
    language: shortText(50).nullable(),
    stars: boundedCount.nullable(),
    topics: z.array(shortText(50)).max(10),
  })
  .strict();

export const sourcingDevPlatformEvidenceValueSchema = z
  .object({
    lastPushedOn: z.iso.date().nullable(),
    maximumRepositoryStars: boundedCount.nullable(),
    platform: z.literal("github"),
    primaryLanguages: z.array(shortText(50)).max(5),
    repositoryCount: boundedCount.nullable(),
    topRepositories: z
      .array(sourcingDevPlatformRepositoryEvidenceSchema)
      .max(5),
    totalStars: boundedCount.nullable(),
  })
  .strict();
export type SourcingDevPlatformEvidenceValue = z.infer<
  typeof sourcingDevPlatformEvidenceValueSchema
>;

const uuidSchema = z.uuid();
const versioned = { schemaVersion: z.literal(1) } as const;
const countSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const sourcingEnrichmentCountsSchema = z
  .object({
    calling: countSchema,
    cancelled: countSchema,
    failed: countSchema,
    items: countSchema,
    loaded: countSchema,
    notFound: countSchema,
    pending: countSchema,
    redacted: countSchema,
    skipped: countSchema,
    stage2Registered: countSchema,
    stage2Unavailable: countSchema,
  })
  .strict()
  .refine(
    (counts) =>
      counts.pending +
        counts.calling +
        counts.loaded +
        counts.notFound +
        counts.redacted +
        counts.failed +
        counts.skipped +
        counts.cancelled ===
        counts.items &&
      counts.stage2Registered + counts.stage2Unavailable <= counts.items,
    "Enrichment counts must partition the items.",
  );
export type SourcingEnrichmentCounts = z.infer<
  typeof sourcingEnrichmentCountsSchema
>;

export const registerSourcingEnrichmentWorkResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        completionRevision: z.number().int().min(1),
        counts: sourcingEnrichmentCountsSchema,
        outcome: z.enum([
          "registered",
          "replayed",
          "nothing_to_enrich",
          "manual",
        ]),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.enum(["not_found", "stale", "inactive", "not_eligible"]),
      })
      .strict(),
  ],
);
export type RegisterSourcingEnrichmentWorkResult = z.infer<
  typeof registerSourcingEnrichmentWorkResultSchema
>;

const linkedInProfileUrlSchema = z
  .url({ protocol: /^https$/u })
  .max(2_048)
  .refine((value) => {
    const url = new URL(value);
    return (
      url.hostname === "www.linkedin.com" &&
      /^\/in\/[A-Za-z0-9_%.-]+\/?$/u.test(url.pathname) &&
      url.search === "" &&
      url.hash === ""
    );
  }, "Expected a canonical HTTPS LinkedIn profile URL.");

export const admitSourcingEnrichmentCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        attemptId: uuidSchema,
        claimToken: uuidSchema,
        expectedProviderPersonId: z
          .number()
          .int()
          .min(1)
          .max(Number.MAX_SAFE_INTEGER)
          .nullable(),
        generation: z.union([z.literal(1), z.literal(2)]),
        leaseExpiresAt: z.iso.datetime(),
        maxCreditsMilli: z.union([
          z.literal(sourcingEnrichmentPolicyV1.profileMilliCreditsPerCall),
          z.literal(sourcingEnrichmentPolicyV1.devPlatformMilliCreditsPerCall),
        ]),
        outcome: z.literal("calling"),
        phase: z.enum(sourcingEnrichmentPhases),
        profileUrl: linkedInProfileUrlSchema,
        requestHash: z.string().regex(/^[0-9a-f]{64}$/u),
        workItemId: uuidSchema,
      })
      .strict()
      .refine(
        (admission) =>
          admission.maxCreditsMilli ===
          (admission.phase === "profile"
            ? sourcingEnrichmentPolicyV1.profileMilliCreditsPerCall
            : sourcingEnrichmentPolicyV1.devPlatformMilliCreditsPerCall),
        "The reservation must equal the phase price.",
      ),
    z
      .object({
        ...versioned,
        outcome: z.literal("wait"),
        retryAfterMs: z.number().int().min(1_000).max(125_000),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.literal("skipped"),
        reason: z.enum(["suppressed", "disabled"]),
        workItemId: uuidSchema,
      })
      .strict(),
    z
      .object({
        ...versioned,
        counts: sourcingEnrichmentCountsSchema,
        outcome: z.enum(["complete", "budget_exhausted"]),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.enum([
          "not_found",
          "stale",
          "inactive",
          "capability_unavailable",
        ]),
      })
      .strict(),
  ],
);
export type AdmitSourcingEnrichmentCallResult = z.infer<
  typeof admitSourcingEnrichmentCallResultSchema
>;

export const settleSourcingEnrichmentCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        attemptState: z.enum([
          "succeeded",
          "failed_before_dispatch",
          "refused",
          "unknown",
        ]),
        itemState: z.enum(sourcingEnrichmentStates),
        outcome: z.literal("settled"),
        stage2: z.enum([
          "registered",
          "unavailable",
          "awaiting_dev_platform",
          "not_applicable",
        ]),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.enum(["already_settled", "stale", "invalid_result"]),
      })
      .strict(),
  ],
);
export type SettleSourcingEnrichmentCallResult = z.infer<
  typeof settleSourcingEnrichmentCallResultSchema
>;

/** With the Person Enrich gate off, pending work ends without a provider call. */
export const skipSourcingEnrichmentWorkResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        counts: sourcingEnrichmentCountsSchema,
        outcome: z.literal("skipped"),
      })
      .strict(),
    z
      .object({ ...versioned, outcome: z.enum(["not_found", "stale"]) })
      .strict(),
  ],
);
export type SkipSourcingEnrichmentWorkResult = z.infer<
  typeof skipSourcingEnrichmentWorkResultSchema
>;

/** The Run executor offers the automatic request once receptivity signals settle. */
export const requestSourcingRunEnrichmentResultSchema = z
  .object({
    ...versioned,
    outcome: z.enum(["requested", "not_ready", "not_found"]),
  })
  .strict();
export type RequestSourcingRunEnrichmentResult = z.infer<
  typeof requestSourcingRunEnrichmentResultSchema
>;

export const recoverSourcingEnrichmentWorkResultSchema = z
  .object({
    ...versioned,
    expiredCallingCount: countSchema,
    outcome: z.literal("recovered"),
    runs: z
      .array(
        z
          .object({
            causationId: uuidSchema.nullable(),
            companyId: uuidSchema,
            completionRevision: z.number().int().min(1),
            correlationId: uuidSchema,
            outboxEventId: uuidSchema,
            pendingCount: countSchema.min(1),
            roleId: uuidSchema,
            sourcingRunId: uuidSchema,
          })
          .strict(),
      )
      .max(25),
  })
  .strict();
export type RecoverSourcingEnrichmentWorkResult = z.infer<
  typeof recoverSourcingEnrichmentWorkResultSchema
>;
