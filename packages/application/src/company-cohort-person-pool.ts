import {
  admitCompanyCohortPersonProbeResultSchema,
  allocateSourcingRunRoutesResultSchema,
  companyCohortPersonProbeScopes,
  strategyPoolProbeObservationSchema,
  type AdmitCompanyCohortPersonProbeResult,
  type CompanyCohortPersonProbeScope,
  type AllocateSourcingRunRoutesResult,
  type StrategyPoolProbeObservation,
  type StrategyPoolProbeSettlement,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import type { CompanyCohortCommand } from "./company-cohort-search.ts";
import {
  buildStrategyPoolProbeRequest,
  type SettleStrategyPoolProbeCommand,
  type StrategyPoolProbePort,
} from "./strategy-pool-probe.ts";

export type SourcingRunRouteAllocationCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

/**
 * Worker doors that count one resolved cohort's narrowed person request and
 * freeze the Run's route allocation once every cohort route is measured.
 */
export interface CompanyCohortPersonPoolStore {
  readonly admitCompanyCohortPersonProbe: (
    input: CompanyCohortCommand &
      Readonly<{ claimToken: string; scope: CompanyCohortPersonProbeScope }>,
  ) => Promise<AdmitCompanyCohortPersonProbeResult>;
  readonly settleStrategyPoolProbe: (
    input: SettleStrategyPoolProbeCommand,
  ) => Promise<StrategyPoolProbeSettlement>;
  readonly allocateSourcingRunRoutes: (
    input: SourcingRunRouteAllocationCommand,
  ) => Promise<AllocateSourcingRunRoutesResult>;
}

/** Repository parsers: a database answer outside the closed contract is an error. */
export function parseAdmitCompanyCohortPersonProbeResult(
  value: unknown,
): AdmitCompanyCohortPersonProbeResult {
  const parsed = admitCompanyCohortPersonProbeResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid company cohort person probe admission response.");
  return parsed.data;
}

export function parseAllocateSourcingRunRoutesResult(
  value: unknown,
): AllocateSourcingRunRoutesResult {
  const parsed = allocateSourcingRunRoutesResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid Sourcing Run route allocation response.");
  return parsed.data;
}

/** Counts and closed codes only; no request or profile crosses a step. */
export type ProbeCompanyCohortPersonPoolResult =
  | Readonly<{ outcome: "measured"; totalCount: number }>
  | Readonly<{ outcome: "unmeasured" }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome:
        | "not_found"
        | "stale"
        | "inactive"
        | "not_company_cohort"
        | "not_resolved"
        | "not_required"
        | "unavailable";
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function validRunCommand(input: SourcingRunRouteAllocationCommand): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    canonicalUuidPattern.test(input.sourcingRunId) &&
    canonicalUuidPattern.test(input.correlationId) &&
    Number.isSafeInteger(input.expectedGeneration) &&
    input.expectedGeneration > 0
  );
}

function validRouteCommand(input: CompanyCohortCommand): boolean {
  return (
    validRunCommand(input) &&
    Object.keys(input).sort().join(",") ===
      "correlationId,expectedGeneration,routeOrdinal,sourcingRunId" &&
    Number.isSafeInteger(input.routeOrdinal) &&
    input.routeOrdinal >= 0 &&
    input.routeOrdinal <= 3
  );
}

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

const refusedBeforeDispatch: StrategyPoolProbeObservation = Object.freeze({
  providerDispatched: false,
  providerOutcome: "failed",
  totalCount: null,
  creditsUsedMilli: null,
  usageOutcome: "not_dispatched",
  providerRequestId: null,
  providerErrorCode: "provider_invalid_request",
  retryAfterMs: null,
});

/**
 * Count one resolved cohort route's narrowed person request with one fenced
 * `limit: 1` Search before its paid person Search. The database builds the
 * request from the frozen cohort; the worker re-derives its identity and never
 * sends a request whose hash differs. A committed `calling` probe is sent at
 * most once, and a transport retry re-enters admission, which answers the
 * settled count, waits or records the ambiguous call as unmeasured.
 */
export async function probeCompanyCohortPersonPool(
  ports: Readonly<{
    newClaimToken: () => string;
    provider: StrategyPoolProbePort;
    store: CompanyCohortPersonPoolStore;
  }>,
  command: CompanyCohortCommand,
  scope: CompanyCohortPersonProbeScope = "narrowed",
): Promise<ProbeCompanyCohortPersonPoolResult> {
  if (
    !validRouteCommand(command) ||
    !companyCohortPersonProbeScopes.includes(scope)
  )
    return { outcome: "unavailable" };
  const claimToken = ports.newClaimToken();
  if (!canonicalUuidPattern.test(claimToken)) return { outcome: "unavailable" };
  const admission = await ports.store.admitCompanyCohortPersonProbe({
    ...command,
    claimToken,
    scope,
  });
  switch (admission.outcome) {
    case "admitted":
      break;
    case "measured":
      return { outcome: "measured", totalCount: admission.totalCount };
    case "unmeasured":
      return { outcome: "unmeasured" };
    case "wait":
      return { outcome: "wait", retryAfterMs: admission.retryAfterMs };
    default:
      return { outcome: admission.outcome };
  }
  const rebuilt = await buildStrategyPoolProbeRequest({
    compilerId: admission.compilerId,
    mappingContractId: admission.mappingContractId,
    wireFilter: admission.request.filters,
  });
  let observation: StrategyPoolProbeObservation;
  if (
    admission.routeOrdinal !== command.routeOrdinal ||
    admission.claimToken !== claimToken ||
    rebuilt.requestHash !== admission.requestHash ||
    canonicalStrategyJson(rebuilt.request) !==
      canonicalStrategyJson(admission.request)
  ) {
    observation = refusedBeforeDispatch;
  } else {
    try {
      const parsed = strategyPoolProbeObservationSchema.safeParse(
        await ports.provider.probe(rebuilt.request),
      );
      observation = parsed.success ? parsed.data : ambiguousObservation;
    } catch {
      observation = ambiguousObservation;
    }
  }
  // Settlement errors propagate: retrying the call could count twice.
  const settled = await ports.store.settleStrategyPoolProbe({
    attemptId: admission.attemptId,
    claimToken: admission.claimToken,
    observation,
    probeId: admission.probeId,
  });
  if (settled.outcome !== "recorded") return { outcome: "stale" };
  return settled.status === "succeeded" && settled.totalCount !== null
    ? { outcome: "measured", totalCount: settled.totalCount }
    : { outcome: "unmeasured" };
}

/**
 * Freeze the Run's per-route dispatch limits from the durable cohort and
 * person-pool evidence. Replays answer the same frozen allocation.
 */
export async function allocateSourcingRunRoutes(
  store: CompanyCohortPersonPoolStore,
  command: SourcingRunRouteAllocationCommand,
): Promise<
  AllocateSourcingRunRoutesResult | Readonly<{ outcome: "unavailable" }>
> {
  if (!validRunCommand(command)) return { outcome: "unavailable" };
  return store.allocateSourcingRunRoutes({
    correlationId: command.correlationId,
    expectedGeneration: command.expectedGeneration,
    sourcingRunId: command.sourcingRunId,
  });
}
