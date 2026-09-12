import {
  admitSourcingEnrichmentCallResultSchema,
  recoverSourcingEnrichmentWorkResultSchema,
  registerSourcingEnrichmentWorkResultSchema,
  requestSourcingRunEnrichmentResultSchema,
  settleSourcingEnrichmentCallResultSchema,
  skipSourcingEnrichmentWorkResultSchema,
  type AdmitSourcingEnrichmentCallResult,
  type RecoverSourcingEnrichmentWorkResult,
  type RegisterSourcingEnrichmentWorkResult,
  type RequestSourcingRunEnrichmentResult,
  type SettleSourcingEnrichmentCallResult,
  type SkipSourcingEnrichmentWorkResult,
  type SourcingEnrichmentCounts,
  type SourcingEnrichmentPhase,
  type SourcingEnrichmentState,
  type SourcingProfessionalProfileSnapshotRecord,
} from "@provena/contracts";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";

import {
  normalizeSourcingDevPlatformEvidence,
  normalizeSourcingEnrichedProfile,
  type SourcingDevPlatformEvidence,
} from "./sourcing-enrichment-normalizer.ts";
import type {
  ProfessionalSearchCallContext,
  ProfessionalSearchErrorCode,
  ProfessionalSearchMetadata,
} from "./sourcing-search.ts";

export type SourcingPersonEnrichCallContext = ProfessionalSearchCallContext;
export type SourcingPersonEnrichMetadata = ProfessionalSearchMetadata;

/**
 * Search's closed failure codes plus the two Person Enrich identity outcomes:
 * several or uncertain matches for one URL, and a match for another person.
 */
export type SourcingPersonEnrichErrorCode =
  | ProfessionalSearchErrorCode
  | "provider_identity_ambiguous"
  | "provider_identity_mismatch";

export type SourcingPersonEnrichRequest = Readonly<{
  phase: SourcingEnrichmentPhase;
  profileUrl: string;
}>;

export type SourcingPersonEnrichReceipt =
  | Readonly<{
      matchStatus: "matched";
      personData: unknown;
      responseBytes: number;
      responseChecksum: string;
    }>
  | Readonly<{
      matchStatus: "not_found" | "redacted";
      personData: null;
      responseBytes: number;
      responseChecksum: string;
    }>;

export type SourcingPersonEnrichOutcome =
  | Readonly<{
      outcome: "accepted";
      dispatched: true;
      metadata: SourcingPersonEnrichMetadata;
      value: SourcingPersonEnrichReceipt;
    }>
  | Readonly<{
      outcome: "failed";
      dispatched: boolean;
      errorCode: SourcingPersonEnrichErrorCode;
      metadata: SourcingPersonEnrichMetadata;
    }>
  | Readonly<{
      outcome: "ambiguous";
      dispatched: true;
      errorCode: "provider_timeout" | "provider_unavailable";
      metadata: SourcingPersonEnrichMetadata;
    }>;

/**
 * Exactly one Person Enrich call per invocation for one LinkedIn URL and one
 * closed field projection. No retry, batch, contact or live-profile path.
 */
export interface SourcingPersonEnrichPort {
  readonly provider: "crust";
  readonly enrich: (
    request: SourcingPersonEnrichRequest,
    context: SourcingPersonEnrichCallContext,
  ) => Promise<SourcingPersonEnrichOutcome>;
}

const unknownMetadata: SourcingPersonEnrichMetadata = Object.freeze({
  creditsUsedMilli: null,
  privateRequestId: null,
  rateRemaining: null,
  retryAfterMs: null,
});

export const unavailableSourcingPersonEnrich: SourcingPersonEnrichPort =
  Object.freeze({
    provider: "crust",
    enrich: async () =>
      Object.freeze({
        outcome: "failed" as const,
        errorCode: "provider_not_configured" as const,
        dispatched: false,
        metadata: unknownMetadata,
      }),
  });

export type SourcingEnrichmentSettlement = Readonly<{
  outcome: "accepted" | "failed" | "ambiguous";
  dispatched: boolean;
  errorCode: SourcingPersonEnrichErrorCode | null;
  creditsUsedMilli: number | null;
  providerRequestId: string | null;
  retryAfterMs: number | null;
  responseChecksum: string | null;
  matchStatus: "matched" | "not_found" | "redacted" | null;
  snapshotRecord: SourcingProfessionalProfileSnapshotRecord | null;
  devPlatformEvidence: SourcingDevPlatformEvidence | null;
}>;

export type SourcingEnrichmentRegistrationCommand = Readonly<{
  correlationId: string;
  outboxEventId: string;
  sourcingRunId: string;
}>;

export type SourcingEnrichmentCallCommand = Readonly<{
  correlationId: string;
  includeDevPlatform: boolean;
  sourcingRunId: string;
}>;

export interface SourcingEnrichmentStore {
  readonly registerSourcingEnrichmentWork: (
    input: SourcingEnrichmentRegistrationCommand,
  ) => Promise<RegisterSourcingEnrichmentWorkResult>;
  readonly admitSourcingEnrichmentCall: (
    input: SourcingEnrichmentCallCommand,
  ) => Promise<AdmitSourcingEnrichmentCallResult>;
  readonly settleSourcingEnrichmentCall: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
      result: SourcingEnrichmentSettlement;
    }>,
  ) => Promise<SettleSourcingEnrichmentCallResult>;
  readonly recoverSourcingEnrichmentWork: (
    input: Readonly<{ correlationId: string; maximumRuns: 25 }>,
  ) => Promise<RecoverSourcingEnrichmentWorkResult>;
  readonly skipSourcingEnrichmentWork: (
    input: Readonly<{ correlationId: string; sourcingRunId: string }>,
  ) => Promise<SkipSourcingEnrichmentWorkResult>;
  readonly requestSourcingRunEnrichment: (
    input: Readonly<{ correlationId: string; sourcingRunId: string }>,
  ) => Promise<RequestSourcingRunEnrichmentResult>;
}

export function parseSkipSourcingEnrichmentWorkResult(
  value: unknown,
): SkipSourcingEnrichmentWorkResult {
  return parsed(
    skipSourcingEnrichmentWorkResultSchema,
    value,
    "Invalid enrichment skip response.",
  );
}

export function parseRequestSourcingRunEnrichmentResult(
  value: unknown,
): RequestSourcingRunEnrichmentResult {
  return parsed(
    requestSourcingRunEnrichmentResultSchema,
    value,
    "Invalid enrichment request response.",
  );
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
export function parseRegisterSourcingEnrichmentWorkResult(
  value: unknown,
): RegisterSourcingEnrichmentWorkResult {
  return parsed(
    registerSourcingEnrichmentWorkResultSchema,
    value,
    "Invalid enrichment registration response.",
  );
}

export function parseAdmitSourcingEnrichmentCallResult(
  value: unknown,
): AdmitSourcingEnrichmentCallResult {
  return parsed(
    admitSourcingEnrichmentCallResultSchema,
    value,
    "Invalid enrichment admission response.",
  );
}

export function parseSettleSourcingEnrichmentCallResult(
  value: unknown,
): SettleSourcingEnrichmentCallResult {
  return parsed(
    settleSourcingEnrichmentCallResultSchema,
    value,
    "Invalid enrichment settlement response.",
  );
}

export function parseRecoverSourcingEnrichmentWorkResult(
  value: unknown,
): RecoverSourcingEnrichmentWorkResult {
  return parsed(
    recoverSourcingEnrichmentWorkResultSchema,
    value,
    "Invalid enrichment recovery response.",
  );
}

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const sha256Pattern = /^[0-9a-f]{64}$/u;
const requestIdPattern = /^[A-Za-z0-9._:-]{1,200}$/u;
const errorCodes = new Set<SourcingPersonEnrichErrorCode>([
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
  "provider_identity_ambiguous",
  "provider_identity_mismatch",
]);

function uuid(value: unknown): boolean {
  return typeof value === "string" && canonicalUuidPattern.test(value);
}

export type RegisterSourcingEnrichmentWorkCommandResult =
  RegisterSourcingEnrichmentWorkResult | Readonly<{ outcome: "unavailable" }>;

export async function registerSourcingEnrichmentWork(
  store: SourcingEnrichmentStore,
  command: SourcingEnrichmentRegistrationCommand,
): Promise<RegisterSourcingEnrichmentWorkCommandResult> {
  if (
    Object.keys(command).sort().join(",") !==
      "correlationId,outboxEventId,sourcingRunId" ||
    !uuid(command.sourcingRunId) ||
    !uuid(command.outboxEventId) ||
    !uuid(command.correlationId)
  )
    return { outcome: "unavailable" };
  return store.registerSourcingEnrichmentWork(command);
}

function boundedInteger(value: unknown, maximum: number): number | null {
  return Number.isSafeInteger(value) &&
    (value as number) >= 0 &&
    (value as number) <= maximum
    ? (value as number)
    : null;
}

function safeMetadata(input: unknown): SourcingPersonEnrichMetadata {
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
  outcome: SourcingEnrichmentSettlement["outcome"];
  dispatched: boolean;
  errorCode: SourcingPersonEnrichErrorCode | null;
  metadata: SourcingPersonEnrichMetadata;
  responseChecksum: string | null;
  matchStatus: SourcingEnrichmentSettlement["matchStatus"];
  personData: unknown;
}>;

function failed(
  metadata: SourcingPersonEnrichMetadata,
  errorCode: SourcingPersonEnrichErrorCode,
): ValidatedOutcome {
  return {
    outcome: "failed",
    dispatched: true,
    errorCode,
    metadata,
    responseChecksum: null,
    matchStatus: null,
    personData: null,
  };
}

/** The adapter is untrusted: only the closed outcome shapes are accepted. */
function validateOutcome(raw: unknown): ValidatedOutcome {
  if (typeof raw !== "object" || raw === null)
    return failed(unknownMetadata, "provider_response_malformed");
  const value = raw as Record<string, unknown>;
  const metadata = safeMetadata(value.metadata);
  if (value.outcome === "accepted") {
    const receipt = value.value as Record<string, unknown> | null | undefined;
    if (
      value.dispatched !== true ||
      typeof receipt !== "object" ||
      receipt === null ||
      typeof receipt.responseChecksum !== "string" ||
      !sha256Pattern.test(receipt.responseChecksum) ||
      boundedInteger(receipt.responseBytes, 20 * 1024 * 1024) === null ||
      (receipt.responseBytes as number) < 1 ||
      !(
        (receipt.matchStatus === "matched" &&
          receipt.personData !== null &&
          receipt.personData !== undefined) ||
        ((receipt.matchStatus === "not_found" ||
          receipt.matchStatus === "redacted") &&
          receipt.personData === null)
      )
    )
      return failed(metadata, "provider_response_malformed");
    return {
      outcome: "accepted",
      dispatched: true,
      errorCode: null,
      metadata,
      responseChecksum: receipt.responseChecksum,
      matchStatus: receipt.matchStatus,
      personData: receipt.personData,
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
      matchStatus: null,
      personData: null,
    };
  if (
    value.outcome === "failed" &&
    typeof value.dispatched === "boolean" &&
    typeof value.errorCode === "string" &&
    errorCodes.has(value.errorCode as SourcingPersonEnrichErrorCode)
  )
    return {
      outcome: "failed",
      dispatched: value.dispatched,
      errorCode: value.errorCode as SourcingPersonEnrichErrorCode,
      metadata,
      responseChecksum: null,
      matchStatus: null,
      personData: null,
    };
  return failed(metadata, "provider_response_malformed");
}

function sameProfileUrl(left: string, right: string): boolean {
  const leftUrl = normalizeSuppressionLinkedInUrl(left);
  const rightUrl = normalizeSuppressionLinkedInUrl(right);
  return (
    leftUrl.ok &&
    rightUrl.ok &&
    leftUrl.value.normalizedValue === rightUrl.value.normalizedValue
  );
}

/**
 * The enriched snapshot must describe the person the Run surfaced: a present
 * provider identity must equal the Search identity and a present profile URL
 * must equal the requested one.
 */
function enrichedIdentityMatches(
  record: SourcingProfessionalProfileSnapshotRecord,
  expectedProviderPersonId: number | null,
  profileUrl: string,
): boolean {
  const snapshot = record.snapshot;
  if (snapshot.evidenceScope !== "profile_enrich") return false;
  const providerId = snapshot.providerPersonId;
  if (
    providerId.availability === "present" &&
    expectedProviderPersonId !== null &&
    providerId.value !== expectedProviderPersonId
  )
    return false;
  const url = snapshot.professionalNetworkProfileUrl;
  return !(
    url.availability === "present" &&
    (typeof url.value !== "string" || !sameProfileUrl(url.value, profileUrl))
  );
}

/** Closed codes, IDs and counts only; no profile or URL crosses a step. */
export type ExecuteSourcingEnrichmentCallResult =
  | Readonly<{
      outcome: "settled";
      phase: SourcingEnrichmentPhase;
      attemptState: Extract<
        SettleSourcingEnrichmentCallResult,
        { outcome: "settled" }
      >["attemptState"];
      itemState: SourcingEnrichmentState;
      stage2: Extract<
        SettleSourcingEnrichmentCallResult,
        { outcome: "settled" }
      >["stage2"];
    }>
  | Readonly<{ outcome: "skipped"; reason: "suppressed" | "disabled" }>
  | Readonly<{ outcome: "wait"; retryAfterMs: number }>
  | Readonly<{
      outcome: "complete" | "budget_exhausted";
      counts: SourcingEnrichmentCounts;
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
 * Runs one admission and at most one Person Enrich call. A committed `calling`
 * attempt is dispatched at most once; a transport retry re-enters admission,
 * which waits or records the stale call as terminal unknown.
 */
export async function executeSourcingEnrichmentCall(
  ports: Readonly<{
    store: SourcingEnrichmentStore;
    provider: SourcingPersonEnrichPort;
  }>,
  command: SourcingEnrichmentCallCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<ExecuteSourcingEnrichmentCallResult> {
  if (
    Object.keys(command).sort().join(",") !==
      "correlationId,includeDevPlatform,sourcingRunId" ||
    !uuid(command.sourcingRunId) ||
    !uuid(command.correlationId) ||
    typeof command.includeDevPlatform !== "boolean"
  )
    return { outcome: "unavailable" };
  const claim = await ports.store.admitSourcingEnrichmentCall(command);
  switch (claim.outcome) {
    case "calling":
      break;
    case "wait":
      return { outcome: "wait", retryAfterMs: claim.retryAfterMs };
    case "skipped":
      return { outcome: "skipped", reason: claim.reason };
    case "complete":
    case "budget_exhausted":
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
    try {
      raw = await ports.provider.enrich(
        Object.freeze({ phase: claim.phase, profileUrl: claim.profileUrl }),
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
  let result = validateOutcome(raw);
  let snapshotRecord: SourcingProfessionalProfileSnapshotRecord | null = null;
  let devPlatformEvidence: SourcingDevPlatformEvidence | null = null;
  if (result.outcome === "accepted" && result.matchStatus === "matched") {
    if (claim.phase === "profile") {
      const normalized = await normalizeSourcingEnrichedProfile(
        result.personData,
        { observedAt: new Date(now).toISOString() },
      );
      if (!normalized.ok)
        result = failed(result.metadata, "provider_response_malformed");
      else if (
        !enrichedIdentityMatches(
          normalized.record,
          claim.expectedProviderPersonId,
          claim.profileUrl,
        )
      )
        result = failed(result.metadata, "provider_identity_mismatch");
      else snapshotRecord = normalized.record;
    } else {
      const normalized = normalizeSourcingDevPlatformEvidence(
        result.personData,
      );
      if (!normalized.ok)
        result = failed(result.metadata, "provider_response_malformed");
      else devPlatformEvidence = normalized.evidence;
    }
  }
  // Settlement errors propagate: retrying here could buy the same profile twice.
  const settlement = await ports.store.settleSourcingEnrichmentCall({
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
      matchStatus: result.outcome === "accepted" ? result.matchStatus : null,
      snapshotRecord,
      devPlatformEvidence,
    }),
  });
  if (settlement.outcome !== "settled")
    return settlement.outcome === "already_settled"
      ? { outcome: "already_settled" }
      : { outcome: "unavailable" };
  return Object.freeze({
    outcome: "settled",
    phase: claim.phase,
    attemptState: settlement.attemptState,
    itemState: settlement.itemState,
    stage2: settlement.stage2,
  });
}
