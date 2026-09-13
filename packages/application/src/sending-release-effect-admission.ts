export const sendingReleaseEffectOperations = Object.freeze([
  "activate",
  "leads_add",
  "lead_resume",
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
  | Readonly<{ outcome: "admitted" | "replayed"; admissionId?: string }>
  | Readonly<{
      outcome: "denied";
      reason: SendingReleaseEffectAdmissionDenial;
    }>
  | Readonly<{ outcome: "unavailable" }>;

export interface SendingReleaseEffectAdmissionPort {
  admit(
    request: SendingReleaseEffectAdmissionRequest,
  ): Promise<SendingReleaseEffectAdmissionResult>;
}

export type SendingReleaseEffectAdmissionFailure =
  | `release_authority_${SendingReleaseEffectAdmissionDenial}`
  | "release_authority_unavailable";

export function requiresSendingReleaseEffectAdmission(
  operation: string,
): operation is SendingReleaseEffectOperation {
  return sendingReleaseEffectOperations.some((item) => item === operation);
}

export async function admitSendingReleaseEffect(
  port: SendingReleaseEffectAdmissionPort,
  request: SendingReleaseEffectAdmissionRequest,
): Promise<
  | Readonly<{ outcome: "admitted" }>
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
          result.admissionId.length > 0))
    )
      return { outcome: "admitted" };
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
  } catch {
    // A failed admission call is proof that no provider effect was authorized.
  }
  return { outcome: "refused", reason: "release_authority_unavailable" };
}
