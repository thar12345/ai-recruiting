import {
  strategyCompanyCohortEmploymentsV3,
  strategyCompanyCohortIndustryMaximumCountV3,
  strategyCompanyCohortLimitMaximumV3,
  strategyCompanyCohortNameMaximumCountV3,
  strategyRouteMaximumCountV3,
} from "@provena/domain";
import { z } from "zod";

import { employerFactSearchObservationSchema } from "./employer-facts.ts";
import { sourcingRunRoutePolicy } from "./sourcing-run-route-policy.ts";
import { strategyCrustdataMappingContractIdV3 } from "./strategy.ts";
import { strategyPoolProbeWireRequestSchema } from "./strategy-pool-probe.ts";

/**
 * Reviewed bounds of one company-first route. One Company Search per route
 * returns at most `companyLimit` companies at 30 milli-credits each; the
 * projection is the employer-facts Search projection, so the same company
 * endpoint admission proof covers every response field it reads.
 */
export const strategyCompanyCohortPolicyV1 = Object.freeze({
  schemaVersion: 1,
  milliCreditsPerCompany: 30,
  companyLimitMaximum: strategyCompanyCohortLimitMaximumV3,
  routeMaximumMilliCredits: strategyCompanyCohortLimitMaximumV3 * 30,
  runMaximumMilliCredits:
    strategyRouteMaximumCountV3 * strategyCompanyCohortLimitMaximumV3 * 30,
  searchResponseByteLimit: 2 * 1024 * 1024,
  searchFields: Object.freeze([
    "crustdata_company_id",
    "basic_info.name",
    "headcount.total",
    "headcount.growth_percent",
    "funding.last_round_type",
    "funding.last_fundraise_date",
    "revenue.acquisition_status",
  ] as const),
  /** Largest companies first, provider identity breaking ties. */
  searchSorts: Object.freeze([
    Object.freeze({ field: "headcount.total", order: "desc" }),
    Object.freeze({ field: "crustdata_company_id", order: "asc" }),
  ] as const),
  /** A cohort's person conditions must fit beside the route's own filter. */
  personCohortIdentityMaximum: strategyCompanyCohortLimitMaximumV3,
} as const);

/** The reservation a Run pins: every profile plus every cohort company. */
export function strategyCompanyCohortRunReservationMilliCredits(
  input: Readonly<{ batchSize: number; companyLimits: readonly number[] }>,
): number {
  return (
    input.batchSize * strategyCompanyCohortPolicyV1.milliCreditsPerCompany +
    input.companyLimits.reduce(
      (total, limit) =>
        total + limit * strategyCompanyCohortPolicyV1.milliCreditsPerCompany,
      0,
    )
  );
}

const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return (
      Number.isFinite(parsed.valueOf()) &&
      parsed.toISOString().slice(0, 10) === value
    );
  });
const domainSchema = z
  .string()
  .regex(/^[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}$/u);
const literalSchema = z
  .string()
  .min(1)
  .max(120)
  .refine((value) => value === value.trim() && !/\p{Cc}/u.test(value));

function utf8Before(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const length = Math.min(leftBytes.length, rightBytes.length);
  for (let index = 0; index < length; index += 1) {
    const difference = leftBytes[index]! - rightBytes[index]!;
    if (difference !== 0) return difference < 0;
  }
  return leftBytes.length < rightBytes.length;
}

function sortedUnique<T extends z.ZodType<string>>(schema: T, maximum: number) {
  return z
    .array(schema)
    .min(1)
    .max(maximum)
    .refine(
      (values) =>
        values.every(
          (value, index) =>
            index === 0 || utf8Before(values[index - 1]!, value),
        ),
      { message: "Cohort values must be unique and sorted by UTF-8 bytes." },
    );
}

const anchorConditionSchema = z.discriminatedUnion("field", [
  z
    .object({
      field: z.literal("basic_info.name"),
      type: z.literal("in"),
      value: sortedUnique(
        literalSchema,
        strategyCompanyCohortNameMaximumCountV3,
      ),
    })
    .strict(),
  z
    .object({
      field: z.literal("basic_info.primary_domain"),
      type: z.literal("in"),
      value: sortedUnique(
        domainSchema,
        strategyCompanyCohortNameMaximumCountV3,
      ),
    })
    .strict(),
  z
    .object({
      field: z.literal("taxonomy.professional_network_industry"),
      type: z.literal("in"),
      value: sortedUnique(
        literalSchema,
        strategyCompanyCohortIndustryMaximumCountV3,
      ),
    })
    .strict(),
]);

const boundConditionSchema = z.union([
  z
    .object({
      field: z.literal("headcount.total"),
      type: z.enum(["=>", "=<"]),
      value: z.number().int().min(1).max(10_000_000),
    })
    .strict(),
  z
    .object({
      field: z.enum([
        "headcount.growth_percent.3m",
        "headcount.growth_percent.6m",
        "headcount.growth_percent.12m",
      ]),
      type: z.enum(["=>", "=<"]),
      value: z.number().int().min(-100).max(1000),
    })
    .strict(),
  z
    .object({
      field: z.literal("revenue.acquisition_status"),
      type: z.literal("="),
      value: z.literal("acquired"),
    })
    .strict(),
  z
    .object({
      field: z.literal("funding.last_fundraise_date"),
      type: z.literal("=<"),
      value: isoDateSchema,
    })
    .strict(),
]);

/**
 * The only Company Search a cohort route may send: any anchor, every bound,
 * the reviewed projection and order, and a limit of at most fifty.
 */
export const crustCompanyCohortSearchRequestSchema = z
  .object({
    fields: z.tuple([
      z.literal("crustdata_company_id"),
      z.literal("basic_info.name"),
      z.literal("headcount.total"),
      z.literal("headcount.growth_percent"),
      z.literal("funding.last_round_type"),
      z.literal("funding.last_fundraise_date"),
      z.literal("revenue.acquisition_status"),
    ]),
    filters: z
      .object({
        conditions: z
          .tuple([
            z
              .object({
                conditions: z.array(anchorConditionSchema).min(1).max(3),
                op: z.literal("or"),
              })
              .strict(),
          ])
          .rest(boundConditionSchema)
          .refine((conditions) => conditions.length <= 7),
        op: z.literal("and"),
      })
      .strict(),
    limit: z.number().int().min(1).max(strategyCompanyCohortLimitMaximumV3),
    sorts: z.tuple([
      z
        .object({
          field: z.literal("headcount.total"),
          order: z.literal("desc"),
        })
        .strict(),
      z
        .object({
          field: z.literal("crustdata_company_id"),
          order: z.literal("asc"),
        })
        .strict(),
    ]),
  })
  .strict();
export type CrustCompanyCohortSearchRequest = z.output<
  typeof crustCompanyCohortSearchRequestSchema
>;

const providerCompanyIdsSchema = z
  .array(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER))
  .min(1)
  .max(strategyCompanyCohortPolicyV1.personCohortIdentityMaximum)
  .refine(
    (ids) => ids.every((id, index) => index === 0 || ids[index - 1]! < id),
    { message: "Cohort company identities must be ascending and unique." },
  );

/** The person conditions a resolved cohort adds to its route's request. */
export const crustCompanyCohortPersonConditionSchema = z.union([
  z
    .object({
      field: z.literal("experience.employment_details.current.company_id"),
      type: z.literal("in"),
      value: providerCompanyIdsSchema,
    })
    .strict(),
  z
    .object({
      conditions: z.tuple([
        z
          .object({
            field: z.literal("experience.employment_details.past.company_id"),
            type: z.literal("in"),
            value: providerCompanyIdsSchema,
          })
          .strict(),
        z
          .object({
            field: z.literal("experience.employment_details.end_date"),
            type: z.literal("=>"),
            value: isoDateSchema,
          })
          .strict(),
      ]),
      op: z.literal("and"),
    })
    .strict(),
]);
export type CrustCompanyCohortPersonCondition = z.output<
  typeof crustCompanyCohortPersonConditionSchema
>;

/** Company-level match evidence only; the observation is employer-facts shaped. */
export const companyCohortObservationSchema =
  employerFactSearchObservationSchema;
export type CompanyCohortObservation = z.output<
  typeof companyCohortObservationSchema
>;

export const companyCohortOutcomes = Object.freeze([
  "resolved",
  "empty",
  "refused",
  "unknown",
] as const);
export type CompanyCohortOutcome = (typeof companyCohortOutcomes)[number];

const uuid = z.uuid();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);
const ordinal = z
  .number()
  .int()
  .min(0)
  .max(strategyRouteMaximumCountV3 - 1);

/** Worker admission of one route's Company Search. */
export const admitCompanyCohortCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("calling"),
        attemptId: uuid,
        claimToken: uuid,
        routeOrdinal: ordinal,
        request: crustCompanyCohortSearchRequestSchema,
        requestHash: sha256,
        maxCreditsMilli: z
          .number()
          .int()
          .min(30)
          .max(strategyCompanyCohortPolicyV1.routeMaximumMilliCredits),
        leaseExpiresAt: z.iso.datetime({ offset: true }),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("wait"),
        retryAfterMs: z.number().int().min(1).max(125_000),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("settled"),
        cohortOutcome: z.enum(companyCohortOutcomes),
        companyCount: z
          .number()
          .int()
          .min(0)
          .max(strategyCompanyCohortLimitMaximumV3),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.enum([
          "not_found",
          "stale",
          "inactive",
          "not_company_cohort",
          "capability_unavailable",
          "budget_exhausted",
        ]),
      })
      .strict(),
  ],
);
export type AdmitCompanyCohortCallResult = z.output<
  typeof admitCompanyCohortCallResultSchema
>;

export const settleCompanyCohortCallResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("settled"),
        attemptState: z.enum([
          "succeeded",
          "failed_before_dispatch",
          "refused",
          "unknown",
        ]),
        cohortOutcome: z.enum(companyCohortOutcomes),
        companyCount: z
          .number()
          .int()
          .min(0)
          .max(strategyCompanyCohortLimitMaximumV3),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.enum(["stale", "already_settled", "invalid_result"]),
      })
      .strict(),
  ],
);
export type SettleCompanyCohortCallResult = z.output<
  typeof settleCompanyCohortCallResultSchema
>;

export const refuseCompanyCohortRouteResultSchema = z
  .object({
    schemaVersion: z.literal(1),
    outcome: z.enum([
      "refused",
      "already_settled",
      "not_found",
      "stale",
      "not_company_cohort",
    ]),
  })
  .strict();
export type RefuseCompanyCohortRouteResult = z.output<
  typeof refuseCompanyCohortRouteResultSchema
>;

/**
 * A resolved cohort narrows its route's person template to the matched
 * companies, and nothing measured that narrowed request before PRO-203. One
 * fenced `limit: 1` Search counts it before the route's paid person Search; a
 * route whose narrowed pool is below the route minimum gives up its whole
 * share, and one below its limit keeps only the rows its pool can fill.
 */
export const companyCohortPersonPoolPolicyV1 = Object.freeze({
  schemaVersion: 1,
  probeMilliCredits: 30,
  minimumRouteRows: 25,
  rankedRouteRowMaximum: 100,
  filteredRouteRowMaximum: 500,
} as const);

/**
 * The probe ceiling a Run pins under the active route policy: the narrowed
 * count and, for a released cohort, its cohort-only count per cohort route.
 */
export function companyCohortPersonProbeRunMilliCredits(
  cohortRouteCount: number,
): number {
  return (
    cohortRouteCount * sourcingRunRoutePolicy.cohortProbeMilliCreditsPerRoute
  );
}

/**
 * Which request a Run route's `limit: 1` count measures: the narrowed person
 * request, or a released cohort's cohort condition alone.
 */
export const companyCohortPersonProbeScopes = Object.freeze([
  "narrowed",
  "cohort_only",
] as const);
export type CompanyCohortPersonProbeScope =
  (typeof companyCohortPersonProbeScopes)[number];

/**
 * Why a released cohort's narrowed pool was below the route minimum: the
 * cohort condition alone also counted below it, or it counted enough people
 * and the route template excluded them.
 */
export const sourcingRunRouteEmptyPoolCauses = Object.freeze([
  "cohort_pool_below_minimum",
  "template_excludes_cohort",
] as const);
export type SourcingRunRouteEmptyPoolCause =
  (typeof sourcingRunRouteEmptyPoolCauses)[number];

/** Worker admission of one resolved cohort route's person-pool count. */
export const admitCompanyCohortPersonProbeResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("admitted"),
        probeId: uuid,
        attemptId: uuid,
        claimToken: uuid,
        routeOrdinal: ordinal,
        compilerId: z.literal("strategy-crustdata-compiler-v3"),
        mappingContractId: z.literal(strategyCrustdataMappingContractIdV3),
        request: strategyPoolProbeWireRequestSchema,
        requestHash: sha256,
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("measured"),
        totalCount: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("unmeasured"),
        reasonCode: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/u),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("wait"),
        retryAfterMs: z.number().int().min(1).max(125_000),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.enum([
          "not_found",
          "stale",
          "inactive",
          "not_company_cohort",
          "not_resolved",
          "not_required",
        ]),
      })
      .strict(),
  ],
);
export type AdmitCompanyCohortPersonProbeResult = z.output<
  typeof admitCompanyCohortPersonProbeResultSchema
>;

/**
 * Why a route's dispatched limit differs from, or equals, its planned share.
 * A released route never searches people; its rows go to the other routes in
 * proportion to their shares, within each route's row maximum.
 */
export const sourcingRunRouteAllocationReasons = Object.freeze([
  "unchanged",
  "received_share",
  "released_empty_cohort",
  "released_empty_pool",
  "trimmed_to_pool",
] as const);
export type SourcingRunRouteAllocationReason =
  (typeof sourcingRunRouteAllocationReasons)[number];

export const sourcingRunRouteAllocationSchema = z
  .object({
    routeOrdinal: ordinal,
    plannedLimit: z.number().int().min(1).max(500),
    effectiveLimit: z.number().int().min(0).max(500),
    reason: z.enum(sourcingRunRouteAllocationReasons),
    personPoolTotal: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
    /** The per-route row minimum of the route policy the Run pinned. */
    minimumLimit: z.number().int().min(1).max(100),
    /** A released cohort's cohort condition counted alone, once settled. */
    cohortPoolTotal: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
    emptyPoolCause: z.enum(sourcingRunRouteEmptyPoolCauses).nullable(),
  })
  .strict()
  .refine(
    (route) =>
      route.reason === "unchanged"
        ? route.effectiveLimit === route.plannedLimit
        : route.reason === "received_share"
          ? route.effectiveLimit > route.plannedLimit
          : route.reason === "trimmed_to_pool"
            ? route.effectiveLimit < route.plannedLimit &&
              route.effectiveLimit === route.personPoolTotal
            : route.effectiveLimit === 0,
    { message: "A route allocation must agree with its reason." },
  )
  .refine(
    (route) =>
      (route.cohortPoolTotal === null) === (route.emptyPoolCause === null) &&
      (route.emptyPoolCause === null ||
        (route.reason === "released_empty_pool" &&
          route.emptyPoolCause ===
            ((route.cohortPoolTotal ?? 0) < route.minimumLimit
              ? "cohort_pool_below_minimum"
              : "template_excludes_cohort"))),
    { message: "A released cohort's cause must agree with its counts." },
  );
export type SourcingRunRouteAllocation = z.output<
  typeof sourcingRunRouteAllocationSchema
>;

/** The frozen, deterministic per-generation route allocation of one Run. */
export const allocateSourcingRunRoutesResultSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("allocated"),
        unabsorbedCount: z.number().int().min(0).max(500),
        routes: z
          .array(sourcingRunRouteAllocationSchema)
          .min(1)
          .max(strategyRouteMaximumCountV3)
          .refine(
            (routes) =>
              routes.every((route, index) => route.routeOrdinal === index),
            { message: "Route ordinals must be contiguous from zero." },
          ),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.literal("wait"),
        retryAfterMs: z.number().int().min(1).max(125_000),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(1),
        outcome: z.enum(["not_found", "stale", "incomplete"]),
      })
      .strict(),
  ],
);
export type AllocateSourcingRunRoutesResult = z.output<
  typeof allocateSourcingRunRoutesResultSchema
>;

/**
 * The Member-visible summary of one frozen cohort: company names and
 * company-level evidence, never provider company identifiers.
 */
export const sourcingRunRouteCohortSummarySchema = z
  .object({
    outcome: z.enum(companyCohortOutcomes),
    companyCount: z
      .number()
      .int()
      .min(0)
      .max(strategyCompanyCohortLimitMaximumV3),
    providerTotalCount: z.number().int().min(0).nullable(),
    refusalCode: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,79}$/u)
      .nullable(),
    companies: z
      .array(
        z
          .object({
            companyName: z.string().min(1).max(500).nullable(),
            headcountTotal: z.number().int().min(0).nullable(),
          })
          .strict(),
      )
      .max(strategyCompanyCohortLimitMaximumV3),
  })
  .strict();
export type SourcingRunRouteCohortSummary = z.output<
  typeof sourcingRunRouteCohortSummarySchema
>;

export const sourcingRunRouteCohortPlanSchema = z
  .object({
    employment: z.enum(strategyCompanyCohortEmploymentsV3),
    leftWithinMonths: z.number().int().min(1).max(24).nullable(),
    companyLimit: z
      .number()
      .int()
      .min(1)
      .max(strategyCompanyCohortLimitMaximumV3),
  })
  .strict();
