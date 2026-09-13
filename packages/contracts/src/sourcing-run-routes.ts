import {
  strategyCompanyCohortEmploymentsV3,
  strategyCompanyCohortLimitMaximumV3,
  strategyRouteKindsV3,
  strategyRouteMaximumCountV3,
  strategyRouteSortsV3,
  type StrategyRouteSortV3,
} from "@provena/domain";
import { z } from "zod";

import {
  sourcingCrustRankedSearchTransportRequestSchema,
  sourcingCrustRouteSortWires,
  sourcingCrustSearchTransportRequestSchema,
  sourcingRankedSearchRowMaximum,
  sourcingRunPolicyV1,
} from "./sourcing.ts";
import {
  sourcingRunRouteLimitFloor,
  sourcingRunRoutePolicy,
} from "./sourcing-run-route-policy.ts";
import { strategyCompanyCohortQueryV3Schema } from "./strategy.ts";
import {
  crustCompanyCohortSearchRequestSchema,
  sourcingRunRouteAllocationSchema,
  sourcingRunRouteCohortSummarySchema,
} from "./strategy-company-cohort.ts";

/**
 * Policy V2 lets one Run execute up to four named retrieval routes. The batch,
 * exclusion and cost rules are V1's; each route's Search is its own fenced
 * attempt whose limit is the route's share of the batch, never below the
 * active route policy's minimum.
 */
export const sourcingRunPolicyV2 = Object.freeze({
  ...sourcingRunPolicyV1,
  retrieval: Object.freeze({
    ...sourcingRunPolicyV1.retrieval,
    indexedSearchRequests: strategyRouteMaximumCountV3,
    routeLimitMinimum: sourcingRunRoutePolicy.minimumRouteLimit,
    duplicateAcrossRoutesReason: "duplicate_across_routes",
  }),
} as const);

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/u);
const filterKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);

const routeLimitSchema = (maximum: number) =>
  z.number().int().min(sourcingRunRouteLimitFloor).max(maximum);

const filteredRouteRequestSchema = sourcingCrustSearchTransportRequestSchema
  .omit({ post_processing: true })
  .extend({
    limit: routeLimitSchema(sourcingRunPolicyV1.requestedBatchSize.maximum),
  });

const rankedRouteRequestSchema = sourcingCrustRankedSearchTransportRequestSchema
  .omit({ post_processing: true })
  .extend({ limit: routeLimitSchema(sourcingRankedSearchRowMaximum) });

/** A route request is stored without exclusions; they are spliced in at dispatch. */
export const sourcingRunRouteRequestSchema = z.union([
  filteredRouteRequestSchema,
  rankedRouteRequestSchema,
]);

/** The dispatched route request: the stored request plus the Run's exclusions. */
export const sourcingCrustRouteSearchRequestSchema = z.union([
  sourcingCrustSearchTransportRequestSchema.extend({
    limit: routeLimitSchema(sourcingRunPolicyV1.requestedBatchSize.maximum),
  }),
  sourcingCrustRankedSearchTransportRequestSchema.extend({
    limit: routeLimitSchema(sourcingRankedSearchRowMaximum),
  }),
]);

const exclusionListSchema =
  sourcingCrustSearchTransportRequestSchema.shape.post_processing.unwrap().shape
    .exclude_profiles;

/**
 * A company cohort route freezes its compiled Company Search beside the same
 * person template a filtered route stores; the person request that targets
 * the resolved cohort exists only once the cohort is frozen.
 */
export const sourcingRunRouteCohortSchema = z
  .object({
    employment: z.enum(strategyCompanyCohortEmploymentsV3),
    leftWithinMonths: z.number().int().min(1).max(24).nullable(),
    companyQuery: strategyCompanyCohortQueryV3Schema,
    companyRequest: crustCompanyCohortSearchRequestSchema,
    companyRequestHash: sha256Schema,
  })
  .strict();

const routeOrdinalSchema = z
  .number()
  .int()
  .min(0)
  .max(strategyRouteMaximumCountV3 - 1);

const filteredRunRouteSchema = z
  .object({
    ordinal: routeOrdinalSchema,
    childId: filterKeySchema.nullable(),
    intent: z.string().min(1).max(320).nullable(),
    kind: z.literal("filtered"),
    cohort: z.null(),
    share: z.number().int().min(10).max(100),
    sort: z.enum(strategyRouteSortsV3),
    limit: z.number().int().min(1).max(500),
    filterHash: sha256Schema,
    request: filteredRouteRequestSchema,
    /** Hash of the dispatched request, exclusions included. */
    requestHash: sha256Schema,
  })
  .strict();

/** A ranked route always names one root child and never outgrows the fit window. */
const rankedRunRouteSchema = z
  .object({
    ordinal: routeOrdinalSchema,
    childId: filterKeySchema,
    intent: z.string().min(1).max(320),
    kind: z.literal("ranked"),
    cohort: z.null(),
    share: z.number().int().min(10).max(100),
    query: z.string().min(1).max(200),
    limit: routeLimitSchema(sourcingRankedSearchRowMaximum),
    filterHash: sha256Schema,
    request: rankedRouteRequestSchema,
    /** Hash of the dispatched request, exclusions included. */
    requestHash: sha256Schema,
  })
  .strict();

/**
 * A company cohort route names one root child and stores its person template
 * in its reviewed order, like a filtered route, beside its frozen cohort query.
 */
const companyCohortRunRouteSchema = z
  .object({
    ordinal: routeOrdinalSchema,
    childId: filterKeySchema,
    intent: z.string().min(1).max(320),
    kind: z.literal("company_cohort"),
    cohort: sourcingRunRouteCohortSchema,
    share: z.number().int().min(10).max(100),
    sort: z.enum(strategyRouteSortsV3),
    limit: routeLimitSchema(sourcingRunPolicyV1.requestedBatchSize.maximum),
    filterHash: sha256Schema,
    request: filteredRouteRequestSchema,
    /** Hash of the template dispatched with exclusions, before the cohort binds. */
    requestHash: sha256Schema,
  })
  .strict();

export const sourcingRunRouteSchema = z.discriminatedUnion("kind", [
  filteredRunRouteSchema,
  rankedRunRouteSchema,
  companyCohortRunRouteSchema,
]);

/**
 * One Run's frozen retrieval plan. Exclusions are stored once; every route's
 * limits sum to the requested batch, and each route keeps its reviewed order,
 * its reviewed ranking query or its reviewed company cohort.
 */
export const sourcingRunRoutesEnvelopeSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestedBatchSize: z
      .number()
      .int()
      .min(sourcingRunPolicyV1.requestedBatchSize.minimum)
      .max(sourcingRunPolicyV1.requestedBatchSize.maximum),
    excludedLinkedInProfileUrls: exclusionListSchema,
    routes: z
      .array(sourcingRunRouteSchema)
      .min(1)
      .max(strategyRouteMaximumCountV3),
  })
  .strict()
  .superRefine((envelope, context) => {
    const issue = (message: string, path: (string | number)[]) =>
      context.addIssue({ code: "custom", message, path });
    let limitTotal = 0;
    let shareTotal = 0;
    envelope.routes.forEach((route, index) => {
      limitTotal += route.limit;
      shareTotal += route.share;
      if (route.ordinal !== index)
        issue("Route ordinals must be contiguous from zero.", [
          "routes",
          index,
          "ordinal",
        ]);
      if (route.request.limit !== route.limit)
        issue("A route request must carry its route limit.", [
          "routes",
          index,
          "request",
          "limit",
        ]);
      if (route.kind === "ranked") {
        if (
          !("search" in route.request) ||
          route.request.search.query !== route.query
        )
          issue("A ranked route request must carry its reviewed query.", [
            "routes",
            index,
            "request",
            "search",
          ]);
      } else {
        if (
          !("sorts" in route.request) ||
          JSON.stringify(route.request.sorts) !==
            JSON.stringify(sourcingCrustRouteSortWires[route.sort])
        )
          issue("A route request must carry its reviewed sort.", [
            "routes",
            index,
            "request",
            "sorts",
          ]);
        if ((route.childId === null) !== (route.intent === null))
          issue("Only the implicit whole-root route has no child or intent.", [
            "routes",
            index,
          ]);
      }
      if (
        route.kind === "company_cohort" &&
        ((route.cohort.employment === "current") !==
          (route.cohort.leftWithinMonths === null) ||
          route.cohort.companyRequest.limit !==
            route.cohort.companyQuery.companyLimit)
      )
        issue("A cohort route must bind its query, variant and request.", [
          "routes",
          index,
          "cohort",
        ]);
      if (
        envelope.routes.length > 1 &&
        route.limit < sourcingRunPolicyV2.retrieval.routeLimitMinimum
      )
        issue("A route limit is below the policy minimum.", [
          "routes",
          index,
          "limit",
        ]);
    });
    if (
      envelope.routes.length > 1 &&
      envelope.routes.some((route) => route.childId === null)
    )
      issue("Named routes must each retrieve one root child.", ["routes"]);
    if (limitTotal !== envelope.requestedBatchSize)
      issue("Route limits must sum to the requested batch.", ["routes"]);
    if (shareTotal !== 100) issue("Route shares must sum to 100.", ["routes"]);
  });

export type SourcingRunRoute = z.output<typeof sourcingRunRouteSchema>;
export type SourcingRunRoutesEnvelope = z.output<
  typeof sourcingRunRoutesEnvelopeSchema
>;
export type SourcingRunRouteRequest = z.output<
  typeof sourcingRunRouteRequestSchema
>;
export type SourcingCrustRouteSearchRequest = z.output<
  typeof sourcingCrustRouteSearchRequestSchema
>;

/** The wire order a route sort compiles to. */
export function sourcingCrustRouteSortWire(sort: StrategyRouteSortV3) {
  return sourcingCrustRouteSortWires[sort];
}

export const sourcingRunRouteSearchStates = Object.freeze([
  "not_started",
  "reserved",
  "calling",
  "succeeded",
  "failed_before_dispatch",
  "refused",
  "unknown",
  "released",
] as const);

export const sourcingRunRouteIngestionStates = Object.freeze([
  "pending",
  "processing",
  "completed",
] as const);

const routeCountSchema = z.number().int().min(0).max(500);

/**
 * The provider's relevance tiers across one ranked route's selected receipt
 * rows. `unreported` counts rows the provider returned without a tier. This is
 * retrieval evidence about the query, never evidence about a profile.
 */
export const sourcingRunRouteRetrievalFitCountsSchema = z
  .object({
    strong: routeCountSchema,
    possible: routeCountSchema,
    weak: routeCountSchema,
    unreported: routeCountSchema,
  })
  .strict();

/**
 * One route's persisted retrieval progress. The probe total is the pool
 * estimate pinned when the Run was requested; the provider total is what that
 * route's own Search reported.
 */
export const sourcingRunRouteProgressSchema = z
  .object({
    ordinal: routeOrdinalSchema,
    childId: filterKeySchema.nullable(),
    intent: z.string().min(1).max(320).nullable(),
    kind: z.enum(strategyRouteKindsV3),
    cohortPlan: z
      .object({
        employment: z.enum(strategyCompanyCohortEmploymentsV3),
        leftWithinMonths: z.number().int().min(1).max(24).nullable(),
        companyLimit: z
          .number()
          .int()
          .min(1)
          .max(strategyCompanyCohortLimitMaximumV3),
      })
      .strict()
      .nullable(),
    /** The frozen cohort once resolved or refused; never provider identities. */
    cohort: sourcingRunRouteCohortSummarySchema.nullable(),
    /**
     * The limit this route dispatches once every cohort route was measured,
     * and why it differs from the planned share. Null before allocation and
     * for a Run without company cohort routes.
     */
    allocation: sourcingRunRouteAllocationSchema.nullable(),
    sort: z.enum(strategyRouteSortsV3).nullable(),
    query: z.string().min(1).max(200).nullable(),
    share: z.number().int().min(10).max(100),
    requestedLimit: z.number().int().min(1).max(500),
    probeTotalCount: z.number().int().min(0).nullable(),
    probeObservedAt: z.iso.datetime({ offset: true }).nullable(),
    searchState: z.enum(sourcingRunRouteSearchStates),
    attemptCount: z.number().int().min(0).max(2),
    replacementAuthorized: z.boolean(),
    providerTotalCount: z.number().int().min(0).nullable(),
    returnedCount: routeCountSchema.nullable(),
    ingestionState: z.enum(sourcingRunRouteIngestionStates).nullable(),
    ingestedCount: routeCountSchema,
    quarantinedCount: routeCountSchema,
    duplicateAcrossRoutesCount: routeCountSchema,
    retrievalFitCounts: sourcingRunRouteRetrievalFitCountsSchema.nullable(),
  })
  .strict()
  .refine(
    (route) =>
      (route.probeTotalCount === null) === (route.probeObservedAt === null),
    { message: "A pinned pool estimate carries its observation time." },
  )
  .refine((route) => (route.childId === null) === (route.intent === null), {
    message: "Only the implicit whole-root route has no child or intent.",
  })
  .refine(
    (route) =>
      route.kind === "ranked"
        ? route.sort === null && route.query !== null && route.childId !== null
        : route.sort !== null &&
          route.query === null &&
          route.retrievalFitCounts === null,
    { message: "A route carries the order or query of its own kind." },
  )
  .refine(
    (route) =>
      (route.kind === "company_cohort") === (route.cohortPlan !== null) &&
      (route.cohort === null || route.kind === "company_cohort"),
    {
      message: "Only a company cohort route carries a cohort plan and cohort.",
    },
  )
  .refine(
    (route) =>
      route.returnedCount === null ||
      route.ingestedCount + route.quarantinedCount <= route.returnedCount,
    { message: "Ingested and quarantined rows cannot exceed returned rows." },
  );

/** The protected per-route read of one exact Run. */
export const sourcingRunRoutesReadSchema = z.discriminatedUnion("outcome", [
  z
    .object({
      schemaVersion: z.literal(1),
      outcome: z.literal("available"),
      sourcingRunId: z.uuid(),
      routes: z
        .array(sourcingRunRouteProgressSchema)
        .min(1)
        .max(strategyRouteMaximumCountV3)
        .refine(
          (routes) => routes.every((route, index) => route.ordinal === index),
          { message: "Route ordinals must be contiguous from zero." },
        ),
    })
    .strict(),
  z
    .object({
      schemaVersion: z.literal(1),
      outcome: z.enum(["forbidden", "not_found"]),
    })
    .strict(),
]);

export type SourcingRunRouteProgress = z.output<
  typeof sourcingRunRouteProgressSchema
>;
export type SourcingRunRouteRetrievalFitCounts = z.output<
  typeof sourcingRunRouteRetrievalFitCountsSchema
>;
export type SourcingRunRoutesRead = z.output<
  typeof sourcingRunRoutesReadSchema
>;
export type SourcingRunRouteSearchState =
  (typeof sourcingRunRouteSearchStates)[number];
