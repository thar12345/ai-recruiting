import {
  enrichmentCredits,
  enrichmentDiscoveryLeaseMs,
  isEnrichmentAdmissionProofCurrent,
  parseEnrichmentAccountAccess,
  parseEnrichmentAdmissionProof,
  enrichmentConnectionErrorCodes,
  type EnrichmentAdmissionProof,
  type EnrichmentConnectionErrorCode,
} from "./enrichment-connection.ts";
import {
  parseEnrichmentDiscoveryBillingEvidence,
  type EnrichmentDiscoveryBillingEvidence,
  type EnrichmentDiscoveryObservation,
} from "./enrichment-discovery-observation.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";

export type EnrichmentDiscoveryProbeLease = Readonly<{
  connectionId: string;
  probeToken: string;
  startedAt: string;
  expiresAt: string;
  /** Durable cap that paced the first discovery request; null means unknown. */
  tokenLimitRpm: number | null;
}>;

export const enrichmentDiscoveryRequestMaximumAgeMs = 30_000;
export const enrichmentDiscoveryRequestFutureSkewMs = 5_000;

export type ReserveEnrichmentDiscoveryProbe = Readonly<{
  probeToken: string;
  correlationId: string;
  /** Checkpoint once with the token; never refreshed by a retry. */
  requestedAt: string;
}>;

export type EnrichmentDiscoveryRequestWatermark = Readonly<{
  probeToken: string;
  requestedAt: string;
}>;

export type ReserveEnrichmentDiscoveryProbeResult =
  | Readonly<{ outcome: "admitted"; lease: EnrichmentDiscoveryProbeLease }>
  | Readonly<{ outcome: "current"; proof: EnrichmentAdmissionProof }>
  | Readonly<{ outcome: "waiting"; nextEligibleAt: string }>
  | Readonly<{ outcome: "refused"; errorCode: EnrichmentConnectionErrorCode }>
  | Readonly<{ outcome: "revoked" | "stale" | "unavailable" }>;

export type SettleEnrichmentDiscoveryProbe = Readonly<{
  connectionId: string;
  probeToken: string;
  correlationId: string;
  observation: EnrichmentDiscoveryObservation;
}>;

export type LatchEnrichmentDiscoveryBilling =
  EnrichmentDiscoveryBillingEvidence &
    Readonly<{
      connectionId: string;
      correlationId: string;
    }>;

export type SettleEnrichmentDiscoveryProbeResult = Readonly<{
  outcome: "recorded" | "stale" | "revoked" | "billing_stopped" | "unavailable";
}>;

export type LatchEnrichmentDiscoveryBillingResult = Readonly<{
  outcome: "latched" | "already_latched" | "revoked" | "unavailable";
}>;

/** Protected M5 worker boundary shared by scheduled and publication probes. */
export interface EnrichmentDiscoveryProbePort {
  /**
   * Lock the canonical global Crust connection. Revocation and positive billing refuse
   * both parent and cron probes. Replaying a token never admits another dispatch.
   * A new lease lasts 30s, with a shared 15min minimum cooldown (provider reset may
   * extend it). A proof lives 45min: one younger than the cooldown is current, and an
   * older one answers only until the cooldown allows a refresh, staying consumable
   * while that refresh is leased. Expired
   * unsettled leases clear proof and become unknown; no token history is required.
   * Retain only the latest accepted token/request time. Refuse requests older than
   * 30s, more than 5s ahead of DB time, or at/below that time watermark; a repeated
   * token is always non-admitting. Time is sampled after the row lock. A cached
   * proof retains its original interval.
   */
  reserveEnrichmentDiscoveryProbe(
    command: ReserveEnrichmentDiscoveryProbe,
  ): Promise<ReserveEnrichmentDiscoveryProbeResult>;
  /**
   * Require the exact current token and unexpired lease under the connection lock.
   * Recheck revocation/billing before merging only owned keys. Never clear a batch
   * hold, overwrite a revoked row, or turn disconnected configuration into degraded.
   * Retry an unknown settlement with the durably retained safe observation, not a
   * new discovery request. Expiry can refuse health recovery, never erase billing.
   */
  settleEnrichmentDiscoveryProbe(
    command: SettleEnrichmentDiscoveryProbe,
  ): Promise<SettleEnrichmentDiscoveryProbeResult>;
  /**
   * Validate canonical connection identity and positive usage under its lock,
   * independently of lease validity. Preserve the first receipt and stop all further
   * probes; clear admission proof. If revoked, preserve the entire row byte-for-byte
   * and append only a redacted late-billing audit. Audits are not admission state.
   */
  latchEnrichmentDiscoveryBilling(
    command: LatchEnrichmentDiscoveryBilling,
  ): Promise<LatchEnrichmentDiscoveryBillingResult>;
}

export function parseReserveEnrichmentDiscoveryProbe(
  input: unknown,
): ReserveEnrichmentDiscoveryProbe | null {
  return enrichmentRecord(input, [
    "probeToken",
    "correlationId",
    "requestedAt",
  ]) &&
    enrichmentUuid(input.probeToken) &&
    enrichmentUuid(input.correlationId) &&
    enrichmentTimestamp(input.requestedAt)
    ? Object.freeze({
        probeToken: input.probeToken,
        correlationId: input.correlationId,
        requestedAt: input.requestedAt,
      })
    : null;
}

/** Time/identity gate only; fresh never substitutes for SQL status, lease or cadence checks. */
export function evaluateEnrichmentDiscoveryRequestTiming(
  input: unknown,
  latestAccepted: EnrichmentDiscoveryRequestWatermark | null,
  now: Date,
): "fresh" | "replayed" | "stale" | "unavailable" {
  const command = parseReserveEnrichmentDiscoveryProbe(input);
  if (command === null || !Number.isFinite(now.valueOf())) return "unavailable";
  if (
    latestAccepted !== null &&
    (!enrichmentRecord(latestAccepted, ["probeToken", "requestedAt"]) ||
      !enrichmentUuid(latestAccepted.probeToken) ||
      !enrichmentTimestamp(latestAccepted.requestedAt))
  )
    return "unavailable";
  if (latestAccepted?.probeToken === command.probeToken) return "replayed";
  const requestTime = Date.parse(command.requestedAt);
  if (
    requestTime < now.valueOf() - enrichmentDiscoveryRequestMaximumAgeMs ||
    requestTime > now.valueOf() + enrichmentDiscoveryRequestFutureSkewMs ||
    (latestAccepted !== null &&
      requestTime <= Date.parse(latestAccepted.requestedAt))
  )
    return "stale";
  return "fresh";
}

export function parseEnrichmentDiscoveryProbeLease(
  input: unknown,
): EnrichmentDiscoveryProbeLease | null {
  if (
    !enrichmentRecord(input, [
      "connectionId",
      "probeToken",
      "startedAt",
      "expiresAt",
      "tokenLimitRpm",
    ]) ||
    !enrichmentUuid(input.connectionId) ||
    !enrichmentUuid(input.probeToken) ||
    !enrichmentTimestamp(input.startedAt) ||
    !enrichmentTimestamp(input.expiresAt) ||
    (input.tokenLimitRpm !== null && !enrichmentNatural(input.tokenLimitRpm))
  )
    return null;
  const span = Date.parse(input.expiresAt) - Date.parse(input.startedAt);
  return span > 0 && span <= enrichmentDiscoveryLeaseMs
    ? Object.freeze({
        connectionId: input.connectionId,
        probeToken: input.probeToken,
        startedAt: input.startedAt,
        expiresAt: input.expiresAt,
        tokenLimitRpm: input.tokenLimitRpm,
      })
    : null;
}

export function parseReserveEnrichmentDiscoveryProbeResult(
  input: unknown,
  command: ReserveEnrichmentDiscoveryProbe,
  now: Date,
): ReserveEnrichmentDiscoveryProbeResult | null {
  if (!Number.isFinite(now.valueOf())) return null;
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, ["revoked", "stale", "unavailable"])
  )
    return Object.freeze({ outcome: input.outcome });
  if (
    enrichmentRecord(input, ["outcome", "errorCode"]) &&
    input.outcome === "refused" &&
    enrichmentEnum(input.errorCode, enrichmentConnectionErrorCodes)
  )
    return Object.freeze({ outcome: "refused", errorCode: input.errorCode });
  if (
    enrichmentRecord(input, ["outcome", "nextEligibleAt"]) &&
    input.outcome === "waiting" &&
    enrichmentTimestamp(input.nextEligibleAt) &&
    Date.parse(input.nextEligibleAt) > now.valueOf()
  )
    return Object.freeze({
      outcome: "waiting",
      nextEligibleAt: input.nextEligibleAt,
    });
  if (
    enrichmentRecord(input, ["outcome", "proof"]) &&
    input.outcome === "current"
  ) {
    const proof = parseEnrichmentAdmissionProof(input.proof);
    return proof !== null &&
      proof.creditsRemaining !== 0 &&
      isEnrichmentAdmissionProofCurrent(proof, now)
      ? Object.freeze({ outcome: "current", proof })
      : null;
  }
  if (
    !enrichmentRecord(input, ["outcome", "lease"]) ||
    input.outcome !== "admitted"
  )
    return null;
  const lease = parseEnrichmentDiscoveryProbeLease(input.lease);
  return lease !== null &&
    lease.probeToken === command.probeToken &&
    Date.parse(lease.startedAt) <= now.valueOf() &&
    now.valueOf() < Date.parse(lease.expiresAt)
    ? Object.freeze({ outcome: "admitted", lease })
    : null;
}

export function parseEnrichmentDiscoveryObservation(
  input: unknown,
): EnrichmentDiscoveryObservation | null {
  if (
    !enrichmentRecord(input, [
      "schemaVersion",
      "observedAt",
      "status",
      "errorCode",
      "admissionProof",
      "observedAccess",
      "creditsRemaining",
      "retryAfterMs",
      "billingEvidence",
    ]) ||
    input.schemaVersion !== 1 ||
    !enrichmentTimestamp(input.observedAt) ||
    !enrichmentEnum(input.status, ["connected", "degraded", "disconnected"]) ||
    (input.errorCode !== null &&
      !enrichmentEnum(input.errorCode, enrichmentConnectionErrorCodes)) ||
    !enrichmentCredits(input.creditsRemaining) ||
    (input.retryAfterMs !== null &&
      (!enrichmentNatural(input.retryAfterMs) ||
        input.retryAfterMs > 86_400_250))
  )
    return null;
  const billingEvidence =
    input.billingEvidence === null
      ? null
      : parseEnrichmentDiscoveryBillingEvidence(input.billingEvidence);
  if (
    (input.billingEvidence !== null && billingEvidence === null) ||
    (input.errorCode === "provider_discovery_billed") !==
      (billingEvidence !== null)
  )
    return null;
  const access =
    input.observedAccess === null
      ? null
      : parseEnrichmentAccountAccess(input.observedAccess);
  if (input.observedAccess !== null && access === null) return null;
  const proof =
    input.admissionProof === null
      ? null
      : parseEnrichmentAdmissionProof(input.admissionProof);
  if (input.status === "connected") {
    if (
      input.errorCode !== null ||
      proof === null ||
      access === null ||
      input.creditsRemaining === 0 ||
      proof.observedAt !== input.observedAt ||
      proof.creditsRemaining !== input.creditsRemaining ||
      proof.effectiveRateLimitRpm !== access.effectiveRateLimitRpm ||
      proof.tokenLimitRpm !== access.tokenLimitRpm
    )
      return null;
  } else {
    if (
      input.errorCode === null ||
      input.admissionProof !== null ||
      ((input.errorCode === "provider_not_configured" ||
        input.errorCode === "provider_authentication_failed") &&
        input.status !== "disconnected")
    )
      return null;
  }
  return Object.freeze({
    schemaVersion: 1,
    observedAt: input.observedAt,
    status: input.status,
    errorCode: input.errorCode,
    admissionProof: proof,
    observedAccess: access,
    creditsRemaining: input.creditsRemaining,
    retryAfterMs: input.retryAfterMs,
    billingEvidence,
  });
}

export function parseSettleEnrichmentDiscoveryProbe(
  input: unknown,
): SettleEnrichmentDiscoveryProbe | null {
  if (
    !enrichmentRecord(input, [
      "connectionId",
      "probeToken",
      "correlationId",
      "observation",
    ]) ||
    !enrichmentUuid(input.connectionId) ||
    !enrichmentUuid(input.probeToken) ||
    !enrichmentUuid(input.correlationId)
  )
    return null;
  const observation = parseEnrichmentDiscoveryObservation(input.observation);
  return observation === null
    ? null
    : Object.freeze({
        connectionId: input.connectionId,
        probeToken: input.probeToken,
        correlationId: input.correlationId,
        observation,
      });
}

export function parseLatchEnrichmentDiscoveryBilling(
  input: unknown,
): LatchEnrichmentDiscoveryBilling | null {
  return enrichmentRecord(input, [
    "connectionId",
    "correlationId",
    "discoveryStage",
    "creditsUsed",
  ]) &&
    enrichmentUuid(input.connectionId) &&
    enrichmentUuid(input.correlationId) &&
    enrichmentEnum(input.discoveryStage, ["permissions", "credits"]) &&
    enrichmentCredits(input.creditsUsed) &&
    input.creditsUsed !== null &&
    input.creditsUsed > 0
    ? Object.freeze({
        connectionId: input.connectionId,
        correlationId: input.correlationId,
        discoveryStage: input.discoveryStage,
        creditsUsed: input.creditsUsed,
      })
    : null;
}

export function parseSettleEnrichmentDiscoveryProbeResult(
  input: unknown,
): SettleEnrichmentDiscoveryProbeResult | null {
  return enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "recorded",
      "stale",
      "revoked",
      "billing_stopped",
      "unavailable",
    ])
    ? Object.freeze({ outcome: input.outcome })
    : null;
}

export function parseLatchEnrichmentDiscoveryBillingResult(
  input: unknown,
): LatchEnrichmentDiscoveryBillingResult | null {
  return enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "latched",
      "already_latched",
      "revoked",
      "unavailable",
    ])
    ? Object.freeze({ outcome: input.outcome })
    : null;
}
