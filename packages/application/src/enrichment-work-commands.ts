import {
  mapContactProviderStatus,
  normalizeSuppressionEmail,
  type ContactEnrichmentValue,
  type PersonalEmailObservation,
} from "@provena/domain";
import type { CampaignSequenceActor } from "./campaign-sequence.ts";
import type {
  ContactEnrichmentMetadata,
  ContactEnrichmentOutcome,
} from "./contact-enrichment-port.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentUuid,
} from "./enrichment-values.ts";
import {
  enrichmentHaltCodes,
  enrichmentProviderFailureCodes,
  type EnrichmentHaltCode,
} from "./enrichment-work.ts";

export type RegisterEnrichmentWorkCommand = Readonly<{
  batchId: string;
  requestOutboxId: string;
  generation: number;
}>;

/** Identifiers are expectations only; the locked database command rechecks intent. */
export function parseRegisterEnrichmentWorkCommand(
  input: unknown,
): RegisterEnrichmentWorkCommand | null {
  return enrichmentRecord(input, [
    "batchId",
    "requestOutboxId",
    "generation",
  ]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentUuid(input.requestOutboxId) &&
    enrichmentNatural(input.generation)
    ? {
        batchId: input.batchId,
        requestOutboxId: input.requestOutboxId,
        generation: input.generation,
      }
    : null;
}

export type ClaimEnrichmentAttemptCommand = Readonly<{
  workItemId: string;
  expectedGeneration: number;
  expectedDeliveryOrdinal: number;
  expectedClaimToken: string | null;
  correlationId: string;
}>;

export function parseClaimEnrichmentAttemptCommand(
  input: unknown,
): ClaimEnrichmentAttemptCommand | null {
  return enrichmentRecord(input, [
    "workItemId",
    "expectedGeneration",
    "expectedDeliveryOrdinal",
    "expectedClaimToken",
    "correlationId",
  ]) &&
    enrichmentUuid(input.workItemId) &&
    enrichmentNatural(input.expectedGeneration) &&
    enrichmentNatural(input.expectedDeliveryOrdinal) &&
    (input.expectedClaimToken === null ||
      enrichmentUuid(input.expectedClaimToken)) &&
    enrichmentUuid(input.correlationId)
    ? {
        workItemId: input.workItemId,
        expectedGeneration: input.expectedGeneration,
        expectedDeliveryOrdinal: input.expectedDeliveryOrdinal,
        expectedClaimToken: input.expectedClaimToken,
        correlationId: input.correlationId,
      }
    : null;
}

export type EnrichmentAttemptFence = Readonly<{
  attemptId: string;
  expectedGeneration: number;
  claimToken: string;
}>;

export function parseEnrichmentAttemptFence(
  input: unknown,
): EnrichmentAttemptFence | null {
  return enrichmentRecord(input, [
    "attemptId",
    "expectedGeneration",
    "claimToken",
  ]) &&
    enrichmentUuid(input.attemptId) &&
    enrichmentNatural(input.expectedGeneration) &&
    enrichmentUuid(input.claimToken)
    ? {
        attemptId: input.attemptId,
        expectedGeneration: input.expectedGeneration,
        claimToken: input.claimToken,
      }
    : null;
}

export type RetryEnrichmentBatchCommand = CampaignSequenceActor &
  Readonly<{
    batchId: string;
    expectedGeneration: number;
    idempotencyKey: string;
    correlationId: string;
  }>;

export function parseRetryEnrichmentBatchCommand(
  input: unknown,
): RetryEnrichmentBatchCommand | null {
  return enrichmentRecord(input, [
    "actorAuthUserId",
    "actorMemberId",
    "batchId",
    "expectedGeneration",
    "idempotencyKey",
    "correlationId",
  ]) &&
    enrichmentUuid(input.actorAuthUserId) &&
    enrichmentUuid(input.actorMemberId) &&
    enrichmentUuid(input.batchId) &&
    enrichmentNatural(input.expectedGeneration) &&
    enrichmentUuid(input.correlationId) &&
    typeof input.idempotencyKey === "string" &&
    /^[A-Za-z0-9._:-]{1,200}$/.test(input.idempotencyKey)
    ? {
        actorAuthUserId: input.actorAuthUserId,
        actorMemberId: input.actorMemberId,
        batchId: input.batchId,
        expectedGeneration: input.expectedGeneration,
        idempotencyKey: input.idempotencyKey,
        correlationId: input.correlationId,
      }
    : null;
}

export type HaltEnrichmentBatchCommand = Readonly<{
  batchId: string;
  expectedGeneration: number;
  errorCode: EnrichmentHaltCode;
  correlationId: string;
}>;

export function parseHaltEnrichmentBatchCommand(
  input: unknown,
): HaltEnrichmentBatchCommand | null {
  return enrichmentRecord(input, [
    "batchId",
    "expectedGeneration",
    "errorCode",
    "correlationId",
  ]) &&
    enrichmentUuid(input.batchId) &&
    enrichmentNatural(input.expectedGeneration) &&
    enrichmentEnum(input.errorCode, enrichmentHaltCodes) &&
    enrichmentUuid(input.correlationId)
    ? {
        batchId: input.batchId,
        expectedGeneration: input.expectedGeneration,
        errorCode: input.errorCode,
        correlationId: input.correlationId,
      }
    : null;
}

function finiteNonnegative(input: unknown): input is number {
  return (
    typeof input === "number" &&
    Number.isFinite(input) &&
    input >= 0 &&
    input <= Number.MAX_SAFE_INTEGER
  );
}

/** A database/API boundary rejects unsafe metadata; it never converts unknown into zero. */
export function parseEnrichmentMetadata(
  input: unknown,
): ContactEnrichmentMetadata | null {
  return enrichmentRecord(input, [
    "creditsUsed",
    "requestId",
    "retryAfterMs",
    "rateRemaining",
  ]) &&
    (input.creditsUsed === null || finiteNonnegative(input.creditsUsed)) &&
    (input.requestId === null ||
      (typeof input.requestId === "string" &&
        /^[A-Za-z0-9._:-]{1,200}$/.test(input.requestId))) &&
    (input.retryAfterMs === null ||
      (enrichmentNatural(input.retryAfterMs) &&
        input.retryAfterMs <= 86_400_250)) &&
    (input.rateRemaining === null || enrichmentNatural(input.rateRemaining))
    ? {
        creditsUsed: input.creditsUsed,
        requestId: input.requestId,
        retryAfterMs: input.retryAfterMs,
        rateRemaining: input.rateRemaining,
      }
    : null;
}

function parseObservation(input: unknown): PersonalEmailObservation | null {
  if (
    !enrichmentRecord(input, [
      "emailAddress",
      "normalizedValue",
      "providerStatus",
      "verification",
    ]) ||
    typeof input.emailAddress !== "string" ||
    !enrichmentEnum(input.providerStatus, [
      "deliverable",
      "catch_all",
      "unknown",
      "invalid",
      "unrecognized",
    ])
  )
    return null;
  const normalized = normalizeSuppressionEmail(input.emailAddress);
  const mapped = mapContactProviderStatus(input.providerStatus);
  return normalized.ok &&
    input.normalizedValue === normalized.value.normalizedValue &&
    input.verification === mapped.verification
    ? {
        emailAddress: input.emailAddress,
        normalizedValue: normalized.value.normalizedValue,
        ...mapped,
      }
    : null;
}

export function parseEnrichmentValue(
  input: unknown,
): ContactEnrichmentValue | null {
  if (
    !enrichmentRecord(input, [
      "identityMatch",
      "personalObservations",
      "discardedBusinessCount",
      "unrecognizedStatusCount",
    ]) ||
    !enrichmentEnum(input.identityMatch, ["matched", "none", "uncertain"]) ||
    !Array.isArray(input.personalObservations) ||
    input.personalObservations.length > 50 ||
    !enrichmentNatural(input.discardedBusinessCount) ||
    input.discardedBusinessCount > 100 ||
    !enrichmentNatural(input.unrecognizedStatusCount)
  )
    return null;
  const observations: PersonalEmailObservation[] = [];
  for (const item of input.personalObservations) {
    const observation = parseObservation(item);
    if (observation === null) return null;
    observations.push(observation);
  }
  if (
    input.unrecognizedStatusCount !==
      observations.filter((item) => item.providerStatus === "unrecognized")
        .length ||
    (input.identityMatch !== "matched" &&
      (observations.length !== 0 || input.discardedBusinessCount !== 0))
  )
    return null;
  return {
    identityMatch: input.identityMatch,
    personalObservations: observations,
    discardedBusinessCount: input.discardedBusinessCount,
    unrecognizedStatusCount: input.unrecognizedStatusCount,
  };
}

export function parseEnrichmentOutcome(
  input: unknown,
): ContactEnrichmentOutcome | null {
  if (typeof input !== "object" || input === null || !("outcome" in input))
    return null;
  if (input.outcome === "accepted") {
    if (
      !enrichmentRecord(input, [
        "outcome",
        "value",
        "metadata",
        "dispatched",
      ]) ||
      input.dispatched !== true
    )
      return null;
    const value = parseEnrichmentValue(input.value);
    const metadata = parseEnrichmentMetadata(input.metadata);
    return value && metadata
      ? { outcome: "accepted", value, metadata, dispatched: true }
      : null;
  }
  if (
    !enrichmentRecord(input, [
      "outcome",
      "errorCode",
      "metadata",
      "dispatched",
    ]) ||
    typeof input.dispatched !== "boolean"
  )
    return null;
  const metadata = parseEnrichmentMetadata(input.metadata);
  if (metadata === null) return null;
  if (
    input.outcome === "ambiguous" &&
    input.dispatched === true &&
    enrichmentEnum(input.errorCode, [
      "provider_timeout",
      "provider_unavailable",
    ])
  )
    return {
      outcome: "ambiguous",
      errorCode: input.errorCode,
      metadata,
      dispatched: true,
    };
  if (
    input.outcome === "failed" &&
    enrichmentEnum(input.errorCode, enrichmentProviderFailureCodes)
  )
    return {
      outcome: "failed",
      errorCode: input.errorCode,
      metadata,
      dispatched: input.dispatched,
    };
  return null;
}

export type CompleteEnrichmentAttemptCommand = Readonly<{
  fence: EnrichmentAttemptFence;
  result: Extract<ContactEnrichmentOutcome, { outcome: "accepted" }>;
  correlationId: string;
}>;
export type FailEnrichmentAttemptCommand = Readonly<{
  fence: EnrichmentAttemptFence;
  result: Exclude<ContactEnrichmentOutcome, { outcome: "accepted" }>;
  correlationId: string;
}>;

/** No admitted call: fence the exact transport owner without fabricating an attempt. */
export type FailUnadmittedEnrichmentWorkCommand = Readonly<{
  workItemId: string;
  expectedGeneration: number;
  expectedClaimToken: string | null;
  requestOutboxId: string;
  expectedDeliveryOrdinal: number;
  errorCode: "dispatch_failed";
  correlationId: string;
}>;

export function parseFailUnadmittedEnrichmentWorkCommand(
  input: unknown,
): FailUnadmittedEnrichmentWorkCommand | null {
  if (
    !enrichmentRecord(input, [
      "workItemId",
      "expectedGeneration",
      "expectedClaimToken",
      "requestOutboxId",
      "expectedDeliveryOrdinal",
      "errorCode",
      "correlationId",
    ]) ||
    !enrichmentUuid(input.workItemId) ||
    !enrichmentNatural(input.expectedGeneration) ||
    !(
      input.expectedClaimToken === null ||
      enrichmentUuid(input.expectedClaimToken)
    ) ||
    !enrichmentUuid(input.requestOutboxId) ||
    !enrichmentNatural(input.expectedDeliveryOrdinal) ||
    input.errorCode !== "dispatch_failed" ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  return {
    workItemId: input.workItemId,
    expectedGeneration: input.expectedGeneration,
    expectedClaimToken: input.expectedClaimToken,
    requestOutboxId: input.requestOutboxId,
    expectedDeliveryOrdinal: input.expectedDeliveryOrdinal,
    errorCode: input.errorCode,
    correlationId: input.correlationId,
  };
}

export function parseCompleteEnrichmentAttemptCommand(
  input: unknown,
): CompleteEnrichmentAttemptCommand | null {
  if (
    !enrichmentRecord(input, ["fence", "result", "correlationId"]) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const fence = parseEnrichmentAttemptFence(input.fence);
  const result = parseEnrichmentOutcome(input.result);
  return fence && result?.outcome === "accepted"
    ? { fence, result, correlationId: input.correlationId }
    : null;
}

export function parseFailEnrichmentAttemptCommand(
  input: unknown,
): FailEnrichmentAttemptCommand | null {
  if (
    !enrichmentRecord(input, ["fence", "result", "correlationId"]) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const fence = parseEnrichmentAttemptFence(input.fence);
  const result = parseEnrichmentOutcome(input.result);
  return fence && result && result.outcome !== "accepted"
    ? { fence, result, correlationId: input.correlationId }
    : null;
}
