import type { ContactEnrichmentAccountAccess } from "./contact-enrichment-discovery.ts";
import type { OutreachActor } from "./outreach-sending.ts";
import {
  parseEnrichmentVendorFigureOperands,
  type EnrichmentVendorFigureOperands,
} from "./enrichment-figures.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
} from "./enrichment-values.ts";

export const enrichmentDiscoveryLeaseMs = 30_000;
export const enrichmentDiscoveryCooldownMs = 15 * 60_000;
/**
 * The scheduled probe runs every fifteen minutes and discovery keeps the
 * fifteen-minute spacing above, so a refresh can land a whole cycle late. A
 * proof outlives one late or skipped refresh; settled failure, billing stop,
 * revocation and an expired unsettled lease still clear it before expiry.
 */
export const crustAccountProofLifetimeMs = 45 * 60_000;

export const enrichmentConnectionErrorCodes = Object.freeze([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
  "provider_discovery_billed",
] as const);
export type EnrichmentConnectionErrorCode =
  (typeof enrichmentConnectionErrorCodes)[number];

export function enrichmentCredits(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= Number.MAX_SAFE_INTEGER)
  );
}

export function parseEnrichmentAccountAccess(
  input: unknown,
): ContactEnrichmentAccountAccess | null {
  if (
    !enrichmentRecord(input, [
      "personalEmailGranted",
      "personalEmailStatusGranted",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
    ]) ||
    input.personalEmailGranted !== true ||
    input.personalEmailStatusGranted !== true ||
    (input.effectiveRateLimitRpm !== null &&
      !enrichmentNatural(input.effectiveRateLimitRpm)) ||
    (input.tokenLimitRpm !== null && !enrichmentNatural(input.tokenLimitRpm))
  )
    return null;
  return Object.freeze({
    personalEmailGranted: true,
    personalEmailStatusGranted: true,
    effectiveRateLimitRpm: input.effectiveRateLimitRpm,
    tokenLimitRpm: input.tokenLimitRpm,
  });
}

/** Exact M4 config_json.contactEnrichmentAdmissionV1 operand. M5 alone writes it. */
export type EnrichmentAdmissionProof = Readonly<{
  schemaVersion: 1;
  observedAt: string;
  expiresAt: string;
  endpointGranted: true;
  personalEmailGranted: true;
  personalEmailStatusGranted: true;
  creditsRemaining: number | null;
  effectiveRateLimitRpm: number | null;
  tokenLimitRpm: number | null;
}>;

/** Validates the stored interval separately from its current freshness. */
export function parseEnrichmentAdmissionProof(
  input: unknown,
): EnrichmentAdmissionProof | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "observedAt",
      "expiresAt",
      "endpointGranted",
      "personalEmailGranted",
      "personalEmailStatusGranted",
      "creditsRemaining",
      "effectiveRateLimitRpm",
      "tokenLimitRpm",
    ]) ||
    input.schemaVersion !== 1 ||
    input.endpointGranted !== true ||
    !enrichmentTimestamp(input.observedAt) ||
    !enrichmentTimestamp(input.expiresAt) ||
    !enrichmentCredits(input.creditsRemaining)
  )
    return null;
  const access = parseEnrichmentAccountAccess({
    personalEmailGranted: input.personalEmailGranted,
    personalEmailStatusGranted: input.personalEmailStatusGranted,
    effectiveRateLimitRpm: input.effectiveRateLimitRpm,
    tokenLimitRpm: input.tokenLimitRpm,
  });
  const span = Date.parse(input.expiresAt) - Date.parse(input.observedAt);
  if (access === null || span <= 0 || span > crustAccountProofLifetimeMs)
    return null;
  return Object.freeze({
    schemaVersion: 1,
    observedAt: input.observedAt,
    expiresAt: input.expiresAt,
    endpointGranted: true,
    ...access,
    creditsRemaining: input.creditsRemaining,
  });
}

export function isEnrichmentAdmissionProofCurrent(
  proof: EnrichmentAdmissionProof,
  now: Date,
): boolean {
  return (
    Number.isFinite(now.valueOf()) &&
    Date.parse(proof.observedAt) <= now.valueOf() &&
    now.valueOf() < Date.parse(proof.expiresAt)
  );
}

export type EnrichmentConnectionHealth = Readonly<{
  provider: "crust";
  status: "pending" | "connected" | "degraded" | "disconnected";
  lastHealthCheckAt: string | null;
  lastErrorCode: EnrichmentConnectionErrorCode | null;
}>;

export type EnrichmentConnectionSummary = Readonly<{
  health: EnrichmentConnectionHealth | null;
  /** Independent read: health failure must not erase an observed credit balance. */
  credits:
    | Readonly<{ outcome: "available"; remaining: number | null }>
    | Readonly<{ outcome: "unavailable" }>;
  /** Raw complete ledger operands; percentages are computed only for display. */
  figures:
    | Readonly<{
        outcome: "available";
        operands: EnrichmentVendorFigureOperands;
      }>
    | Readonly<{ outcome: "unavailable" }>;
}>;

export function parseEnrichmentConnectionHealth(
  input: unknown,
): EnrichmentConnectionHealth | null {
  if (
    !enrichmentRecord(input, [
      "provider",
      "status",
      "lastHealthCheckAt",
      "lastErrorCode",
    ]) ||
    input.provider !== "crust" ||
    !enrichmentEnum(input.status, [
      "pending",
      "connected",
      "degraded",
      "disconnected",
    ]) ||
    (input.lastHealthCheckAt !== null &&
      !enrichmentTimestamp(input.lastHealthCheckAt)) ||
    (input.lastErrorCode !== null &&
      !enrichmentEnum(input.lastErrorCode, enrichmentConnectionErrorCodes)) ||
    (input.status === "pending" &&
      (input.lastHealthCheckAt !== null || input.lastErrorCode !== null)) ||
    (input.status === "connected" &&
      (input.lastHealthCheckAt === null || input.lastErrorCode !== null))
  )
    return null;
  return Object.freeze({
    provider: "crust",
    status: input.status,
    lastHealthCheckAt: input.lastHealthCheckAt,
    lastErrorCode: input.lastErrorCode,
  });
}

/** The protected adapter checks the active Member pair and isolates its facets. */
export interface EnrichmentConnectionReadPort {
  loadEnrichmentConnectionSummary(
    actor: OutreachActor,
  ): Promise<EnrichmentConnectionSummary | null>;
}

export function parseEnrichmentConnectionSummary(
  input: unknown,
): EnrichmentConnectionSummary {
  const envelope = enrichmentRecord(input, ["health", "credits", "figures"])
    ? input
    : null;
  const creditValue = envelope?.credits;
  const figureValue = envelope?.figures;
  const figureOperands =
    enrichmentRecord(figureValue, ["outcome", "operands"]) &&
    figureValue.outcome === "available"
      ? parseEnrichmentVendorFigureOperands(figureValue.operands)
      : null;
  return Object.freeze({
    health: parseEnrichmentConnectionHealth(envelope?.health),
    credits:
      enrichmentRecord(creditValue, ["outcome", "remaining"]) &&
      creditValue.outcome === "available" &&
      enrichmentCredits(creditValue.remaining)
        ? Object.freeze({
            outcome: "available",
            remaining: creditValue.remaining,
          })
        : Object.freeze({ outcome: "unavailable" }),
    figures:
      figureOperands === null
        ? Object.freeze({ outcome: "unavailable" })
        : Object.freeze({ outcome: "available", operands: figureOperands }),
  });
}

export async function loadEnrichmentConnectionSummary(
  port: EnrichmentConnectionReadPort,
  actor: OutreachActor,
): Promise<EnrichmentConnectionSummary> {
  try {
    return parseEnrichmentConnectionSummary(
      await port.loadEnrichmentConnectionSummary(actor),
    );
  } catch {
    return parseEnrichmentConnectionSummary(null);
  }
}
