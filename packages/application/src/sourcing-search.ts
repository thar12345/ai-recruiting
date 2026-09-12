import {
  sourcingCrustRouteSearchRequestSchema,
  sourcingProfileSchemaVersionForSearchRequest,
  sourcingRetrievalFitSchema,
  sourcingRunPolicyV2,
  type SourcingCrustAnySearchRequest,
  type SourcingRetrievalFit,
} from "@provena/contracts";

import {
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchNormalizedProfile,
} from "./sourcing-search-normalizer.ts";

/** One indexed or ranked Search; route admission decides which it may be. */
export type ProfessionalSearchRequest = SourcingCrustAnySearchRequest;

/**
 * A ranked Search's accepted row keeps the provider's relevance tier. It is
 * retrieval evidence about the query, never profile evidence; an indexed
 * Search row carries no such key.
 */
export type SettledProfessionalSearchProfile =
  ProfessionalSearchNormalizedProfile &
    Readonly<{ retrievalFit?: SourcingRetrievalFit | null }>;

/** The provider's reviewed relevance tier for one raw row, or null. */
export function professionalSearchRetrievalFit(
  row: unknown,
): SourcingRetrievalFit | null {
  if (typeof row !== "object" || row === null || Array.isArray(row))
    return null;
  const parsed = sourcingRetrievalFitSchema.safeParse(
    (row as Record<string, unknown>).fit,
  );
  return parsed.success ? parsed.data : null;
}

export type ProfessionalSearchCallContext = Readonly<{
  correlationId: string;
  deadline: Date;
}>;

export type ProfessionalSearchMetadata = Readonly<{
  /** Unknown cost is null. This value crosses only into durable settlement. */
  creditsUsedMilli: number | null;
  /** Provider reconciliation evidence. Never return this from a workflow step. */
  privateRequestId: string | null;
  retryAfterMs: number | null;
  rateRemaining: number | null;
}>;

export type ProfessionalSearchErrorCode =
  | "provider_not_configured"
  | "provider_invalid_request"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_not_entitled"
  | "provider_rate_limited"
  | "provider_unavailable"
  | "provider_timeout"
  | "provider_response_malformed"
  | "provider_response_oversized"
  | "provider_response_over_cardinality";

export type ProfessionalSearchReceipt = Readonly<{
  profiles: readonly unknown[];
  totalCount: number | null;
  nextCursor: string | null;
  cursorState: "more_available" | "provider_exhausted" | "unreported";
  responseBytes: number;
  /** The checksum covers the validated provider envelope, before normalization. */
  responseChecksum: string;
}>;

export type ProfessionalSearchOutcome =
  | Readonly<{
      outcome: "accepted";
      value: ProfessionalSearchReceipt;
      metadata: ProfessionalSearchMetadata;
      dispatched: true;
    }>
  | Readonly<{
      outcome: "failed";
      errorCode: ProfessionalSearchErrorCode;
      metadata: ProfessionalSearchMetadata;
      dispatched: boolean;
    }>
  | Readonly<{
      outcome: "ambiguous";
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: ProfessionalSearchMetadata;
      dispatched: true;
    }>;

export interface ProfessionalSearchPort {
  readonly provider: "crust";
  /** Exactly one indexed Search dispatch. Paging, retries and enrichment are absent. */
  readonly search: (
    request: ProfessionalSearchRequest,
    context: ProfessionalSearchCallContext,
  ) => Promise<ProfessionalSearchOutcome>;
}

const unknownMetadata: ProfessionalSearchMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableProfessionalSearch: ProfessionalSearchPort =
  Object.freeze({
    provider: "crust",
    search: async (): Promise<ProfessionalSearchOutcome> => ({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
      metadata: unknownMetadata,
    }),
  });

export type SourcingSearchFence = Readonly<{
  attemptId: string;
  claimToken: string;
  expectedGeneration: number;
  jobRunId: string;
  permitId: string;
  /** The Run's retrieval route; a Run without named routes has route 0. */
  routeOrdinal: number;
  runId: string;
}>;

export type ReserveSourcingSearchAttemptResult =
  | Readonly<{
      outcome: "reserved";
      attemptNumber: number;
      fence: SourcingSearchFence;
      leaseExpiresAt: string;
      maxCreditsMilli: number;
      request: ProfessionalSearchRequest;
      requestHash: string;
    }>
  | Readonly<{
      outcome:
        | "already_reserved"
        | "not_found"
        | "stale"
        | "cancelled"
        | "inactive"
        | "capability_unavailable"
        | "scoring_policy_unavailable"
        | "billing_stopped"
        | "insufficient_credit"
        | "rate_wait"
        | "endpoint_busy"
        | "attempt_limit"
        | "replacement_authorization_required"
        | "unavailable";
    }>;

export type MarkSourcingSearchAttemptCallingResult = Readonly<{
  outcome:
    "calling" | "already_calling" | "stale" | "claim_lost" | "unavailable";
}>;

export type SettleSourcingSearchAttemptResult = Readonly<{
  outcome:
    | "receipt_stored"
    | "failed_before_dispatch"
    | "refused"
    | "unknown"
    | "already_settled"
    | "stale"
    | "unavailable";
  acceptedCount?: number;
  quarantinedCount?: number;
}>;

export type SettledProfessionalSearchOutcome =
  | Readonly<{
      outcome: "accepted";
      dispatched: true;
      metadata: ProfessionalSearchMetadata;
      value: Readonly<{
        schemaVersion: 1;
        apiVersion: "2025-11-01";
        observedAt: string;
        responseChecksum: string;
        responseBytes: number;
        totalCount: number | null;
        nextCursor: string | null;
        cursorState: "more_available" | "provider_exhausted" | "unreported";
        returnedCount: number;
        profiles: readonly SettledProfessionalSearchProfile[];
        quarantines: readonly import("./sourcing-search-normalizer.ts").ProfessionalSearchQuarantine[];
      }>;
    }>
  | Exclude<ProfessionalSearchOutcome, { outcome: "accepted" }>;

export interface SourcingSearchStore {
  readonly reserveSourcingSearchAttempt: (
    input: Readonly<{
      sourcingRunId: string;
      expectedGeneration: number;
      routeOrdinal: number;
      correlationId: string;
    }>,
  ) => Promise<ReserveSourcingSearchAttemptResult>;
  readonly markSourcingSearchAttemptCalling: (
    input: Readonly<{
      fence: SourcingSearchFence;
      correlationId: string;
    }>,
  ) => Promise<MarkSourcingSearchAttemptCallingResult>;
  readonly settleSourcingSearchAttempt: (
    input: Readonly<{
      fence: SourcingSearchFence;
      correlationId: string;
      result: SettledProfessionalSearchOutcome;
    }>,
  ) => Promise<SettleSourcingSearchAttemptResult>;
}

export type ExecuteSourcingSearchCommand = Readonly<{
  sourcingRunId: string;
  expectedGeneration: number;
  routeOrdinal: number;
  correlationId: string;
}>;

/** IDs, bounded counts and closed codes only; no request, profile or provider receipt ID. */
export type ExecuteSourcingSearchResult =
  | Exclude<ReserveSourcingSearchAttemptResult, { outcome: "reserved" }>
  | SettleSourcingSearchAttemptResult
  | Readonly<{
      outcome: "reconciliation_required" | "unavailable";
    }>;

export type AuthorizeSourcingSearchReplacementCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  sourcingRunId: string;
  expectedGeneration: number;
  predecessorAttemptId: string;
  reason: string;
  idempotencyKey: string;
  correlationId: string;
}>;

export type AuthorizeSourcingSearchReplacementResult =
  | Readonly<{
      outcome: "authorized" | "replayed";
      sourcingRunId: string;
      authorizationId: string;
      maximumCreditsMilli: number;
    }>
  | Readonly<{
      outcome:
        | "forbidden"
        | "not_found"
        | "stale"
        | "inactive"
        | "not_ambiguous"
        | "replacement_limit"
        | "billing_stopped"
        | "insufficient_credit"
        | "idempotency_conflict"
        | "invalid_input"
        | "unavailable";
    }>;

export interface SourcingSearchReplacementStore {
  readonly authorizeSourcingSearchReplacement: (
    command: AuthorizeSourcingSearchReplacementCommand,
  ) => Promise<AuthorizeSourcingSearchReplacementResult>;
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const correlationPattern = /^[A-Za-z0-9._:-]{1,200}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const unsafeTextPattern = /[\p{Cc}\p{Cs}]/u;
const reserveTerminalOutcomes = new Set<
  Exclude<
    ReserveSourcingSearchAttemptResult,
    { outcome: "reserved" }
  >["outcome"]
>([
  "already_reserved",
  "not_found",
  "stale",
  "cancelled",
  "inactive",
  "capability_unavailable",
  "scoring_policy_unavailable",
  "billing_stopped",
  "insufficient_credit",
  "rate_wait",
  "endpoint_busy",
  "attempt_limit",
  "replacement_authorization_required",
  "unavailable",
]);
const settlementOutcomes = new Set<
  SettleSourcingSearchAttemptResult["outcome"]
>([
  "receipt_stored",
  "failed_before_dispatch",
  "refused",
  "unknown",
  "already_settled",
  "stale",
  "unavailable",
]);
const professionalSearchErrorCodes = new Set<ProfessionalSearchErrorCode>([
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

function safeMetadata(input: unknown): ProfessionalSearchMetadata {
  if (typeof input !== "object" || input === null) return unknownMetadata;
  const value = input as Record<string, unknown>;
  return Object.freeze({
    creditsUsedMilli:
      Number.isSafeInteger(value.creditsUsedMilli) &&
      (value.creditsUsedMilli as number) >= 0
        ? (value.creditsUsedMilli as number)
        : null,
    privateRequestId:
      typeof value.privateRequestId === "string" &&
      /^[A-Za-z0-9._:-]{1,200}$/u.test(value.privateRequestId)
        ? value.privateRequestId
        : null,
    retryAfterMs:
      Number.isSafeInteger(value.retryAfterMs) &&
      (value.retryAfterMs as number) >= 0 &&
      (value.retryAfterMs as number) <= 86_400_250
        ? (value.retryAfterMs as number)
        : null,
    rateRemaining:
      Number.isSafeInteger(value.rateRemaining) &&
      (value.rateRemaining as number) >= 0
        ? (value.rateRemaining as number)
        : null,
  });
}

function safeProviderOutcome(
  input: unknown,
  requestedLimit: number,
): ProfessionalSearchOutcome {
  const malformed = (
    metadata: ProfessionalSearchMetadata,
  ): ProfessionalSearchOutcome => ({
    outcome: "failed",
    errorCode: "provider_response_malformed",
    dispatched: true,
    metadata,
  });
  if (typeof input !== "object" || input === null)
    return malformed(unknownMetadata);
  const raw = input as Record<string, unknown>;
  const metadata = safeMetadata(raw.metadata);
  if (raw.outcome === "accepted") {
    const value = raw.value;
    if (raw.dispatched !== true || typeof value !== "object" || value === null)
      return malformed(metadata);
    const receipt = value as Record<string, unknown>;
    if (
      !Array.isArray(receipt.profiles) ||
      receipt.profiles.length > requestedLimit ||
      (receipt.totalCount !== null &&
        (!Number.isSafeInteger(receipt.totalCount) ||
          (receipt.totalCount as number) < receipt.profiles.length)) ||
      (receipt.nextCursor !== null &&
        (typeof receipt.nextCursor !== "string" ||
          receipt.nextCursor.length < 1 ||
          receipt.nextCursor.length > 16_384)) ||
      !["more_available", "provider_exhausted", "unreported"].includes(
        receipt.cursorState as string,
      ) ||
      (receipt.cursorState === "more_available") !==
        (receipt.nextCursor !== null) ||
      !Number.isSafeInteger(receipt.responseBytes) ||
      (receipt.responseBytes as number) < 1 ||
      (receipt.responseBytes as number) > 20 * 1024 * 1024 ||
      typeof receipt.responseChecksum !== "string" ||
      !sha256Pattern.test(receipt.responseChecksum)
    )
      return malformed(metadata);
    return {
      outcome: "accepted",
      dispatched: true,
      metadata,
      value: Object.freeze({
        profiles: Object.freeze([...receipt.profiles]),
        totalCount: receipt.totalCount as number | null,
        nextCursor: receipt.nextCursor as string | null,
        cursorState:
          receipt.cursorState as ProfessionalSearchReceipt["cursorState"],
        responseBytes: receipt.responseBytes as number,
        responseChecksum: receipt.responseChecksum,
      }),
    };
  }
  if (
    raw.outcome === "ambiguous" &&
    raw.dispatched === true &&
    (raw.errorCode === "provider_timeout" ||
      raw.errorCode === "provider_unavailable")
  )
    return {
      outcome: "ambiguous",
      errorCode: raw.errorCode,
      dispatched: true,
      metadata,
    };
  if (
    raw.outcome === "failed" &&
    typeof raw.errorCode === "string" &&
    professionalSearchErrorCodes.has(
      raw.errorCode as ProfessionalSearchErrorCode,
    ) &&
    typeof raw.dispatched === "boolean"
  )
    return {
      outcome: "failed",
      errorCode: raw.errorCode as ProfessionalSearchErrorCode,
      dispatched: raw.dispatched,
      metadata,
    };
  return malformed(metadata);
}

function validCommand(input: ExecuteSourcingSearchCommand): boolean {
  if (
    typeof input !== "object" ||
    input === null ||
    Object.keys(input).sort().join(",") !==
      "correlationId,expectedGeneration,routeOrdinal,sourcingRunId"
  )
    return false;
  return (
    canonicalUuidPattern.test(input.sourcingRunId) &&
    Number.isSafeInteger(input.expectedGeneration) &&
    input.expectedGeneration > 0 &&
    Number.isSafeInteger(input.routeOrdinal) &&
    input.routeOrdinal >= 0 &&
    input.routeOrdinal < sourcingRunPolicyV2.retrieval.indexedSearchRequests &&
    correlationPattern.test(input.correlationId)
  );
}

function replacementCommand(
  input: AuthorizeSourcingSearchReplacementCommand,
): AuthorizeSourcingSearchReplacementCommand | null {
  if (
    typeof input !== "object" ||
    input === null ||
    Object.keys(input).sort().join(",") !==
      [
        "actorAuthUserId",
        "actorMemberId",
        "correlationId",
        "expectedGeneration",
        "idempotencyKey",
        "predecessorAttemptId",
        "reason",
        "sourcingRunId",
      ]
        .sort()
        .join(",") ||
    !canonicalUuidPattern.test(input.actorAuthUserId) ||
    !canonicalUuidPattern.test(input.actorMemberId) ||
    !canonicalUuidPattern.test(input.sourcingRunId) ||
    !canonicalUuidPattern.test(input.predecessorAttemptId) ||
    !Number.isSafeInteger(input.expectedGeneration) ||
    input.expectedGeneration < 1 ||
    !canonicalUuidPattern.test(input.idempotencyKey) ||
    !canonicalUuidPattern.test(input.correlationId) ||
    typeof input.reason !== "string"
  )
    return null;
  const reason = input.reason
    .normalize("NFC")
    .replace(
      /[\u0009-\u000d\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028-\u2029\u202f\u205f\u3000]+/gu,
      " ",
    )
    .trim();
  if (
    reason.length < 1 ||
    [...reason].length > 500 ||
    unsafeTextPattern.test(reason)
  )
    return null;
  return Object.freeze({ ...input, reason });
}

/** Member authorization carries no caller-supplied price or replacement budget. */
export async function authorizeSourcingSearchReplacement(
  store: SourcingSearchReplacementStore,
  input: AuthorizeSourcingSearchReplacementCommand,
): Promise<AuthorizeSourcingSearchReplacementResult> {
  const command = replacementCommand(input);
  if (command === null) return { outcome: "invalid_input" };
  const result = await store.authorizeSourcingSearchReplacement(command);
  if (result.outcome === "authorized" || result.outcome === "replayed") {
    if (
      result.sourcingRunId !== command.sourcingRunId ||
      !canonicalUuidPattern.test(result.authorizationId) ||
      !Number.isSafeInteger(result.maximumCreditsMilli) ||
      result.maximumCreditsMilli < 1
    )
      return { outcome: "unavailable" };
    return Object.freeze({
      outcome: result.outcome,
      sourcingRunId: result.sourcingRunId,
      authorizationId: result.authorizationId,
      maximumCreditsMilli: result.maximumCreditsMilli,
    });
  }
  return {
    outcome: [
      "forbidden",
      "not_found",
      "stale",
      "inactive",
      "not_ambiguous",
      "replacement_limit",
      "billing_stopped",
      "insufficient_credit",
      "idempotency_conflict",
      "invalid_input",
      "unavailable",
    ].includes(result.outcome)
      ? result.outcome
      : "unavailable",
  };
}

function validFence(
  claim: Extract<ReserveSourcingSearchAttemptResult, { outcome: "reserved" }>,
  command: ExecuteSourcingSearchCommand,
): boolean {
  return (
    claim.fence.runId === command.sourcingRunId &&
    claim.fence.expectedGeneration === command.expectedGeneration &&
    claim.fence.routeOrdinal === command.routeOrdinal &&
    canonicalUuidPattern.test(claim.fence.attemptId) &&
    canonicalUuidPattern.test(claim.fence.jobRunId) &&
    canonicalUuidPattern.test(claim.fence.permitId) &&
    /^[A-Za-z0-9_-]{16,256}$/u.test(claim.fence.claimToken) &&
    Number.isSafeInteger(claim.attemptNumber) &&
    claim.attemptNumber > 0 &&
    Number.isSafeInteger(claim.maxCreditsMilli) &&
    claim.maxCreditsMilli > 0 &&
    sha256Pattern.test(claim.requestHash) &&
    sourcingCrustRouteSearchRequestSchema.safeParse(claim.request).success
  );
}

/**
 * Runs the sensitive one-call window. A resumed `calling` attempt is never
 * dispatched again: recovery must reconcile or authorize a bounded successor.
 */
export async function executeSourcingSearch(
  ports: Readonly<{
    store: SourcingSearchStore;
    provider: ProfessionalSearchPort;
  }>,
  command: ExecuteSourcingSearchCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ExecuteSourcingSearchResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  const claim = await ports.store.reserveSourcingSearchAttempt(command);
  if (claim.outcome !== "reserved")
    return {
      outcome: reserveTerminalOutcomes.has(claim.outcome)
        ? claim.outcome
        : "unavailable",
    };
  if (!validFence(claim, command)) return { outcome: "unavailable" };
  const profileSchemaVersion = sourcingProfileSchemaVersionForSearchRequest(
    claim.request,
  );
  if (profileSchemaVersion === null) return { outcome: "unavailable" };

  const now = clock.now().valueOf();
  const deadline = now + 30_000;
  let result: ProfessionalSearchOutcome;
  if (
    !Number.isFinite(now) ||
    !Number.isFinite(Date.parse(claim.leaseExpiresAt)) ||
    deadline >= Date.parse(claim.leaseExpiresAt)
  ) {
    result = {
      outcome: "failed",
      errorCode: "provider_timeout",
      dispatched: false,
      metadata: unknownMetadata,
    };
  } else {
    const marked = await ports.store.markSourcingSearchAttemptCalling({
      fence: claim.fence,
      correlationId: command.correlationId,
    });
    if (marked.outcome !== "calling") {
      return marked.outcome === "already_calling" ||
        marked.outcome === "claim_lost"
        ? { outcome: "reconciliation_required" }
        : { outcome: marked.outcome };
    }
    try {
      const raw: unknown = await ports.provider.search(claim.request, {
        correlationId: command.correlationId,
        deadline: new Date(deadline),
      });
      result = safeProviderOutcome(raw, claim.request.limit);
    } catch {
      result = {
        outcome: "ambiguous",
        errorCode: "provider_unavailable",
        dispatched: true,
        metadata: unknownMetadata,
      };
    }
  }

  // Settlement errors propagate. Retrying settlement here could overwrite a
  // successful commit, and retrying the provider would buy Search twice.
  let settledResult: SettledProfessionalSearchOutcome;
  if (result.outcome !== "accepted") {
    settledResult = result;
  } else {
    const observedAt = clock.now();
    if (
      !Number.isSafeInteger(result.value.responseBytes) ||
      result.value.responseBytes < 1 ||
      result.value.responseBytes > 20 * 1024 * 1024 ||
      result.value.profiles.length > claim.request.limit ||
      !sha256Pattern.test(result.value.responseChecksum) ||
      !Number.isFinite(observedAt.valueOf())
    ) {
      settledResult = {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        dispatched: true,
        metadata: result.metadata,
      };
    } else {
      const normalized = await normalizeProfessionalSearchReceiptRows(
        result.value.profiles,
        { observedAt: observedAt.toISOString(), profileSchemaVersion },
      );
      settledResult = {
        outcome: "accepted",
        dispatched: true,
        metadata: result.metadata,
        value: Object.freeze({
          schemaVersion: 1,
          apiVersion: "2025-11-01",
          observedAt: observedAt.toISOString(),
          responseChecksum: result.value.responseChecksum,
          responseBytes: result.value.responseBytes,
          totalCount: result.value.totalCount,
          nextCursor: result.value.nextCursor,
          cursorState: result.value.cursorState,
          returnedCount: result.value.profiles.length,
          // Only a ranked Search reports a relevance tier; indexed rows keep
          // their historical settlement shape.
          profiles:
            "search" in claim.request
              ? normalized.accepted.map((profile) =>
                  Object.freeze({
                    ...profile,
                    retrievalFit: professionalSearchRetrievalFit(
                      result.value.profiles[profile.inputOrdinal],
                    ),
                  }),
                )
              : normalized.accepted,
          quarantines: normalized.quarantined,
        }),
      };
    }
  }
  const settlement = await ports.store.settleSourcingSearchAttempt({
    fence: claim.fence,
    correlationId: command.correlationId,
    result: settledResult,
  });
  if (!settlementOutcomes.has(settlement.outcome))
    return { outcome: "unavailable" };
  const acceptedCount = settlement.acceptedCount;
  const quarantinedCount = settlement.quarantinedCount;
  return Object.freeze({
    outcome: settlement.outcome,
    ...(Number.isSafeInteger(acceptedCount) && (acceptedCount ?? -1) >= 0
      ? { acceptedCount }
      : {}),
    ...(Number.isSafeInteger(quarantinedCount) && (quarantinedCount ?? -1) >= 0
      ? { quarantinedCount }
      : {}),
  });
}

export {
  normalizeProfessionalSearchProfile,
  normalizeProfessionalSearchReceiptRows,
  type ProfessionalSearchNormalizedProfile,
  type ProfessionalSearchQuarantine,
  type ProfessionalSearchQuarantineReason,
  type ProfessionalSearchStructuralEvidence,
} from "./sourcing-search-normalizer.ts";
