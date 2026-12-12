export const sendingReleaseEffectOperations = Object.freeze([
  "activate",
  "leads_add",
  "lead_resume",
  "create",
  "update",
  "configure_day",
] as const);

export type SendingReleaseEffectOperation =
  (typeof sendingReleaseEffectOperations)[number];

export const sendingReleaseEffectAdmissionDenials = Object.freeze([
  "authorization_missing",
  "authorization_expired",
  "authorization_revoked",
  "capability_evidence_expired",
  "provider_connection_unavailable",
  "provider_binding_mismatch",
  "control_unavailable",
  "prior_role_contact",
  "concurrent_outreach",
  "outcome_uncertain",
  "stale_control",
  "conflict",
] as const);

export type SendingReleaseEffectAdmissionDenial =
  (typeof sendingReleaseEffectAdmissionDenials)[number];

/**
 * Identifiers for the already-claimed provider effect. The adapter binds the
 * current provider credential digest; application code never reads runtime
 * configuration or treats configuration as authority.
 */
export type SendingReleaseEffectAdmissionRequest = Readonly<{
  operation: SendingReleaseEffectOperation;
  providerConnectionId: string;
  controlRequestId: string;
  effectSubjectId: string;
  effectKey: string;
  ownerToken: string;
  ownerGeneration: number;
  effectToken: string;
  effectGeneration: number;
  correlationId: string;
}>;

export type SendingReleaseEffectAdmissionResult =
  | Readonly<{
      outcome: "admitted" | "replayed";
      admissionId?: string;
      validUntil?: number;
    }>
  | Readonly<{
      outcome: "denied";
      reason: SendingReleaseEffectAdmissionDenial;
    }>
  /** `database_timeout`: the database cancelled the admission check or the
   * worker stopped waiting for it. No admission was observed, so the worker
   * refuses; after a driver read timeout the statement may still have
   * committed an admission the worker never acts on. */
  | Readonly<{ outcome: "unavailable"; cause?: "database_timeout" }>;

export interface SendingReleaseEffectAdmissionPort {
  /** Workflow-owned mode. Event payloads cannot broaden admission policy. */
  readonly admissionPolicy?: "scoped_acceptance_v1";
  admit(
    request: SendingReleaseEffectAdmissionRequest,
  ): Promise<SendingReleaseEffectAdmissionResult>;
}

export type SendingReleaseEffectAdmissionFailure =
  | `release_authority_${SendingReleaseEffectAdmissionDenial}`
  | "release_authority_timeout"
  | "release_authority_unavailable";

export function requiresSendingReleaseEffectAdmission(
  operation: string,
  admissionPolicy?: "scoped_acceptance_v1",
): operation is SendingReleaseEffectOperation {
  return (
    admissionPolicy === "scoped_acceptance_v1"
      ? sendingReleaseEffectOperations
      : ["activate", "leads_add", "lead_resume"]
  ).some((item) => item === operation);
}

export async function admitSendingReleaseEffect(
  port: SendingReleaseEffectAdmissionPort,
  request: SendingReleaseEffectAdmissionRequest,
): Promise<
  | Readonly<{ outcome: "admitted"; validUntil?: number }>
  | Readonly<{
      outcome: "refused";
      reason: SendingReleaseEffectAdmissionFailure;
    }>
> {
  try {
    const result = await port.admit(request);
    if (
      (result.outcome === "admitted" || result.outcome === "replayed") &&
      (result.admissionId === undefined ||
        (typeof result.admissionId === "string" &&
          result.admissionId.length > 0)) &&
      (result.validUntil === undefined
        ? port.admissionPolicy !== "scoped_acceptance_v1"
        : Number.isSafeInteger(result.validUntil) &&
          result.validUntil > 0 &&
          Number.isFinite(new Date(result.validUntil).getTime()))
    )
      return result.validUntil === undefined
        ? { outcome: "admitted" }
        : { outcome: "admitted", validUntil: result.validUntil };
    if (
      result.outcome === "denied" &&
      sendingReleaseEffectAdmissionDenials.some(
        (reason) => reason === result.reason,
      )
    )
      return {
        outcome: "refused",
        reason: `release_authority_${result.reason}`,
      };
    // Still a refusal, but named apart from an outage so a slow policy check
    // is not mistaken for the provider being down.
    if (result.outcome === "unavailable" && result.cause === "database_timeout")
      return { outcome: "refused", reason: "release_authority_timeout" };
  } catch {
    // A failed admission call is proof that no provider effect was authorized.
  }
  return { outcome: "refused", reason: "release_authority_unavailable" };
}
