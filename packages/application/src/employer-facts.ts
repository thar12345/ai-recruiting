import {
  admitEmployerFactCallResultSchema,
  employerFactEnrichObservationSchema,
  employerFactSearchObservationSchema,
  employerFactsPolicyV1,
  recoverSourcingEmployerFactsResultSchema,
  registerEmployerFactRequestsResultSchema,
  settleEmployerFactCallResultSchema,
  sourcingRunEmployerFactsSummaryResultSchema,
  type AdmitEmployerFactCallResult,
  type EmployerFactEnrichObservation,
  type EmployerFactRequestCounts,
  type EmployerFactSearchObservation,
  type EmployerFactsTier,
  type RecoverSourcingEmployerFactsResult,
  type RegisterEmployerFactRequestsResult,
  type SettleEmployerFactCallResult,
  type SourcingRunEmployerFactsSummaryResult,
} from "@provena/contracts";

import type {
  ProfessionalSearchCallContext,
  ProfessionalSearchErrorCode,
  ProfessionalSearchMetadata,
} from "./sourcing-search.ts";

export type EmployerFactsCallContext = ProfessionalSearchCallContext;
export type EmployerFactsMetadata = ProfessionalSearchMetadata;
export type EmployerFactsErrorCode = ProfessionalSearchErrorCode;

export type EmployerFactsReceipt<T> = Readonly<{
  observations: readonly T[];
  responseBytes: number;
  /** The checksum covers the validated provider envelope, before projection. */
  responseChecksum: string;
}>;

export type EmployerFactsOutcome<T> =
  | Readonly<{
      outcome: "accepted";
      dispatched: true;
      metadata: EmployerFactsMetadata;
      value: EmployerFactsReceipt<T>;
    }>
  | Readonly<{
      outcome: "failed";
      dispatched: boolean;
      errorCode: EmployerFactsErrorCode;
      metadata: EmployerFactsMetadata;
    }>
  | Readonly<{
      outcome: "ambiguous";
      dispatched: true;
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: EmployerFactsMetadata;
    }>;

/**
 * Exactly one bounded company operation per call. There is no retry, paging,
 * people lookup, employee review or news-body path.
 */
export interface EmployerFactsPort {
  readonly provider: "crust";
  readonly searchCompanies: (
    request: Readonly<{ providerCompanyIds: readonly number[] }>,
    context: EmployerFactsCallContext,
  ) => Promise<EmployerFactsOutcome<EmployerFactSearchObservation>>;
  readonly enrichCompany: (
    request: Readonly<{ providerCompanyId: number }>,
    context: EmployerFactsCallContext,
  ) => Promise<EmployerFactsOutcome<EmployerFactEnrichObservation>>;
}

const unknownMetadata: EmployerFactsMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

const notConfigured = Object.freeze({
  outcome: "failed" as const,
  errorCode: "provider_not_configured" as const,
  dispatched: false,
  metadata: unknownMetadata,
});

export const unavailableEmployerFacts: EmployerFactsPort = Object.freeze({
  provider: "crust",
  searchCompanies: async () => notConfigured,
  enrichCompany: async () => notConfigured,
});

export type EmployerFactsCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

export type EmployerFactSettlement = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  dispatched: boolean;
  errorCode: EmployerFactsErrorCode | null;
  creditsUsedMilli: number | null;
  providerRequestId: string | null;
  retryAfterMs: number | null;
  responseChecksum: string | null;
  observations: readonly (
    EmployerFactSearchObservation | EmployerFactEnrichObservation
  )[];
}>;

export interface EmployerFactsStore {
  readonly registerEmployerFactRequests: (
    input: EmployerFactsCommand,
  ) => Promise<RegisterEmployerFactRequestsResult>;
  readonly admitEmployerFactCall: (
    input: EmployerFactsCommand,
  ) => Promise<AdmitEmployerFactCallResult>;
  readonly settleEmployerFactCall: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
      result: EmployerFactSettlement;
    }>,
  ) => Promise<SettleEmployerFactCallResult>;
}

/**
 * Worker-only recovery scan. It expires stale calls as unknown and closes
 * stalled requests; it never admits or dispatches a company call itself.
 */
export interface EmployerFactsRecoveryStore {
  readonly recoverSourcingEmployerFacts: (
    input: Readonly<{ correlationId: string; maximumRuns: number }>,
  ) => Promise<RecoverSourcingEmployerFactsResult>;
}

export interface SourcingRunEmployerFactsReadStore {
  readonly loadSourcingRunEmployerFactsSummary: (
    input: Readonly<{
      actorAuthUserId: string;
      actorMemberId: string;
      roleId: string;
    }>,
  ) => Promise<SourcingRunEmployerFactsSummaryResult>;
}

function parsed<T>(
  schema: { safeParse: (value: unknown) => { success: boolean; data?: T } },
  value: unknown,
  message: string,
): T {
  const result = schema.safeParse(value);
  if (!result.success || result.data === undefined) throw new Error(message);
  return result.data;
}

/** Repository parsers: a database answer outside the closed contract is an error. */
export function parseRegisterEmployerFactRequestsResult(
  value: unknown,
): RegisterEmployerFactRequestsResult {
  return parsed(
    registerEmployerFactRequestsResultSchema,
    value,
    "Invalid employer facts registration response.",
  );
}

export function parseAdmitEmployerFactCallResult(
  value: unknown,
): AdmitEmployerFactCallResult {
  const result = parsed(
    admitEmployerFactCallResultSchema,
    value,
    "Invalid employer facts admission response.",
  );
  if (
    result.outcome === "calling" &&
    (new Set(result.providerCompanyIds).size !==
      result.providerCompanyIds.length ||
      (result.tier === "enrich" && result.providerCompanyIds.length !== 1) ||
      result.maxCreditsMilli !==
        (result.tier === "enrich"
          ? employerFactsPolicyV1.enrichMilliCreditsPerCall
          : result.providerCompanyIds.length *
            employerFactsPolicyV1.searchMilliCreditsPerCompany))
  )
    throw new Error("Invalid employer facts admission response.");
  return result;
}

export function parseSettleEmployerFactCallResult(
  value: unknown,
): SettleEmployerFactCallResult {
  return parsed(
    settleEmployerFactCallResultSchema,
    value,
    "Invalid employer facts settlement response.",
  );
}

export function parseRecoverSourcingEmployerFactsResult(
  value: unknown,
): RecoverSourcingEmployerFactsResult {
  const result = parsed(
    recoverSourcingEmployerFactsResultSchema,
    value,
    "Invalid employer facts recovery response.",
  );
  if (
    new Set(result.runs.map((run) => run.sourcingRunId)).size !==
    result.runs.length
  )
    throw new Error("Invalid employer facts recovery response.");
  return result;
}

export function parseSourcingRunEmployerFactsSummaryResult(
  value: unknown,
): SourcingRunEmployerFactsSummaryResult {
  return parsed(
    sourcingRunEmployerFactsSummaryResultSchema,
    value,
    "Invalid employer facts summary response.",
  );
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const requestIdPattern = /^[A-Za-z0-9._:-]{1,200}$/u;
const errorCodes = new Set<EmployerFactsErrorCode>([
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

function validCommand(input: EmployerFactsCommand): boolean {
  return (
    typeof input === "object" &&
    input !== null &&
    Object.keys(input).sort().join(",") ===
      "correlationId,expectedGeneration,sourcingRunId" &&
    canonicalUuidPattern.test(input.sourcingRunId) &&
    canonicalUuidPattern.test(input.correlationId) &&
    Number.isSafeInteger(input.expectedGeneration) &&
    input.expectedGeneration > 0
  );
}

function boundedInteger(value: unknown, maximum: number): number | null {
  return Number.isSafeInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= maximum
    ? (value as number)
    : null;
}

function safeMetadata(input: unknown): EmployerFactsMetadata {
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

type ValidatedOutcome = Readonly<{
  outcome: EmployerFactSettlement["outcome"];
  dispatched: boolean;
  errorCode: EmployerFactsErrorCode | null;
  metadata: EmployerFactsMetadata;
  responseChecksum: string | null;
  observations: EmployerFactSettlement["observations"];
}>;

function malformed(metadata: EmployerFactsMetadata): ValidatedOutcome {
  return {
    outcome: "failed",
    dispatched: true,
    errorCode: "provider_response_malformed",
    metadata,
    responseChecksum: null,
    observations: [],
  };
}

/** The adapter is untrusted: every observation is re-validated for its tier and request. */
function validateOutcome(
  raw: unknown,
  tier: EmployerFactsTier,
  requested: readonly number[],
): ValidatedOutcome {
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
      receipt.observations.length > requested.length ||
      typeof receipt.responseChecksum !== "string" ||
      !sha256Pattern.test(receipt.responseChecksum) ||
      boundedInteger(receipt.responseBytes, 20 * 1024 * 1024) === null ||
      (receipt.responseBytes as number) < 1
    )
      return malformed(metadata);
    const schema =
      tier === "search"
        ? employerFactSearchObservationSchema
        : employerFactEnrichObservationSchema;
    const seen = new Set<number>();
    const observations: (
      EmployerFactSearchObservation | EmployerFactEnrichObservation
    )[] = [];
    for (const candidate of receipt.observations) {
      const observation = schema.safeParse(candidate);
      if (
        !observation.success ||
        !requested.includes(observation.data.providerCompanyId) ||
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
      observations: [],
    };
  if (
    value.outcome === "failed" &&
    typeof value.dispatched === "boolean" &&
    typeof value.errorCode === "string" &&
    errorCodes.has(value.errorCode as EmployerFactsErrorCode)
  )
    return {
      outcome: "failed",
      dispatched: value.dispatched,
      errorCode: value.errorCode as EmployerFactsErrorCode,
      metadata,
      responseChecksum: null,
      observations: [],
    };
  return malformed(metadata);
}

export type RegisterEmployerFactsCommandResult =
  RegisterEmployerFactRequestsResult | Readonly<{ outcome: "unavailable" }>;

export async function registerEmployerFactRequests(
  store: EmployerFactsStore,
  command: EmployerFactsCommand,
): Promise<RegisterEmployerFactsCommandResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  return store.registerEmployerFactRequests(command);
}

/** IDs, counts and closed codes only; no company fact or request identity crosses. */
export type ExecuteEmployerFactsCallResult =
  | Readonly<{
      outcome: "settled";
      tier: EmployerFactsTier;
      attemptState: Extract<
        SettleEmployerFactCallResult,
        { outcome: "settled" }
      >["attemptState"];
      loadedCount: number;
      notFoundCount: number;
    }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome: "complete" | "budget_exhausted" | "attempt_limit";
      counts: EmployerFactRequestCounts;
    }>
  | Readonly<{
      outcome:
        | "not_found"
        | "stale"
        | "inactive"
        | "capability_unavailable"
        | "already_settled"
        | "unavailable";
    }>;

/**
 * Runs the one-call window. A committed `calling` attempt is dispatched at most
 * once; a transport retry re-enters admission, which waits or records unknown.
 */
export async function executeEmployerFactsCall(
  ports: Readonly<{ store: EmployerFactsStore; provider: EmployerFactsPort }>,
  command: EmployerFactsCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ExecuteEmployerFactsCallResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  const claim = await ports.store.admitEmployerFactCall(command);
  switch (claim.outcome) {
    case "calling":
      break;
    case "wait":
      return { outcome: "wait", retryAfterMs: claim.retryAfterMs };
    case "complete":
    case "budget_exhausted":
    case "attempt_limit":
      return { outcome: claim.outcome, counts: claim.counts };
    default:
      return { outcome: claim.outcome };
  }
  const now = clock.now().valueOf();
  const deadline = now + 30_000;
  const leaseExpiresAt = Date.parse(claim.leaseExpiresAt);
  let raw: unknown;
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(leaseExpiresAt) ||
    deadline >= leaseExpiresAt
  ) {
    raw = {
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  } else {
    const context = Object.freeze({
      correlationId: command.correlationId,
      deadline: new Date(deadline),
    });
    try {
      raw =
        claim.tier === "search"
          ? await ports.provider.searchCompanies(
              {
                providerCompanyIds: Object.freeze([
                  ...claim.providerCompanyIds,
                ]),
              },
              context,
            )
          : await ports.provider.enrichCompany(
              { providerCompanyId: claim.providerCompanyIds[0] as number },
              context,
            );
    } catch {
      raw = {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata: unknownMetadata,
      };
    }
  }
  const result = validateOutcome(raw, claim.tier, claim.providerCompanyIds);
  // Settlement errors propagate: retrying here could buy the same facts twice.
  const settlement = await ports.store.settleEmployerFactCall({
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
      observations: result.observations,
    }),
  });
  if (settlement.outcome !== "settled")
    return settlement.outcome === "already_settled"
      ? { outcome: "already_settled" }
      : { outcome: "unavailable" };
  return Object.freeze({
    outcome: "settled",
    tier: claim.tier,
    attemptState: settlement.attemptState,
    loadedCount: settlement.loadedCount,
    notFoundCount: settlement.notFoundCount,
  });
}

export async function loadSourcingRunEmployerFactsSummary(
  store: SourcingRunEmployerFactsReadStore,
  input: Readonly<{
    actorAuthUserId: string;
    actorMemberId: string;
    roleId: string;
  }>,
): Promise<
  SourcingRunEmployerFactsSummaryResult | Readonly<{ outcome: "unavailable" }>
> {
  if (
    !canonicalUuidPattern.test(input.actorAuthUserId) ||
    !canonicalUuidPattern.test(input.actorMemberId) ||
    !canonicalUuidPattern.test(input.roleId)
  )
    return { outcome: "unavailable" };
  const result = await store.loadSourcingRunEmployerFactsSummary(input);
  if (result.outcome === "ready" && result.roleId !== input.roleId)
    return { outcome: "unavailable" };
  return result;
}
