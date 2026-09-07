import type {
  ContactEnrichmentAccountAccess,
  ContactEnrichmentDiscoveryEndpoint,
  ContactEnrichmentDiscoveryReceipt,
} from "./contact-enrichment-discovery.ts";
import {
  enrichmentConnectionErrorCodes,
  enrichmentCredits,
  enrichmentDiscoveryCooldownMs,
  parseEnrichmentAccountAccess,
  parseEnrichmentAdmissionProof,
  type EnrichmentAdmissionProof,
  type EnrichmentConnectionErrorCode,
} from "./enrichment-connection.ts";
import { parseEnrichmentMetadata } from "./enrichment-work-commands.ts";
import {
  enrichmentEnum,
  enrichmentRecord,
  enrichmentTimestamp,
} from "./enrichment-values.ts";

export type EnrichmentDiscoveryBillingEvidence = Readonly<{
  /** CE02 stages: permissions = account/endpoints?path=/person/contact/enrich; credits = account/credits. */
  discoveryStage: ContactEnrichmentDiscoveryEndpoint;
  creditsUsed: number;
}>;

export type EnrichmentDiscoveryObservation = Readonly<{
  schemaVersion: 1;
  observedAt: string;
  status: "connected" | "degraded" | "disconnected";
  errorCode: EnrichmentConnectionErrorCode | null;
  admissionProof: EnrichmentAdmissionProof | null;
  observedAccess: ContactEnrichmentAccountAccess | null;
  creditsRemaining: number | null;
  retryAfterMs: number | null;
  /** Retained with the observation so a lost latch response never requires another network read. */
  billingEvidence: EnrichmentDiscoveryBillingEvidence | null;
}>;

export function parseEnrichmentDiscoveryBillingEvidence(
  input: unknown,
): EnrichmentDiscoveryBillingEvidence | null {
  return enrichmentRecord(input, ["discoveryStage", "creditsUsed"]) &&
    enrichmentEnum(input.discoveryStage, ["permissions", "credits"]) &&
    enrichmentCredits(input.creditsUsed) &&
    input.creditsUsed !== null &&
    input.creditsUsed > 0
    ? Object.freeze({
        discoveryStage: input.discoveryStage,
        creditsUsed: input.creditsUsed,
      })
    : null;
}

function record(input: unknown): input is Readonly<Record<string, unknown>> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}

function validHttpStatus(input: unknown): input is number {
  return (
    typeof input === "number" &&
    Number.isInteger(input) &&
    input >= 100 &&
    input <= 599
  );
}

/** Positive usage survives unrelated malformed fields; no provider prose or request ID crosses. */
export function readEnrichmentDiscoveryBillingEvidence(
  input: unknown,
): EnrichmentDiscoveryBillingEvidence | null {
  if (!record(input) || !Array.isArray(input.receipts)) return null;
  for (const receipt of input.receipts.slice(0, 2)) {
    if (
      !record(receipt) ||
      !enrichmentEnum(receipt.endpoint, ["permissions", "credits"]) ||
      !validHttpStatus(receipt.httpStatus) ||
      !record(receipt.metadata)
    )
      continue;
    const usage = receipt.metadata.creditsUsed;
    if (enrichmentCredits(usage) && usage !== null && usage > 0)
      return Object.freeze({
        discoveryStage: receipt.endpoint,
        creditsUsed: usage,
      });
  }
  return null;
}

function receipts(
  input: unknown,
): readonly ContactEnrichmentDiscoveryReceipt[] | null {
  if (!Array.isArray(input) || input.length > 2) return null;
  const result: ContactEnrichmentDiscoveryReceipt[] = [];
  for (const [index, value] of input.entries()) {
    if (
      !enrichmentRecord(value, ["endpoint", "httpStatus", "metadata"]) ||
      !enrichmentEnum(value.endpoint, ["permissions", "credits"]) ||
      value.endpoint !== (index === 0 ? "permissions" : "credits") ||
      (value.httpStatus !== null && !validHttpStatus(value.httpStatus))
    )
      return null;
    const metadata = parseEnrichmentMetadata(value.metadata);
    if (metadata === null) return null;
    result.push(
      Object.freeze({
        endpoint: value.endpoint,
        httpStatus: value.httpStatus,
        metadata,
      }),
    );
  }
  return Object.freeze(result);
}

/** A full CE02 success alone creates a proof; partial diagnostics never grant admission. */
export function projectEnrichmentDiscoveryObservation(
  input: unknown,
  observedAt: string,
): EnrichmentDiscoveryObservation | null {
  if (!enrichmentTimestamp(observedAt)) return null;
  const source = record(input) ? input : {};
  const evidence = readEnrichmentDiscoveryBillingEvidence(input);
  const checkedReceipts = receipts(source.receipts);
  const availableShape =
    enrichmentRecord(input, ["outcome", "value", "receipts"]) &&
    input.outcome === "available" &&
    enrichmentRecord(input.value, [
      "personalEmailGranted",
      "personalEmailStatusGranted",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
      "creditsRemaining",
    ]);
  const availableValue =
    availableShape && record(source.value) ? source.value : null;
  const access =
    availableValue === null
      ? null
      : parseEnrichmentAccountAccess({
          personalEmailGranted: availableValue.personalEmailGranted,
          personalEmailStatusGranted: availableValue.personalEmailStatusGranted,
          effectiveRateLimitRpm: availableValue.effectiveRateLimitRpm,
          tokenLimitRpm: availableValue.tokenLimitRpm,
        });
  const failedShape =
    enrichmentRecord(input, [
      "outcome",
      "errorCode",
      "observedAccess",
      "creditsRemaining",
      "receipts",
    ]) &&
    input.outcome === "failed" &&
    enrichmentEnum(input.errorCode, enrichmentConnectionErrorCodes) &&
    (input.observedAccess === null ||
      parseEnrichmentAccountAccess(input.observedAccess) !== null) &&
    enrichmentCredits(input.creditsRemaining);
  const observedAccess =
    access ?? parseEnrichmentAccountAccess(source.observedAccess);
  const creditValue = record(source.value)
    ? source.value.creditsRemaining
    : source.creditsRemaining;
  const creditsRemaining = enrichmentCredits(creditValue) ? creditValue : null;
  const fullSuccess =
    availableShape &&
    access !== null &&
    enrichmentCredits(availableValue?.creditsRemaining) &&
    checkedReceipts?.length === 2 &&
    checkedReceipts.every(
      (receipt) =>
        receipt.httpStatus !== null &&
        receipt.httpStatus >= 200 &&
        receipt.httpStatus < 300,
    );
  let errorCode: EnrichmentConnectionErrorCode | null =
    evidence !== null
      ? "provider_discovery_billed"
      : fullSuccess
        ? creditsRemaining === 0
          ? "provider_credits_exhausted"
          : null
        : failedShape &&
            checkedReceipts !== null &&
            enrichmentEnum(source.errorCode, enrichmentConnectionErrorCodes) &&
            source.errorCode !== "provider_discovery_billed"
          ? source.errorCode
          : "provider_response_malformed";
  const expiresAt = new Date(
    Date.parse(observedAt) + enrichmentDiscoveryCooldownMs,
  );
  const admissionProof =
    errorCode === null &&
    access !== null &&
    Number.isFinite(expiresAt.valueOf())
      ? parseEnrichmentAdmissionProof({
          schemaVersion: 1,
          observedAt,
          expiresAt: expiresAt.toISOString(),
          endpointGranted: true,
          ...access,
          creditsRemaining,
        })
      : null;
  if (errorCode === null && admissionProof === null)
    errorCode = "provider_response_malformed";
  const retryAfterMs =
    checkedReceipts?.reduce<number | null>(
      (maximum, receipt) =>
        receipt.metadata.retryAfterMs === null
          ? maximum
          : Math.max(maximum ?? 0, receipt.metadata.retryAfterMs),
      null,
    ) ?? null;
  return Object.freeze({
    schemaVersion: 1,
    observedAt,
    status:
      errorCode === null
        ? "connected"
        : errorCode === "provider_not_configured" ||
            errorCode === "provider_authentication_failed"
          ? "disconnected"
          : "degraded",
    errorCode,
    admissionProof,
    observedAccess,
    creditsRemaining,
    retryAfterMs,
    billingEvidence: evidence,
  });
}
