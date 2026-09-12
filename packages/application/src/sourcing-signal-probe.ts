import {
  admitSourcingSignalProbeCallResultSchema,
  registerSourcingSignalProbesResultSchema,
  settleSourcingSignalProbeCallResultSchema,
  sourcingSignalProbePolicyV1,
  sourcingSignalProbeProviderPersonIdSchema,
  type AdmitSourcingSignalProbeCallResult,
  type RegisterSourcingSignalProbesResult,
  type SettleSourcingSignalProbeCallResult,
  type SourcingSignalProbeCounts,
  type SourcingSignalProbeFlag,
} from "@provena/contracts";

import type {
  ProfessionalSearchCallContext,
  ProfessionalSearchErrorCode,
  ProfessionalSearchMetadata,
} from "./sourcing-search.ts";

export type SourcingSignalProbeCallContext = ProfessionalSearchCallContext;
export type SourcingSignalProbeMetadata = ProfessionalSearchMetadata;
export type SourcingSignalProbeErrorCode = ProfessionalSearchErrorCode;

export type SourcingSignalProbeReceipt = Readonly<{
  /** Ascending, unique and always a subset of the requested identities. */
  matchedProviderPersonIds: readonly number[];
  responseBytes: number;
  responseChecksum: string;
}>;

export type SourcingSignalProbeOutcome =
  | Readonly<{
      outcome: "accepted";
      dispatched: true;
      metadata: SourcingSignalProbeMetadata;
      value: SourcingSignalProbeReceipt;
    }>
  | Readonly<{
      outcome: "failed";
      dispatched: boolean;
      errorCode: SourcingSignalProbeErrorCode;
      metadata: SourcingSignalProbeMetadata;
    }>
  | Readonly<{
      outcome: "ambiguous";
      dispatched: true;
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: SourcingSignalProbeMetadata;
    }>;

/**
 * Exactly one bounded Search per call: already accepted identities plus one
 * flag filter, returning identities only. No retry, paging or profile path.
 */
export interface SourcingSignalProbePort {
  readonly provider: "crust";
  readonly probe: (
    request: Readonly<{
      flag: SourcingSignalProbeFlag;
      providerPersonIds: readonly number[];
    }>,
    context: SourcingSignalProbeCallContext,
  ) => Promise<SourcingSignalProbeOutcome>;
}

const unknownMetadata: SourcingSignalProbeMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableSourcingSignalProbe: SourcingSignalProbePort =
  Object.freeze({
    provider: "crust",
    probe: async () =>
      Object.freeze({
        outcome: "failed" as const,
        errorCode: "provider_not_configured" as const,
        dispatched: false,
        metadata: unknownMetadata,
      }),
  });

export type SourcingSignalProbeCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  correlationId: string;
}>;

export type SourcingSignalProbeSettlement = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  dispatched: boolean;
  errorCode: SourcingSignalProbeErrorCode | null;
  creditsUsedMilli: number | null;
  providerRequestId: string | null;
  retryAfterMs: number | null;
  responseChecksum: string | null;
  matchedProviderPersonIds: readonly number[];
}>;

export interface SourcingSignalProbeStore {
  readonly registerSourcingSignalProbes: (
    input: SourcingSignalProbeCommand,
  ) => Promise<RegisterSourcingSignalProbesResult>;
  readonly admitSourcingSignalProbeCall: (
    input: SourcingSignalProbeCommand,
  ) => Promise<AdmitSourcingSignalProbeCallResult>;
  readonly settleSourcingSignalProbeCall: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
      result: SourcingSignalProbeSettlement;
    }>,
  ) => Promise<SettleSourcingSignalProbeCallResult>;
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
export function parseRegisterSourcingSignalProbesResult(
  value: unknown,
): RegisterSourcingSignalProbesResult {
  return parsed(
    registerSourcingSignalProbesResultSchema,
    value,
    "Invalid signal probe registration response.",
  );
}

export function parseAdmitSourcingSignalProbeCallResult(
  value: unknown,
): AdmitSourcingSignalProbeCallResult {
  return parsed(
    admitSourcingSignalProbeCallResultSchema,
    value,
    "Invalid signal probe admission response.",
  );
}

export function parseSettleSourcingSignalProbeCallResult(
  value: unknown,
): SettleSourcingSignalProbeCallResult {
  return parsed(
    settleSourcingSignalProbeCallResultSchema,
    value,
    "Invalid signal probe settlement response.",
  );
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const requestIdPattern = /^[A-Za-z0-9._:-]{1,200}$/u;
const errorCodes = new Set<SourcingSignalProbeErrorCode>([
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

function validCommand(input: SourcingSignalProbeCommand): boolean {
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

function safeMetadata(input: unknown): SourcingSignalProbeMetadata {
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
  outcome: SourcingSignalProbeSettlement["outcome"];
  dispatched: boolean;
  errorCode: SourcingSignalProbeErrorCode | null;
  metadata: SourcingSignalProbeMetadata;
  responseChecksum: string | null;
  matchedProviderPersonIds: readonly number[];
}>;

function malformed(metadata: SourcingSignalProbeMetadata): ValidatedOutcome {
  return {
    outcome: "failed",
    dispatched: true,
    errorCode: "provider_response_malformed",
    metadata,
    responseChecksum: null,
    matchedProviderPersonIds: [],
  };
}

/** The adapter is untrusted: matched identities must be a subset of the request. */
function validateOutcome(
  raw: unknown,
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
      !Array.isArray(receipt.matchedProviderPersonIds) ||
      receipt.matchedProviderPersonIds.length > requested.length ||
      typeof receipt.responseChecksum !== "string" ||
      !sha256Pattern.test(receipt.responseChecksum) ||
      boundedInteger(receipt.responseBytes, 20 * 1024 * 1024) === null ||
      (receipt.responseBytes as number) < 1
    )
      return malformed(metadata);
    const requestedSet = new Set(requested);
    const matched: number[] = [];
    for (const candidate of receipt.matchedProviderPersonIds) {
      if (
        !sourcingSignalProbeProviderPersonIdSchema.safeParse(candidate)
          .success ||
        !requestedSet.has(candidate as number) ||
        matched.includes(candidate as number)
      )
        return malformed(metadata);
      matched.push(candidate as number);
    }
    return {
      outcome: "accepted",
      dispatched: true,
      errorCode: null,
      metadata,
      responseChecksum: receipt.responseChecksum,
      matchedProviderPersonIds: Object.freeze(
        matched.sort((left, right) => left - right),
      ),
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
      matchedProviderPersonIds: [],
    };
  if (
    value.outcome === "failed" &&
    typeof value.dispatched === "boolean" &&
    typeof value.errorCode === "string" &&
    errorCodes.has(value.errorCode as SourcingSignalProbeErrorCode)
  )
    return {
      outcome: "failed",
      dispatched: value.dispatched,
      errorCode: value.errorCode as SourcingSignalProbeErrorCode,
      metadata,
      responseChecksum: null,
      matchedProviderPersonIds: [],
    };
  return malformed(metadata);
}

export type RegisterSourcingSignalProbesCommandResult =
  RegisterSourcingSignalProbesResult | Readonly<{ outcome: "unavailable" }>;

export async function registerSourcingSignalProbes(
  store: SourcingSignalProbeStore,
  command: SourcingSignalProbeCommand,
): Promise<RegisterSourcingSignalProbesCommandResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  return store.registerSourcingSignalProbes(command);
}

/** IDs, counts and closed codes only; no person identity crosses a step. */
export type ExecuteSourcingSignalProbeCallResult =
  | Readonly<{
      outcome: "settled";
      flag: SourcingSignalProbeFlag;
      attemptState: Extract<
        SettleSourcingSignalProbeCallResult,
        { outcome: "settled" }
      >["attemptState"];
      matchedCount: number;
    }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome: "complete" | "budget_exhausted" | "attempt_limit";
      counts: SourcingSignalProbeCounts;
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
export async function executeSourcingSignalProbeCall(
  ports: Readonly<{
    store: SourcingSignalProbeStore;
    provider: SourcingSignalProbePort;
  }>,
  command: SourcingSignalProbeCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ExecuteSourcingSignalProbeCallResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  const claim = await ports.store.admitSourcingSignalProbeCall(command);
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
  if (
    claim.maxCreditsMilli !==
    claim.providerPersonIds.length *
      sourcingSignalProbePolicyV1.milliCreditsPerMatch
  )
    return { outcome: "unavailable" };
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
    try {
      raw = await ports.provider.probe(
        Object.freeze({
          flag: claim.flag,
          providerPersonIds: Object.freeze([...claim.providerPersonIds]),
        }),
        Object.freeze({
          correlationId: command.correlationId,
          deadline: new Date(deadline),
        }),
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
  const result = validateOutcome(raw, claim.providerPersonIds);
  // Settlement errors propagate: retrying here could buy the same probe twice.
  const settlement = await ports.store.settleSourcingSignalProbeCall({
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
      matchedProviderPersonIds: result.matchedProviderPersonIds,
    }),
  });
  if (settlement.outcome !== "settled")
    return settlement.outcome === "already_settled"
      ? { outcome: "already_settled" }
      : { outcome: "unavailable" };
  return Object.freeze({
    outcome: "settled",
    flag: claim.flag,
    attemptState: settlement.attemptState,
    matchedCount: settlement.matchedCount,
  });
}
