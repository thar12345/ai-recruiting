import { z } from "zod";

/**
 * Open-to-work and recently-changed-jobs are Search filters the account never
 * returns as fields. A probe asks, for already accepted provider person IDs,
 * which of them match one flag; only the matching identities come back.
 */
export const sourcingSignalProbeFlags = Object.freeze([
  "open_to_work",
  "recently_changed_jobs",
] as const);
export type SourcingSignalProbeFlag = (typeof sourcingSignalProbeFlags)[number];

/**
 * Reviewed bounds. The database pins the Run ceiling in
 * `sourcing_run_jobs.signal_probe_maximum_milli_credits` and enforces the rest
 * in registration and admission.
 */
export const sourcingSignalProbePolicyV1 = Object.freeze({
  flags: sourcingSignalProbeFlags,
  maximumAttemptsPerRun: 64,
  maximumChunksPerFlag: 5,
  maximumIdsPerRequest: 100,
  milliCreditsPerMatch: 30,
  runMilliCreditCeiling: 30_000,
} as const);

const maximumSafeInteger = Number.MAX_SAFE_INTEGER;
export const sourcingSignalProbeProviderPersonIdSchema = z
  .number()
  .int()
  .min(1)
  .max(maximumSafeInteger);

function ascendingUnique(values: readonly number[]): boolean {
  return values.every(
    (value, index) => index === 0 || value > values[index - 1]!,
  );
}

const providerPersonIdsSchema = z
  .array(sourcingSignalProbeProviderPersonIdSchema)
  .min(1)
  .max(sourcingSignalProbePolicyV1.maximumIdsPerRequest)
  .refine(ascendingUnique, "Provider person IDs must be ascending and unique.");

/** The exact filter each flag compiles to; A5-20 reviewed both shapes. */
export const sourcingSignalProbeFlagConditions = Object.freeze({
  open_to_work: Object.freeze({
    field: "professional_network.open_to_cards" as const,
    type: "in" as const,
    value: Object.freeze(["CAREER_INTEREST"] as const),
  }),
  recently_changed_jobs: Object.freeze({
    field: "recently_changed_jobs" as const,
    type: "=" as const,
    value: true as const,
  }),
});

const flagConditionSchema = z.union([
  z
    .object({
      field: z.literal("recently_changed_jobs"),
      type: z.literal("="),
      value: z.literal(true),
    })
    .strict(),
  z
    .object({
      field: z.literal("professional_network.open_to_cards"),
      type: z.literal("in"),
      value: z.tuple([z.literal("CAREER_INTEREST")]),
    })
    .strict(),
]);

/** The only request shape the signal probe adapter may send. */
export const sourcingSignalProbeWireRequestSchema = z
  .object({
    fields: z.tuple([z.literal("crustdata_person_id")]),
    filters: z
      .object({
        op: z.literal("and"),
        conditions: z.tuple([
          z
            .object({
              field: z.literal("crustdata_person_id"),
              type: z.literal("in"),
              value: providerPersonIdsSchema,
            })
            .strict(),
          flagConditionSchema,
        ]),
      })
      .strict(),
    limit: z
      .number()
      .int()
      .min(1)
      .max(sourcingSignalProbePolicyV1.maximumIdsPerRequest),
    sorts: z.tuple([
      z
        .object({
          field: z.literal("crustdata_person_id"),
          order: z.literal("asc"),
        })
        .strict(),
    ]),
  })
  .strict()
  .refine(
    (request) => request.limit === request.filters.conditions[0].value.length,
    "The limit must equal the requested identity count.",
  );
export type SourcingSignalProbeWireRequest = z.output<
  typeof sourcingSignalProbeWireRequestSchema
>;

/** Build the closed wire request for one flag and one ascending ID chunk. */
export function buildSourcingSignalProbeWireRequest(
  flag: SourcingSignalProbeFlag,
  providerPersonIds: readonly number[],
): SourcingSignalProbeWireRequest {
  const condition = sourcingSignalProbeFlagConditions[flag];
  return sourcingSignalProbeWireRequestSchema.parse({
    fields: ["crustdata_person_id"],
    filters: {
      op: "and",
      conditions: [
        {
          field: "crustdata_person_id",
          type: "in",
          value: [...providerPersonIds],
        },
        condition.field === "recently_changed_jobs"
          ? { field: condition.field, type: condition.type, value: true }
          : {
              field: condition.field,
              type: condition.type,
              value: [...condition.value],
            },
      ],
    },
    limit: providerPersonIds.length,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
}

const countSchema = z.number().int().min(0).max(maximumSafeInteger);
export const sourcingSignalProbeCountsSchema = z
  .object({
    failedCount: countSchema,
    loadedCount: countSchema,
    matchedIdCount: countSchema,
    pendingCount: countSchema,
    probeCount: countSchema,
    requestedIdCount: countSchema,
    skippedBudgetCount: countSchema,
  })
  .strict()
  .refine(
    (counts) =>
      counts.loadedCount +
        counts.pendingCount +
        counts.failedCount +
        counts.skippedBudgetCount ===
        counts.probeCount && counts.matchedIdCount <= counts.requestedIdCount,
  );
export type SourcingSignalProbeCounts = z.infer<
  typeof sourcingSignalProbeCountsSchema
>;

const uuidSchema = z.uuid();
const versioned = { schemaVersion: z.literal(1) };

export const registerSourcingSignalProbesResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        counts: sourcingSignalProbeCountsSchema,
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
export type RegisterSourcingSignalProbesResult = z.infer<
  typeof registerSourcingSignalProbesResultSchema
>;

export const admitSourcingSignalProbeCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        ...versioned,
        attemptId: uuidSchema,
        claimToken: uuidSchema,
        flag: z.enum(sourcingSignalProbeFlags),
        leaseExpiresAt: z.iso.datetime(),
        maxCreditsMilli: z
          .number()
          .int()
          .min(30)
          .max(sourcingSignalProbePolicyV1.runMilliCreditCeiling),
        outcome: z.literal("calling"),
        providerPersonIds: providerPersonIdsSchema,
        requestHash: z.string().regex(/^[0-9a-f]{64}$/u),
      })
      .strict()
      .refine(
        (admission) =>
          admission.maxCreditsMilli ===
          admission.providerPersonIds.length *
            sourcingSignalProbePolicyV1.milliCreditsPerMatch,
        "The reservation must equal thirty milli-credits per identity.",
      ),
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
        counts: sourcingSignalProbeCountsSchema,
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
export type AdmitSourcingSignalProbeCallResult = z.infer<
  typeof admitSourcingSignalProbeCallResultSchema
>;

export const settleSourcingSignalProbeCallResultSchema = z.discriminatedUnion(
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
        matchedCount: countSchema.max(
          sourcingSignalProbePolicyV1.maximumIdsPerRequest,
        ),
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
export type SettleSourcingSignalProbeCallResult = z.infer<
  typeof settleSourcingSignalProbeCallResultSchema
>;
