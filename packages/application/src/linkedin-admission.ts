import type { OutreachActor } from "./outreach-sending.ts";

export type LinkedInAdmissionRefusal =
  | "not_found"
  | "not_activated"
  | "role_unavailable"
  | "review_required"
  | "sender_unavailable"
  | "not_linkedin_only"
  | "enrichment_incomplete"
  | "personal_email_available"
  | "profile_unavailable"
  | "suppressed"
  | "replied"
  | "prior_role_contact"
  | "concurrent_outreach"
  | "outcome_uncertain"
  | "email_outreach_exists"
  | "sender_profile_conflict"
  | "rendering_invalid";

export type ActivateLinkedInRoleCommand = Readonly<{
  roleId: string;
  expectedVersionId: string;
  expectedSenderContextId: string;
  expectedLockVersion: bigint;
  idempotencyKey: string;
  correlationId: string;
}>;
export type ActivateLinkedInRoleResult =
  | Readonly<{ outcome: "activated" | "replayed"; activationId: string }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "conflict"
        | "not_found"
        | "review_required"
        | "sender_unavailable"
        | "role_unavailable";
    }>;

export type AdmitLinkedInCandidateResult =
  | Readonly<{
      outcome: "admitted" | "already_admitted";
      enrollmentId: string;
      membershipId: string;
      versionId: string;
      senderContextId: string;
      senderAccountId: string;
      queueEnteredAt: Date;
    }>
  | Readonly<{ outcome: "excluded"; reason: LinkedInAdmissionRefusal }>;

export interface LinkedInAdmissionPort {
  releaseLinkedInPreContactReservation(
    command: Readonly<{ enrollmentId: string }>,
  ): Promise<Readonly<{ outcome: "released" | "held" | "not_found" }>>;
  loadLinkedInAdmissionStatus(
    actor: OutreachActor,
    command: Readonly<{ roleId: string; membershipIds: readonly string[] }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        observations: readonly Readonly<{
          membershipId: string;
          enrollmentId: string | null;
          reason: LinkedInAdmissionRefusal | null;
          observedAt: Date | null;
        }>[];
      }>
    | Readonly<{ outcome: "actor_forbidden" | "not_found" | "invalid_request" }>
  >;
  activateLinkedInRole(
    actor: OutreachActor,
    command: ActivateLinkedInRoleCommand,
  ): Promise<ActivateLinkedInRoleResult>;
  admitLinkedInCandidate(
    command: Readonly<{
      membershipId: string;
      correlationId: string;
    }>,
  ): Promise<AdmitLinkedInCandidateResult>;
  listPendingLinkedInAdmissions(
    command: Readonly<{
      roleId: string | null;
      limit: number;
    }>,
  ): Promise<readonly string[]>;
}
