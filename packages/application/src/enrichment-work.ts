import type { ContactEnrichmentErrorCode } from "./contact-enrichment-port.ts";
import {
  enrichmentEnum,
  enrichmentNatural,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "./enrichment-values.ts";

export const enrichmentProviderFailureCodes = Object.freeze([
  "provider_not_configured",
  "provider_invalid_request",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
  "provider_response_malformed",
] as const satisfies readonly ContactEnrichmentErrorCode[]);

export const enrichmentHaltCodes = Object.freeze([
  "role_inactive",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_not_entitled",
  "provider_discovery_billed",
  "dispatch_failed",
] as const);
export type EnrichmentHaltCode = (typeof enrichmentHaltCodes)[number];

export const enrichmentWaitCodes = Object.freeze([
  "retry_budget",
  "person_spacing",
  "person_in_flight",
  "call_gate",
  "provider_cooldown",
  "publication_order",
  "provider_rate_limited",
  "provider_unavailable",
  "provider_timeout",
] as const);
export type EnrichmentWaitCode = (typeof enrichmentWaitCodes)[number];

export const enrichmentWorkFailureCodes = Object.freeze([
  ...enrichmentProviderFailureCodes,
  "identifier_missing",
  "dispatch_failed",
  "ambiguous",
  "retries_exhausted",
] as const);
export type EnrichmentWorkFailureCode =
  (typeof enrichmentWorkFailureCodes)[number];

/** Persisted work facts, never inferred from pending age or an old attempt. */
export type EnrichmentWorkState =
  | Readonly<{ state: "queued" }>
  | Readonly<{
      state: "processing";
      attemptId: string;
      claimToken: string;
      leaseExpiresAt: string;
    }>
  | Readonly<{
      state: "waiting";
      reasonCode: EnrichmentWaitCode;
      nextEligibleAt: string;
    }>
  | Readonly<{ state: "completed"; contactMethodId: string }>
  | Readonly<{
      state: "miss";
      reasonCode: "unverified" | "invalid" | "work_only" | "not_found";
    }>
  | Readonly<{ state: "blocked"; reasonCode: "suppressed" }>
  | Readonly<{ state: "held"; reasonCode: EnrichmentHaltCode }>
  | Readonly<{
      state: "failed";
      reasonCode: EnrichmentWorkFailureCode;
      /** A rolling-budget boundary, not an automatic Retry authorization. */
      nextEligibleAt: string | null;
    }>;

export function parseEnrichmentWorkState(
  input: unknown,
): EnrichmentWorkState | null {
  if (typeof input !== "object" || input === null || !("state" in input))
    return null;
  switch (input.state) {
    case "queued":
      return enrichmentRecord(input, ["state"]) ? { state: "queued" } : null;
    case "processing":
      return enrichmentRecord(input, [
        "state",
        "attemptId",
        "claimToken",
        "leaseExpiresAt",
      ]) &&
        enrichmentUuid(input.attemptId) &&
        enrichmentUuid(input.claimToken) &&
        enrichmentTimestamp(input.leaseExpiresAt)
        ? {
            state: "processing",
            attemptId: input.attemptId,
            claimToken: input.claimToken,
            leaseExpiresAt: input.leaseExpiresAt,
          }
        : null;
    case "waiting":
      return enrichmentRecord(input, [
        "state",
        "reasonCode",
        "nextEligibleAt",
      ]) &&
        enrichmentEnum(input.reasonCode, enrichmentWaitCodes) &&
        enrichmentTimestamp(input.nextEligibleAt)
        ? {
            state: "waiting",
            reasonCode: input.reasonCode,
            nextEligibleAt: input.nextEligibleAt,
          }
        : null;
    case "completed":
      return enrichmentRecord(input, ["state", "contactMethodId"]) &&
        enrichmentUuid(input.contactMethodId)
        ? { state: "completed", contactMethodId: input.contactMethodId }
        : null;
    case "miss":
      return enrichmentRecord(input, ["state", "reasonCode"]) &&
        enrichmentEnum(input.reasonCode, [
          "unverified",
          "invalid",
          "work_only",
          "not_found",
        ])
        ? { state: "miss", reasonCode: input.reasonCode }
        : null;
    case "blocked":
      return enrichmentRecord(input, ["state", "reasonCode"]) &&
        input.reasonCode === "suppressed"
        ? { state: "blocked", reasonCode: "suppressed" }
        : null;
    case "held":
      return enrichmentRecord(input, ["state", "reasonCode"]) &&
        enrichmentEnum(input.reasonCode, enrichmentHaltCodes)
        ? { state: "held", reasonCode: input.reasonCode }
        : null;
    case "failed":
      return enrichmentRecord(input, [
        "state",
        "reasonCode",
        "nextEligibleAt",
      ]) &&
        enrichmentEnum(input.reasonCode, enrichmentWorkFailureCodes) &&
        (input.nextEligibleAt === null ||
          enrichmentTimestamp(input.nextEligibleAt))
        ? {
            state: "failed",
            reasonCode: input.reasonCode,
            nextEligibleAt: input.nextEligibleAt,
          }
        : null;
    default:
      return null;
  }
}

export type EnrichmentPolicy = Readonly<{
  reuseFreshnessDays: number;
  pendingSlowAfterMinutes: number;
  retryBudgetAttempts: number;
  retryBudgetHours: number;
  attemptLeaseMinutes: number;
  callSpacingSeconds: number;
  callPermitSeconds: number;
  personCallSpacingSeconds: number;
  dispatchRecoveryLimit: number;
  dispatchRecoveryAfterMinutes: number;
  creditPriceMinor: number | null;
  currency: string | null;
  updatedByMemberId: string | null;
  updatedAt: string;
}>;

/** No fallback policy or invented zero price. SQL owns mutable policy validation. */
export function parseEnrichmentPolicy(input: unknown): EnrichmentPolicy | null {
  if (
    !enrichmentRecord(input, [
      "reuseFreshnessDays",
      "pendingSlowAfterMinutes",
      "retryBudgetAttempts",
      "retryBudgetHours",
      "attemptLeaseMinutes",
      "callSpacingSeconds",
      "callPermitSeconds",
      "personCallSpacingSeconds",
      "dispatchRecoveryLimit",
      "dispatchRecoveryAfterMinutes",
      "creditPriceMinor",
      "currency",
      "updatedByMemberId",
      "updatedAt",
    ]) ||
    !enrichmentNatural(input.reuseFreshnessDays) ||
    input.reuseFreshnessDays === 0 ||
    !enrichmentNatural(input.pendingSlowAfterMinutes) ||
    input.pendingSlowAfterMinutes === 0 ||
    !enrichmentNatural(input.retryBudgetAttempts) ||
    input.retryBudgetAttempts === 0 ||
    !enrichmentNatural(input.retryBudgetHours) ||
    input.retryBudgetHours === 0 ||
    !enrichmentNatural(input.attemptLeaseMinutes) ||
    input.attemptLeaseMinutes === 0 ||
    !enrichmentNatural(input.callSpacingSeconds) ||
    input.callSpacingSeconds < 6 ||
    !enrichmentNatural(input.callPermitSeconds) ||
    input.callPermitSeconds <= 30 ||
    !enrichmentNatural(input.personCallSpacingSeconds) ||
    input.personCallSpacingSeconds < 60 ||
    !enrichmentNatural(input.dispatchRecoveryLimit) ||
    !enrichmentNatural(input.dispatchRecoveryAfterMinutes) ||
    input.dispatchRecoveryAfterMinutes === 0 ||
    !(
      input.creditPriceMinor === null ||
      enrichmentNatural(input.creditPriceMinor)
    ) ||
    !(
      input.currency === null ||
      (typeof input.currency === "string" && /^[A-Z]{3}$/.test(input.currency))
    ) ||
    (input.creditPriceMinor === null) !== (input.currency === null) ||
    !(
      input.updatedByMemberId === null ||
      enrichmentUuid(input.updatedByMemberId)
    ) ||
    !enrichmentTimestamp(input.updatedAt)
  )
    return null;
  return {
    reuseFreshnessDays: input.reuseFreshnessDays,
    pendingSlowAfterMinutes: input.pendingSlowAfterMinutes,
    retryBudgetAttempts: input.retryBudgetAttempts,
    retryBudgetHours: input.retryBudgetHours,
    attemptLeaseMinutes: input.attemptLeaseMinutes,
    callSpacingSeconds: input.callSpacingSeconds,
    callPermitSeconds: input.callPermitSeconds,
    personCallSpacingSeconds: input.personCallSpacingSeconds,
    dispatchRecoveryLimit: input.dispatchRecoveryLimit,
    dispatchRecoveryAfterMinutes: input.dispatchRecoveryAfterMinutes,
    creditPriceMinor: input.creditPriceMinor,
    currency: input.currency,
    updatedByMemberId: input.updatedByMemberId,
    updatedAt: input.updatedAt,
  };
}
