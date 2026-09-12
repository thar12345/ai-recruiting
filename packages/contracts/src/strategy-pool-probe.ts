import { strategyRouteMaximumCountV3 } from "@provena/domain";
import { z } from "zod";

import { strategyCrustdataMappingContractIdV3 } from "./strategy.ts";
import { strategyCrustdataWireFilterSchemaV3 } from "./strategy-crustdata.ts";

/**
 * Reviewed bounds for one explicit pool-size estimate: one `limit: 1` Search
 * per retrieval route whose only retained evidence is `total_count`.
 */
export const strategyPoolProbePolicyV1 = Object.freeze({
  schemaVersion: 1,
  limit: 1,
  requestCardinality: 1,
  maximumCreditsMilli: 30,
  maximumRoutes: strategyRouteMaximumCountV3,
  cacheTtlHours: 24,
  broadPoolAbove: 50_000,
  narrowPoolBelow: 50,
  /** One Search permit per 30 requests a minute, plus scheduling slack. */
  routeAdmissionWaitMilliseconds: 2_100,
} as const);

export const strategyPoolSizeBands = Object.freeze([
  "too_broad",
  "too_narrow",
  "within_range",
] as const);
export type StrategyPoolSizeBand = (typeof strategyPoolSizeBands)[number];

export function classifyStrategyPoolSize(
  totalCount: number,
): StrategyPoolSizeBand {
  if (totalCount > strategyPoolProbePolicyV1.broadPoolAbove) return "too_broad";
  if (totalCount < strategyPoolProbePolicyV1.narrowPoolBelow)
    return "too_narrow";
  return "within_range";
}

const uuid = z.uuid();
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const timestamp = z.iso.datetime({ offset: true });
const sha256 = z.string().regex(/^[0-9a-f]{64}$/u);

/** The only request shape the pool probe adapter may send. */
export const strategyPoolProbeWireRequestSchema = z
  .object({
    fields: z.tuple([z.literal("crustdata_person_id")]),
    // The V3 wire schema is a superset, so frozen V2 probe requests still parse.
    filters: strategyCrustdataWireFilterSchemaV3,
    limit: z.literal(strategyPoolProbePolicyV1.limit),
    sorts: z.tuple([
      z
        .object({
          field: z.literal("crustdata_person_id"),
          order: z.literal("asc"),
        })
        .strict(),
    ]),
  })
  .strict();
export type StrategyPoolProbeWireRequest = z.output<
  typeof strategyPoolProbeWireRequestSchema
>;

/** Identifiers only cross from the web server into workflows. */
export const strategyPoolProbeRequestSchema = z
  .object({
    actorAuthUserId: uuid,
    actorMemberId: uuid,
    roleId: uuid,
    strategyVersionId: uuid,
    correlationId: uuid,
  })
  .strict();
export type StrategyPoolProbeRequest = z.output<
  typeof strategyPoolProbeRequestSchema
>;

export const strategyPoolProbeOutcomes = Object.freeze([
  "estimated",
  "waiting",
  "forbidden",
  "stale",
  "unavailable",
] as const);
export type StrategyPoolProbeOutcome =
  (typeof strategyPoolProbeOutcomes)[number];

const estimateIsCoherent = (
  value: Readonly<{
    outcome: StrategyPoolProbeOutcome;
    totalCount: number | null;
    observedAt: string | null;
  }>,
) =>
  value.outcome === "estimated"
    ? value.totalCount !== null && value.observedAt !== null
    : value.totalCount === null && value.observedAt === null;

/** One retrieval route's count; the whole-root route of unrouted content has no id. */
export const strategyPoolProbeRouteResultSchema = z
  .object({
    routeId: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,63}$/u)
      .nullable(),
    intent: z.string().min(1).max(320).nullable(),
    outcome: z.enum(strategyPoolProbeOutcomes),
    totalCount: count.nullable(),
    observedAt: timestamp.nullable(),
  })
  .strict()
  .refine(estimateIsCoherent);
export type StrategyPoolProbeRouteResult = z.output<
  typeof strategyPoolProbeRouteResultSchema
>;

/**
 * The action estimates every route. Its total is the sum of route counts when
 * every route was counted: routes may share people, so it is an upper bound.
 */
export const strategyPoolProbeResponseSchema = z
  .object({
    outcome: z.enum(strategyPoolProbeOutcomes),
    totalCount: count.nullable(),
    observedAt: timestamp.nullable(),
    routes: z
      .array(strategyPoolProbeRouteResultSchema)
      .max(strategyPoolProbePolicyV1.maximumRoutes),
  })
  .strict()
  .refine(estimateIsCoherent)
  .refine(
    (value) =>
      value.outcome !== "estimated" ||
      (value.routes.length > 0 &&
        value.routes.every((route) => route.outcome === "estimated")),
  );
export type StrategyPoolProbeResponse = z.output<
  typeof strategyPoolProbeResponseSchema
>;

export const strategyPoolProbeBasisSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      outcome: z.literal("ready"),
      asOfDateUtc: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
      filtersSchemaVersion: z.literal(3),
      mappingContractId: z.literal(strategyCrustdataMappingContractIdV3),
      filters: z.unknown(),
    })
    .strict(),
  z.object({ outcome: z.enum(["forbidden", "stale", "unavailable"]) }).strict(),
]);
export type StrategyPoolProbeBasis = z.output<
  typeof strategyPoolProbeBasisSchema
>;

export const strategyPoolProbeAdmissionSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        outcome: z.literal("admitted"),
        probeId: uuid,
        attemptId: uuid,
        claimToken: uuid,
        requestHash: sha256,
      })
      .strict(),
    z
      .object({
        outcome: z.literal("cached"),
        probeId: uuid,
        totalCount: count,
        observedAt: timestamp,
      })
      .strict(),
    z
      .object({
        outcome: z.enum(["waiting", "forbidden", "stale", "unavailable"]),
      })
      .strict(),
  ],
);
export type StrategyPoolProbeAdmission = z.output<
  typeof strategyPoolProbeAdmissionSchema
>;

/** Provider evidence retained durably; profiles never cross this boundary. */
export const strategyPoolProbeObservationSchema = z
  .object({
    providerDispatched: z.boolean(),
    providerOutcome: z.enum(["accepted", "failed", "ambiguous"]),
    totalCount: count.nullable(),
    creditsUsedMilli: count.nullable(),
    usageOutcome: z.enum(["known", "unknown", "not_dispatched"]),
    providerRequestId: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,200}$/u)
      .nullable(),
    providerErrorCode: z
      .string()
      .regex(/^[a-z][a-z0-9_]{0,79}$/u)
      .nullable(),
    retryAfterMs: z.number().int().min(0).max(86_400_250).nullable(),
  })
  .strict()
  .refine((value) => {
    if (!value.providerDispatched)
      return (
        value.providerOutcome === "failed" &&
        value.usageOutcome === "not_dispatched" &&
        value.creditsUsedMilli === null &&
        value.totalCount === null &&
        value.providerRequestId === null &&
        value.providerErrorCode !== null
      );
    if (value.usageOutcome === "not_dispatched") return false;
    if ((value.usageOutcome === "known") !== (value.creditsUsedMilli !== null))
      return false;
    return value.providerOutcome === "accepted"
      ? value.totalCount !== null && value.providerErrorCode === null
      : value.totalCount === null && value.providerErrorCode !== null;
  });
export type StrategyPoolProbeObservation = z.output<
  typeof strategyPoolProbeObservationSchema
>;

export const strategyPoolProbeSettlementSchema = z.discriminatedUnion(
  "outcome",
  [
    z
      .object({
        outcome: z.literal("recorded"),
        status: z.enum(["succeeded", "failed", "unknown"]),
        totalCount: count.nullable(),
        observedAt: timestamp,
      })
      .strict()
      .refine(
        (value) =>
          (value.status === "succeeded") === (value.totalCount !== null),
      ),
    z.object({ outcome: z.literal("stale") }).strict(),
  ],
);
export type StrategyPoolProbeSettlement = z.output<
  typeof strategyPoolProbeSettlementSchema
>;
