import {
  strategyCrustdataApiVersion,
  strategyPoolProbeAdmissionSchema,
  strategyPoolProbeBasisSchema,
  strategyPoolProbeObservationSchema,
  strategyPoolProbePolicyV1,
  strategyPoolProbeRequestSchema,
  strategyPoolProbeSettlementSchema,
  strategyPoolProbeWireRequestSchema,
  type StrategyPoolProbeAdmission,
  type StrategyPoolProbeBasis,
  type StrategyPoolProbeObservation,
  type StrategyPoolProbeOutcome,
  type StrategyPoolProbeRequest,
  type StrategyPoolProbeResponse,
  type StrategyPoolProbeRouteResult,
  type StrategyPoolProbeSettlement,
  type StrategyPoolProbeWireRequest,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
  type CompiledStrategyCrustdataFilters,
  type CompiledStrategyCrustdataRoute,
} from "./strategy-crustdata-compiler.ts";

export type AdmitStrategyPoolProbeCommand = StrategyPoolProbeRequest &
  Readonly<{
    asOfDateUtc: string;
    claimToken: string;
    compilerId: string;
    filterHash: string;
    mappingContractId: string;
    requestHash: string;
    /** The named route's root child, or null for the whole-root route. */
    routeId: string | null;
  }>;

export type SettleStrategyPoolProbeCommand = Readonly<{
  attemptId: string;
  claimToken: string;
  observation: StrategyPoolProbeObservation;
  probeId: string;
}>;

export interface StrategyPoolProbeStore {
  readonly loadStrategyPoolProbeBasis: (
    input: StrategyPoolProbeRequest,
  ) => Promise<StrategyPoolProbeBasis>;
  readonly admitStrategyPoolProbe: (
    input: AdmitStrategyPoolProbeCommand,
  ) => Promise<StrategyPoolProbeAdmission>;
  readonly settleStrategyPoolProbe: (
    input: SettleStrategyPoolProbeCommand,
  ) => Promise<StrategyPoolProbeSettlement>;
}

export interface StrategyPoolProbePort {
  readonly probe: (
    request: StrategyPoolProbeWireRequest,
  ) => Promise<StrategyPoolProbeObservation>;
}

export const unavailableStrategyPoolProbe: StrategyPoolProbePort =
  Object.freeze({
    probe: async () =>
      Object.freeze({
        providerDispatched: false,
        providerOutcome: "failed" as const,
        totalCount: null,
        creditsUsedMilli: null,
        usageOutcome: "not_dispatched" as const,
        providerRequestId: null,
        providerErrorCode: "provider_not_configured",
        retryAfterMs: null,
      }),
  });

/** A failure after the calling fence may have dispatched: retain liability. */
const ambiguousObservation: StrategyPoolProbeObservation = Object.freeze({
  providerDispatched: true,
  providerOutcome: "ambiguous",
  totalCount: null,
  creditsUsedMilli: null,
  usageOutcome: "unknown",
  providerRequestId: null,
  providerErrorCode: "provider_call_ambiguous",
  retryAfterMs: null,
});

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function routeResult(
  route: Pick<CompiledStrategyCrustdataRoute, "childId" | "intent">,
  outcome: StrategyPoolProbeOutcome,
  estimate: Readonly<{ observedAt: string; totalCount: number }> | null = null,
): StrategyPoolProbeRouteResult {
  return Object.freeze({
    routeId: route.childId,
    intent: route.intent,
    outcome:
      estimate === null && outcome === "estimated" ? "unavailable" : outcome,
    totalCount: estimate?.totalCount ?? null,
    observedAt: estimate?.observedAt ?? null,
  });
}

const outcomePrecedence: readonly StrategyPoolProbeOutcome[] = Object.freeze([
  "forbidden",
  "stale",
  "waiting",
  "unavailable",
]);

/**
 * Combine route counts. Every route must be counted for an estimate; the sum
 * is an upper bound because one person can match more than one route.
 */
export function combineStrategyPoolProbeRoutes(
  routes: readonly StrategyPoolProbeRouteResult[],
): StrategyPoolProbeResponse {
  const frozenRoutes = [...routes];
  const counted = routes.every(
    (route) =>
      route.outcome === "estimated" &&
      route.totalCount !== null &&
      route.observedAt !== null,
  );
  if (routes.length === 0 || !counted) {
    const outcome =
      outcomePrecedence.find((candidate) =>
        routes.some((route) => route.outcome === candidate),
      ) ?? "unavailable";
    return Object.freeze({
      outcome,
      totalCount: null,
      observedAt: null,
      routes: frozenRoutes,
    });
  }
  return Object.freeze({
    outcome: "estimated" as const,
    totalCount: routes.reduce(
      (total, route) => total + (route.totalCount ?? 0),
      0,
    ),
    observedAt: routes.map((route) => route.observedAt ?? "").sort()[0]!,
    routes: frozenRoutes,
  });
}

/** Build the closed `limit: 1` count request and its durable identity. */
export async function buildStrategyPoolProbeRequest(
  compiled: Pick<
    CompiledStrategyCrustdataFilters,
    "compilerId" | "mappingContractId" | "wireFilter"
  >,
): Promise<
  Readonly<{ request: StrategyPoolProbeWireRequest; requestHash: string }>
> {
  const request = strategyPoolProbeWireRequestSchema.parse({
    fields: ["crustdata_person_id"],
    filters: compiled.wireFilter,
    limit: strategyPoolProbePolicyV1.limit,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
  });
  const requestHash = await sha256(
    canonicalStrategyJson({
      apiVersion: strategyCrustdataApiVersion,
      compilerId: compiled.compilerId,
      mappingContractId: compiled.mappingContractId,
      purpose: "strategy_pool_probe",
      request,
      schemaVersion: strategyPoolProbePolicyV1.schemaVersion,
    }),
  );
  return Object.freeze({ request, requestHash });
}

export type StrategyRoutePoolProbeAdmission = (
  input: Readonly<{
    claimToken: string;
    filterHash: string;
    requestHash: string;
    route: CompiledStrategyCrustdataRoute;
  }>,
) => Promise<StrategyPoolProbeAdmission>;

/**
 * Count each compiled route with at most one fenced `limit: 1` Search. A route
 * whose admission waits for the shared Search permit is retried once after the
 * reviewed spacing; nothing is retried after a possible dispatch.
 */
export async function probeStrategyCrustdataRoutes(
  input: Readonly<{
    compiled: CompiledStrategyCrustdataFilters;
    routes: readonly CompiledStrategyCrustdataRoute[];
  }>,
  ports: Readonly<{
    admit: StrategyRoutePoolProbeAdmission;
    newClaimToken: () => string;
    provider: StrategyPoolProbePort;
    settle: StrategyPoolProbeStore["settleStrategyPoolProbe"];
    sleep?: (milliseconds: number) => Promise<void>;
  }>,
): Promise<readonly StrategyPoolProbeRouteResult[]> {
  const results: StrategyPoolProbeRouteResult[] = [];
  for (const route of input.routes.slice(
    0,
    strategyPoolProbePolicyV1.maximumRoutes,
  )) {
    const { request, requestHash } = await buildStrategyPoolProbeRequest({
      compilerId: input.compiled.compilerId,
      mappingContractId: input.compiled.mappingContractId,
      wireFilter: route.wireFilter,
    });
    let admission = await ports.admit({
      claimToken: ports.newClaimToken(),
      filterHash: route.filterHash,
      requestHash,
      route,
    });
    if (admission.outcome === "waiting" && ports.sleep !== undefined) {
      await ports.sleep(
        strategyPoolProbePolicyV1.routeAdmissionWaitMilliseconds,
      );
      admission = await ports.admit({
        claimToken: ports.newClaimToken(),
        filterHash: route.filterHash,
        requestHash,
        route,
      });
    }
    if (admission.outcome === "cached") {
      results.push(routeResult(route, "estimated", admission));
      continue;
    }
    if (admission.outcome !== "admitted") {
      results.push(routeResult(route, admission.outcome));
      // A refused route never lets a later route spend.
      if (admission.outcome === "forbidden" || admission.outcome === "stale")
        break;
      continue;
    }
    if (admission.requestHash !== requestHash) {
      results.push(routeResult(route, "stale"));
      break;
    }
    let observation: StrategyPoolProbeObservation;
    try {
      const parsed = strategyPoolProbeObservationSchema.safeParse(
        await ports.provider.probe(request),
      );
      observation = parsed.success ? parsed.data : ambiguousObservation;
    } catch {
      observation = ambiguousObservation;
    }
    const settled = await ports.settle({
      attemptId: admission.attemptId,
      claimToken: admission.claimToken,
      observation,
      probeId: admission.probeId,
    });
    if (settled.outcome !== "recorded") {
      results.push(routeResult(route, "stale"));
      break;
    }
    results.push(
      settled.status === "succeeded" && settled.totalCount !== null
        ? routeResult(route, "estimated", {
            observedAt: settled.observedAt,
            totalCount: settled.totalCount,
          })
        : routeResult(route, "unavailable"),
    );
    if (settled.status !== "succeeded") break;
  }
  return Object.freeze(results);
}

/**
 * One explicit Member estimate: at most one fenced `limit: 1` Search per
 * retrieval route, a 24-hour cache per exact request and no Strategy change.
 */
export async function estimateStrategyPoolSize(
  input: StrategyPoolProbeRequest,
  ports: Readonly<{
    newClaimToken: () => string;
    provider: StrategyPoolProbePort;
    sleep?: (milliseconds: number) => Promise<void>;
    store: StrategyPoolProbeStore;
  }>,
): Promise<StrategyPoolProbeResponse> {
  const parsedInput = strategyPoolProbeRequestSchema.safeParse(input);
  if (!parsedInput.success) return combineStrategyPoolProbeRoutes([]);
  const basis = await ports.store.loadStrategyPoolProbeBasis(parsedInput.data);
  if (basis.outcome !== "ready")
    return Object.freeze({
      outcome: basis.outcome,
      totalCount: null,
      observedAt: null,
      routes: [],
    });
  const filters = basis.filters as Parameters<
    typeof compileStrategyCrustdataFilters
  >[0]["filters"];
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc: basis.asOfDateUtc,
    filters,
    mappingContractId: basis.mappingContractId,
  });
  if (!compiled.ok) return combineStrategyPoolProbeRoutes([]);
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters,
  });
  if (!routes.ok) return combineStrategyPoolProbeRoutes([]);
  const results = await probeStrategyCrustdataRoutes(
    { compiled: compiled.value, routes: routes.value },
    {
      admit: ({ claimToken, filterHash, requestHash, route }) =>
        ports.store.admitStrategyPoolProbe({
          ...parsedInput.data,
          asOfDateUtc: basis.asOfDateUtc,
          claimToken,
          compilerId: compiled.value.compilerId,
          filterHash,
          mappingContractId: compiled.value.mappingContractId,
          requestHash,
          routeId: route.childId,
        }),
      newClaimToken: ports.newClaimToken,
      provider: ports.provider,
      settle: (command) => ports.store.settleStrategyPoolProbe(command),
      ...(ports.sleep === undefined ? {} : { sleep: ports.sleep }),
    },
  );
  const complete =
    results.length === routes.value.length
      ? results
      : [
          ...results,
          ...routes.value
            .slice(results.length)
            .map((route) => routeResult(route, "unavailable")),
        ];
  return combineStrategyPoolProbeRoutes(complete);
}

/** Validate protected database evidence at the application contract boundary. */
export function parseStrategyPoolProbeBasis(
  value: unknown,
): StrategyPoolProbeBasis {
  return strategyPoolProbeBasisSchema.parse(value);
}
export function parseStrategyPoolProbeAdmission(
  value: unknown,
): StrategyPoolProbeAdmission {
  return strategyPoolProbeAdmissionSchema.parse(value);
}
export function parseStrategyPoolProbeSettlement(
  value: unknown,
): StrategyPoolProbeSettlement {
  return strategyPoolProbeSettlementSchema.parse(value);
}
