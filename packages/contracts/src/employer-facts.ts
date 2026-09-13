import { z } from "zod";

/**
 * Reviewed employer-facts bounds. The database pins the same totals per Run in
 * `sourcing_run_jobs.employer_facts_maximum_milli_credits` and in admission.
 */
export const employerFactsPolicyV1 = Object.freeze({
  cacheDays: 30,
  enrichCallsPerRunMaximum: 15,
  enrichMilliCreditsPerCall: 2000,
  maximumEmployersPerRun: 200,
  runMilliCreditCeiling: 36_000,
  searchCompaniesPerCallMaximum: 15,
  searchMilliCreditsPerCompany: 30,
} as const);

export const employerFactsTiers = Object.freeze(["search", "enrich"] as const);
export type EmployerFactsTier = (typeof employerFactsTiers)[number];

/**
 * What each company endpoint must grant before employer-facts admission, as
 * the account inventory names them (observed 2026-09-11). Search names its
 * response paths under `companies.`; Enrich names them within the requested
 * section groups. The minimum rates are the fixed call spacing admission uses.
 * The database proof reader compares these exact ordered lists.
 */
export const employerFactsAccountRequirementsV1 = Object.freeze({
  search: Object.freeze({
    path: "/company/search",
    minimumRateLimitRpm: 30,
    responseFields: Object.freeze([
      "companies.crustdata_company_id",
      "companies.basic_info.name",
      "companies.headcount.total",
      "companies.headcount.growth_percent.1m",
      "companies.headcount.growth_percent.3m",
      "companies.headcount.growth_percent.6m",
      "companies.headcount.growth_percent.12m",
      "companies.funding.last_round_type",
      "companies.funding.last_fundraise_date",
      "companies.revenue.acquisition_status",
    ] as const),
  }),
  enrich: Object.freeze({
    path: "/company/enrich",
    minimumRateLimitRpm: 15,
    responseFields: Object.freeze([
      "crustdata_company_id",
      "basic_info.name",
      "headcount.total",
      "headcount.growth_percent",
      "funding.last_round_type",
      "funding.last_fundraise_date",
      "funding.milestones.round_type",
      "funding.milestones.funding_date",
      "funding.milestones.date",
      "funding.milestones.amount_usd",
      "funding.milestones.is_fund",
      "revenue.acquisition_status",
      "hiring.openings_count",
      "hiring.openings_growth_percent",
      "news.article_title",
      "news.article_publish_date",
    ] as const),
  }),
} as const);

const maximumSafeInteger = Number.MAX_SAFE_INTEGER;
const growthBasisPoints = z.number().int().min(-10_000).max(1_000_000);
const tokenSchema = z.string().regex(/^[a-z0-9][a-z0-9_]{0,79}$/u);
const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value &&
      value >= "1900-01-01" &&
      value <= "2100-12-31"
    );
  });
function boundedText(maximum: number) {
  return z
    .string()
    .min(1)
    .max(maximum)
    .refine(
      (value) =>
        value === value.trim() &&
        [...value].length <= maximum &&
        !/\p{Cc}/u.test(value),
    );
}

export const employerFundingRoundSchema = z
  .object({
    amountUsd: z.number().int().min(0).max(maximumSafeInteger).nullable(),
    announcedOn: isoDateSchema.nullable(),
    roundType: tokenSchema.nullable(),
  })
  .strict();
export type EmployerFundingRound = z.infer<typeof employerFundingRoundSchema>;

const searchObservationShape = {
  acquisitionStatus: tokenSchema.nullable(),
  companyName: boundedText(500).nullable(),
  headcountGrowth12mBp: growthBasisPoints.nullable(),
  headcountGrowth1mBp: growthBasisPoints.nullable(),
  headcountGrowth3mBp: growthBasisPoints.nullable(),
  headcountGrowth6mBp: growthBasisPoints.nullable(),
  headcountTotal: z.number().int().min(0).max(maximumSafeInteger).nullable(),
  lastFundingRoundType: tokenSchema.nullable(),
  lastFundraiseOn: isoDateSchema.nullable(),
  providerCompanyId: z.number().int().min(1).max(maximumSafeInteger),
};

/** Company Search tier. A null value was not observed; it is never a zero. */
export const employerFactSearchObservationSchema = z
  .object(searchObservationShape)
  .strict();
export type EmployerFactSearchObservation = z.infer<
  typeof employerFactSearchObservationSchema
>;

/**
 * Company Enrich tier. Employee reviews and news bodies are not part of it.
 * Openings growth is the provider's quarter and year windows; it reports no
 * six-month window.
 */
export const employerFactEnrichObservationSchema = z
  .object({
    ...searchObservationShape,
    fundingRounds: z.array(employerFundingRoundSchema).max(20).nullable(),
    jobOpeningsCount: z
      .number()
      .int()
      .min(0)
      .max(maximumSafeInteger)
      .nullable(),
    jobOpeningsGrowth12mBp: growthBasisPoints.nullable(),
    jobOpeningsGrowth3mBp: growthBasisPoints.nullable(),
    newsTitles: z.array(boundedText(300)).max(10).nullable(),
  })
  .strict();
export type EmployerFactEnrichObservation = z.infer<
  typeof employerFactEnrichObservationSchema
>;

const countSchema = z.number().int().min(0).max(maximumSafeInteger);
export const employerFactRequestCountsSchema = z
  .object({
    cachedCount: countSchema,
    employerCount: countSchema,
    enrichLoadedCount: countSchema,
    enrichRequestedCount: countSchema,
    factsLoadedCount: countSchema,
    failedCount: countSchema,
    notFoundCount: countSchema,
    pendingCount: countSchema,
    skippedBudgetCount: countSchema,
  })
  .strict()
  .refine(
    (counts) =>
      counts.factsLoadedCount <= counts.employerCount &&
      counts.cachedCount <= counts.factsLoadedCount &&
      counts.enrichLoadedCount <= counts.enrichRequestedCount,
  );
export type EmployerFactRequestCounts = z.infer<
  typeof employerFactRequestCountsSchema
>;

const uuidSchema = z.uuid();
const versioned = { schemaVersion: z.literal(1) };

export const registerEmployerFactRequestsResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        counts: employerFactRequestCountsSchema,
        outcome: z.enum(["registered", "replayed"]),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.enum(["not_found", "stale", "inactive"]),
      })
      .strict(),
  ],
);
export type RegisterEmployerFactRequestsResult = z.infer<
  typeof registerEmployerFactRequestsResultSchema
>;

export const admitEmployerFactCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        attemptId: uuidSchema,
        claimToken: uuidSchema,
        leaseExpiresAt: z.iso.datetime(),
        maxCreditsMilli: z.number().int().min(1).max(36_000),
        outcome: z.literal("calling"),
        providerCompanyIds: z
          .array(z.number().int().min(1).max(maximumSafeInteger))
          .min(1)
          .max(15),
        requestHash: z.string().regex(/^[0-9a-f]{64}$/u),
        tier: z.enum(employerFactsTiers),
      })
      .strict(),
    z
      .object({
        ...versioned,
        outcome: z.literal("wait"),
        retryAfterMs: z.number().int().min(1000).max(125_000),
      })
      .strict(),
    z
      .object({
        ...versioned,
        counts: employerFactRequestCountsSchema,
        outcome: z.enum(["complete", "budget_exhausted", "attempt_limit"]),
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
export type AdmitEmployerFactCallResult = z.infer<
  typeof admitEmployerFactCallResultSchema
>;

export const settleEmployerFactCallResultSchema = z.discriminatedUnion(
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
        loadedCount: countSchema.max(15),
        notFoundCount: countSchema.max(15),
        outcome: z.literal("settled"),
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
export type SettleEmployerFactCallResult = z.infer<
  typeof settleEmployerFactCallResultSchema
>;

export const sourcingRunEmployerFactsSummaryResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        latestRun: z
          .object({
            counts: employerFactRequestCountsSchema,
            id: uuidSchema,
            runNumber: z.number().int().min(1),
          })
          .strict()
          .nullable(),
        outcome: z.literal("ready"),
        roleId: uuidSchema,
      })
      .strict(),
    z
      .object({ ...versioned, outcome: z.enum(["forbidden", "not_found"]) })
      .strict(),
  ],
);
export type SourcingRunEmployerFactsSummaryResult = z.infer<
  typeof sourcingRunEmployerFactsSummaryResultSchema
>;

/** The SQL bound on Runs one recovery pass may hand back to the worker. */
export const employerFactsRecoveryMaximumRuns = 3;

/**
 * Runs whose employer facts stopped part-way. A Run with pending requests is
 * driven again through ordinary admission; a Run whose stalled requests were
 * just closed has none left and only needs its signals computed.
 */
export const recoverSourcingEmployerFactsResultSchema = z
  .object({
    ...versioned,
    expiredCallingCount: countSchema,
    outcome: z.literal("recovered"),
    runs: z
      .array(
        z
          .object({
            companyId: uuidSchema,
            correlationId: uuidSchema,
            generation: z.number().int().min(1).max(maximumSafeInteger),
            pendingCount: countSchema,
            roleId: uuidSchema,
            sourcingRunId: uuidSchema,
          })
          .strict(),
      )
      .max(employerFactsRecoveryMaximumRuns),
    stalledCount: countSchema,
  })
  .strict();
export type RecoverSourcingEmployerFactsResult = z.infer<
  typeof recoverSourcingEmployerFactsResultSchema
>;
