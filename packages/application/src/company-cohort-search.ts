import {
  admitCompanyCohortCallResultSchema,
  companyCohortObservationSchema,
  refuseCompanyCohortRouteResultSchema,
  settleCompanyCohortCallResultSchema,
  strategyCompanyCohortPolicyV1,
  strategyCrustdataApiVersion,
  type AdmitCompanyCohortCallResult,
  type CompanyCohortObservation,
  type CompanyCohortOutcome,
  type CrustCompanyCohortSearchRequest,
  type RefuseCompanyCohortRouteResult,
  type SettleCompanyCohortCallResult,
} from "@provena/contracts";
import { canonicalStrategyJson } from "@provena/domain";

import type {
  ProfessionalSearchCallContext,
  ProfessionalSearchErrorCode,
  ProfessionalSearchMetadata,
} from "./sourcing-search.ts";

export type CompanyCohortSearchReceipt = Readonly<{
  observations: readonly CompanyCohortObservation[];
  responseBytes: number;
  responseChecksum: string;
  totalCount: number | null;
}>;

export type CompanyCohortSearchOutcome =
  | Readonly<{
      outcome: "accepted";
      dispatched: true;
      metadata: ProfessionalSearchMetadata;
      value: CompanyCohortSearchReceipt;
    }>
  | Readonly<{
      outcome: "failed";
      dispatched: boolean;
      errorCode: ProfessionalSearchErrorCode;
      metadata: ProfessionalSearchMetadata;
    }>
  | Readonly<{
      outcome: "ambiguous";
      dispatched: true;
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: ProfessionalSearchMetadata;
    }>;

/** Exactly one bounded Company Search per call; no retry or paging. */
export interface CompanyCohortSearchPort {
  readonly provider: "crust";
  readonly searchCompanyCohort: (
    request: CrustCompanyCohortSearchRequest,
    context: ProfessionalSearchCallContext,
  ) => Promise<CompanyCohortSearchOutcome>;
}

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableCompanyCohortSearch: CompanyCohortSearchPort =
  Object.freeze({
    provider: "crust",
    searchCompanyCohort: async () =>
      Object.freeze({
        outcome: "failed" as const,
        errorCode: "provider_not_configured" as const,
        dispatched: false,
        metadata: unknownMetadata,
      }),
  });

export type CompanyCohortCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  routeOrdinal: number;
  correlationId: string;
}>;

export type CompanyCohortSettlement = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  dispatched: boolean;
  errorCode: ProfessionalSearchErrorCode | null;
  creditsUsedMilli: number | null;
  providerRequestId: string | null;
  retryAfterMs: number | null;
  responseChecksum: string | null;
  totalCount: number | null;
  observations: readonly CompanyCohortObservation[];
}>;

export interface CompanyCohortStore {
  readonly admitCompanyCohortCall: (
    input: CompanyCohortCommand,
  ) => Promise<AdmitCompanyCohortCallResult>;
  readonly settleCompanyCohortCall: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
      result: CompanyCohortSettlement;
    }>,
  ) => Promise<SettleCompanyCohortCallResult>;
  readonly refuseCompanyCohortRoute: (
    input: CompanyCohortCommand &
      Readonly<{
        refusalCode: "capability_disabled" | "capability_unavailable";
      }>,
  ) => Promise<RefuseCompanyCohortRouteResult>;
}

/** Repository parsers: a database answer outside the closed contract is an error. */
export function parseAdmitCompanyCohortCallResult(
  value: unknown,
): AdmitCompanyCohortCallResult {
  const parsed = admitCompanyCohortCallResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid company cohort admission response.");
  if (
    parsed.data.outcome === "calling" &&
    parsed.data.maxCreditsMilli !==
      parsed.data.request.limit * strategyCompanyCohortPolicyV1.milliCreditsPerCompany
  )
    throw new Error("Invalid company cohort admission response.");
  return parsed.data;
}

export function parseSettleCompanyCohortCallResult(
  value: unknown,
): SettleCompanyCohortCallResult {
  const parsed = settleCompanyCohortCallResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid company cohort settlement response.");
  return parsed.data;
}

export function parseRefuseCompanyCohortRouteResult(
  value: unknown,
): RefuseCompanyCohortRouteResult {
  const parsed = refuseCompanyCohortRouteResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid company cohort refusal response.");
  return parsed.data;
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const requestIdPattern = /^[A-Za-z0-9._:-]{1,200}$/u;
const errorCodes = new Set<ProfessionalSearchErrorCode>([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_response_oversized",
  "provider_response_over_cardinality",
]);

function validCommand(input: CompanyCohortCommand): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    Object.keys(input).sort().join(",") ===
      "correlationId,expectedGeneration,routeOrdinal,sourcingRunId" &&
    canonicalUuidPattern.test(input.sourcingRunId) &&
    canonicalUuidPattern.test(input.correlationId) &&
    Number.isSafeInteger(input.expectedGeneration) &&
    input.expectedGeneration > 0 &&
    Number.isSafeInteger(input.routeOrdinal) &&
    input.routeOrdinal >= 0 &&
    input.routeOrdinal <= 3
  );
}

function boundedInteger(value: unknown, maximum: number): number | null {
  return Number.isSafeInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= maximum
    ? (value as number)
    : null;
}

function safeMetadata(input: unknown): ProfessionalSearchMetadata {
  if (typeof input !== "object" || input === null) return unknownMetadata;
  const value = input as Record<string, unknown>;
  return Object.freeze({
    creditsUsedMilli: boundedInteger(
      value.creditsUsedMilli,
      Number.MAX_SAFE_INTEGER,
    ),
    privateRequestId:
      typeof value.privateRequestId === "string" &&
      requestIdPattern.test(value.privateRequestId)
        ? value.privateRequestId
        : null,
    rateRemaining: boundedInteger(value.rateRemaining, Number.MAX_SAFE_INTEGER),
    retryAfterMs: boundedInteger(value.retryAfterMs, 86_400_250),
  });
}

type ValidatedOutcome = Omit<
  CompanyCohortSettlement,
  "creditsUsedMilli" | "providerRequestId" | "retryAfterMs"
> &
  Readonly<{ metadata: ProfessionalSearchMetadata }>;

function malformed(metadata: ProfessionalSearchMetadata): ValidatedOutcome {
  return {
    outcome: "failed",
    dispatched: true,
    errorCode: "provider_response_malformed",
    metadata,
    responseChecksum: null,
    totalCount: null,
    observations: [],
  };
}

/** The adapter is untrusted: every company is re-validated against the request. */
function validateOutcome(raw: unknown, limit: number): ValidatedOutcome {
  if (typeof raw !== "object" || raw === null)
    return malformed(unknownMetadata);
  const value = raw as Record<string, unknown>;
  const metadata = safeMetadata(value.metadata);
  if (value.outcome === "accepted") {
    const receipt = value.value as Record<string, unknown> | null | undefined;
    if (
      value.dispatched !== true ||
      typeof receipt !== "object" ||
      receipt === null ||
      !Array.isArray(receipt.observations) ||
      receipt.observations.length > limit ||
      typeof receipt.responseChecksum !== "string" ||
      !sha256Pattern.test(receipt.responseChecksum) ||
      boundedInteger(
        receipt.responseBytes,
        strategyCompanyCohortPolicyV1.searchResponseByteLimit,
      ) === null ||
      (receipt.totalCount !== null &&
        boundedInteger(receipt.totalCount, Number.MAX_SAFE_INTEGER) === null)
    )
      return malformed(metadata);
    const seen = new Set<number>();
    const observations: CompanyCohortObservation[] = [];
    for (const candidate of receipt.observations) {
      const observation = companyCohortObservationSchema.safeParse(candidate);
      if (
        !observation.success ||
        seen.has(observation.data.providerCompanyId)
      )
        return malformed(metadata);
      seen.add(observation.data.providerCompanyId);
      observations.push(Object.freeze(observation.data));
    }
    return {
      outcome: "accepted",
      dispatched: true,
      errorCode: null,
      metadata,
      responseChecksum: receipt.responseChecksum,
      totalCount: receipt.totalCount as number | null,
      observations: Object.freeze(observations),
    };
  }
  if (
    value.outcome === "ambiguous" &&
    value.dispatched === true &&
    (value.errorCode === "provider_timeout" ||
      value.errorCode === "provider_unavailable")
  )
    return {
      outcome: "ambiguous",
      dispatched: true,
      errorCode: value.errorCode,
      metadata,
      responseChecksum: null,
      totalCount: null,
      observations: [],
    };
  if (
    value.outcome === "failed" &&
    typeof value.dispatched === "boolean" &&
    typeof value.errorCode === "string" &&
    errorCodes.has(value.errorCode as ProfessionalSearchErrorCode)
  )
    return {
      outcome: "failed",
      dispatched: value.dispatched,
      errorCode: value.errorCode as ProfessionalSearchErrorCode,
      metadata,
      responseChecksum: null,
      totalCount: null,
      observations: [],
    };
  return malformed(metadata);
}

async function sha256(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/** Identifiers, counts and closed codes only; no company fact crosses a step. */
export type ResolveCompanyCohortResult =
  | Readonly<{
      outcome: "settled";
      cohortOutcome: CompanyCohortOutcome;
      companyCount: number;
    }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome:
        | "not_found"
        | "stale"
        | "inactive"
        | "not_company_cohort"
        | "capability_unavailable"
        | "already_settled"
        | "unavailable";
    }>;

/**
 * Resolve one route's company cohort through the durable fence. A committed
 * `calling` attempt is dispatched at most once; a transport retry re-enters
 * admission, which waits, reports the frozen cohort or records unknown.
 */
export async function resolveCompanyCohort(
  ports: Readonly<{
    store: CompanyCohortStore;
    provider: CompanyCohortSearchPort;
  }>,
  command: CompanyCohortCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ResolveCompanyCohortResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  const claim = await ports.store.admitCompanyCohortCall(command);
  switch (claim.outcome) {
    case "calling":
      break;
    case "wait":
      return { outcome: "wait", retryAfterMs: claim.retryAfterMs };
    case "settled":
      return {
        outcome: "settled",
        cohortOutcome: claim.cohortOutcome,
        companyCount: claim.companyCount,
      };
    case "budget_exhausted":
      return { outcome: "unavailable" };
    default:
      return { outcome: claim.outcome };
  }
  const requestHash = await sha256({
    apiVersion: strategyCrustdataApiVersion,
    request: claim.request,
  });
  const now = clock.now().valueOf();
  const deadline = now + 30_000;
  const leaseExpiresAt = Date.parse(claim.leaseExpiresAt);
  let raw: unknown;
  if (
    claim.routeOrdinal !== command.routeOrdinal ||
    requestHash !== claim.requestHash ||
    !Number.isFinite(now) ||
    !Number.isFinite(leaseExpiresAt) ||
    deadline >= leaseExpiresAt
  ) {
    raw = {
      outcome: "failed",
      errorCode:
        requestHash !== claim.requestHash
          ? "provider_invalid_request"
          : "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  } else {
    try {
      raw = await ports.provider.searchCompanyCohort(claim.request, {
        correlationId: command.correlationId,
        deadline: new Date(deadline),
      });
    } catch {
      raw = {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata: unknownMetadata,
      };
    }
  }
  const result = validateOutcome(raw, claim.request.limit);
  // Settlement errors propagate: retrying here could buy the same cohort twice.
  const settlement = await ports.store.settleCompanyCohortCall({
    attemptId: claim.attemptId,
    claimToken: claim.claimToken,
    result: Object.freeze({
      outcome: result.outcome,
      dispatched: result.dispatched,
      errorCode: result.errorCode,
      creditsUsedMilli: result.dispatched
        ? result.metadata.creditsUsedMilli
        : null,
      providerRequestId: result.dispatched
        ? result.metadata.privateRequestId
        : null,
      retryAfterMs: result.metadata.retryAfterMs,
      responseChecksum: result.responseChecksum,
      totalCount: result.totalCount,
      observations: result.observations,
    }),
  });
  if (settlement.outcome === "settled")
    return {
      outcome: "settled",
      cohortOutcome: settlement.cohortOutcome,
      companyCount: settlement.companyCount,
    };
  return settlement.outcome === "already_settled"
    ? { outcome: "already_settled" }
    : { outcome: "unavailable" };
}

/** Record a refusal without a provider call; the route settles as failed. */
export async function refuseCompanyCohortRoute(
  store: CompanyCohortStore,
  command: CompanyCohortCommand,
  refusalCode: "capability_disabled" | "capability_unavailable",
): Promise<RefuseCompanyCohortRouteResult | Readonly<{ outcome: "unavailable" }>> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  return store.refuseCompanyCohortRoute({ ...command, refusalCode });
}
