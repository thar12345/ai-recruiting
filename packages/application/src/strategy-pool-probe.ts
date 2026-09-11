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
  type StrategyPoolProbeRequest,
  type StrategyPoolProbeResponse,
  type StrategyPoolProbeSettlement,
  type StrategyPoolProbeWireRequest,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import {
  compileStrategyCrustdataFilters,
  type CompiledStrategyCrustdataFilters,
} from "./strategy-crustdata-compiler.ts";

export type AdmitStrategyPoolProbeCommand = StrategyPoolProbeRequest &
  Readonly<{
    asOfDateUtc: string;
    claimToken: string;
    compilerId: string;
    filterHash: string;
    mappingContractId: string;
    requestHash: string;
    /** Null probes the whole compiled Strategy; per-route probes arrive with routes. */
    routeId: null;
  }>;

export interface StrategyPoolProbeStore {
  readonly loadStrategyPoolProbeBasis: (
    input: StrategyPoolProbeRequest,
  ) => Promise<StrategyPoolProbeBasis>;
  readonly admitStrategyPoolProbe: (
    input: AdmitStrategyPoolProbeCommand,
  ) => Promise<StrategyPoolProbeAdmission>;
  readonly settleStrategyPoolProbe: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
      observation: StrategyPoolProbeObservation;
      probeId: string;
    }>,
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

function response(
  outcome: StrategyPoolProbeResponse["outcome"],
  estimate: Readonly<{ observedAt: string; totalCount: number }> | null = null,
): StrategyPoolProbeResponse {
  return Object.freeze({
    outcome,
    totalCount: estimate?.totalCount ?? null,
    observedAt: estimate?.observedAt ?? null,
  });
}

/** Build the closed `limit: 1` count request and its durable identity. */
export async function buildStrategyPoolProbeRequest(
  compiled: CompiledStrategyCrustdataFilters,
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

/**
 * One explicit Member estimate: at most one fenced `limit: 1` Search per
 * action, a 24-hour cache per exact request and no Strategy change.
 */
export async function estimateStrategyPoolSize(
  input: StrategyPoolProbeRequest,
  ports: Readonly<{
    newClaimToken: () => string;
    provider: StrategyPoolProbePort;
    store: StrategyPoolProbeStore;
  }>,
): Promise<StrategyPoolProbeResponse> {
  const parsedInput = strategyPoolProbeRequestSchema.safeParse(input);
  if (!parsedInput.success) return response("unavailable");
  const basis = await ports.store.loadStrategyPoolProbeBasis(parsedInput.data);
  if (basis.outcome !== "ready") return response(basis.outcome);
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc: basis.asOfDateUtc,
    filters: basis.filters as Parameters<
      typeof compileStrategyCrustdataFilters
    >[0]["filters"],
    mappingContractId: basis.mappingContractId,
  });
  if (!compiled.ok) return response("unavailable");
  const { request, requestHash } = await buildStrategyPoolProbeRequest(
    compiled.value,
  );
  const admission = await ports.store.admitStrategyPoolProbe({
    ...parsedInput.data,
    asOfDateUtc: basis.asOfDateUtc,
    claimToken: ports.newClaimToken(),
    compilerId: compiled.value.compilerId,
    filterHash: compiled.value.filterHash,
    mappingContractId: compiled.value.mappingContractId,
    requestHash,
    routeId: null,
  });
  if (admission.outcome === "cached") return response("estimated", admission);
  if (admission.outcome !== "admitted") return response(admission.outcome);
  if (admission.requestHash !== requestHash) return response("stale");

  let observation: StrategyPoolProbeObservation;
  try {
    const parsed = strategyPoolProbeObservationSchema.safeParse(
      await ports.provider.probe(request),
    );
    observation = parsed.success ? parsed.data : ambiguousObservation;
  } catch {
    observation = ambiguousObservation;
  }
  const settled = await ports.store.settleStrategyPoolProbe({
    attemptId: admission.attemptId,
    claimToken: admission.claimToken,
    observation,
    probeId: admission.probeId,
  });
  if (settled.outcome !== "recorded") return response("stale");
  return settled.status === "succeeded" && settled.totalCount !== null
    ? response("estimated", {
        observedAt: settled.observedAt,
        totalCount: settled.totalCount,
      })
    : response("unavailable");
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
