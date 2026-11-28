import type { OutreachActor } from "./outreach-sending.ts";
import type { SendingEnrollmentStatus } from "@provena/domain";
import type { LinkedInStageParticipation } from "./linkedin-delivery-ledger.ts";

/** The database rolls the entire parent transaction back on incomplete scope. */
export const linkedInControlInventoryIncompleteCode =
  "linkedin_control_inventory_incomplete";
export type LinkedInControlCause =
  "manual_pause" | "manual_stop" | "role_archived" | "suppression" | "reply";
export type LinkedInControlTarget =
  | Readonly<{
      type: "stage";
      stageId: string;
      versionId: string;
      reviewId: string;
      senderContextId: string;
      senderAccountId: string;
      physicalSenderId: string;
      providerConnectionId: string;
      workspaceId: string;
      providerAccountId: string;
      providerCampaignId: string | null;
      providerListId: string | null;
    }>
  | Readonly<{
      type: "participation";
      participation: LinkedInStageParticipation;
    }>
  | Readonly<{ type: "unresolved_enrollment"; enrollmentId: string }>
  | Readonly<{
      type: "local_enrollment";
      enrollmentId: string;
      proof: "proven_no_dispatch";
    }>;
export type LinkedInControlIntent = Readonly<{
  intentId: string;
  companyId: string;
  roleId: string;
  kind: "pause" | "stop" | "local_stop";
  cause: LinkedInControlCause;
  sourceKey: string;
  target: LinkedInControlTarget;
  requestedAt: string;
  correlationId: string;
}>;
export type LinkedInLocalControlResult =
  | Readonly<{
      outcome: "paused" | "stopping" | "stopped";
      generation: number | null;
      intentsCreated: number;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "not_found"
        | "not_activated"
        | "invalid_request"
        | "conflict"
        | "incomplete";
    }>;
export interface LinkedInControlsPort {
  loadLinkedInControlState(
    actor: OutreachActor,
    command: Readonly<{ companyId: string; roleId: string }>,
  ): Promise<
    | Readonly<{
        outcome: "loaded";
        generation: number | null;
        enabled: boolean;
        pauseKind: "manual_pause" | "role_archived" | null;
        pausedAt: string | null;
        enrollments: readonly Readonly<{
          enrollmentId: string;
          status: SendingEnrollmentStatus;
        }>[];
      }>
    | Readonly<{
        outcome:
          "actor_forbidden" | "not_found" | "invalid_request" | "incomplete";
      }>
  >;
  pauseLinkedInRole(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string;
      expectedGeneration: number;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ): Promise<LinkedInLocalControlResult>;
  stopLinkedInEnrollment(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string;
      enrollmentId: string;
      /** Managed LinkedIn has no Resume transition in this slice. Status CAS
       * is checked while holding the enrollment fence; immutable terminal
       * intent and command receipts prevent a stale stop from reopening work. */
      expectedStatus: SendingEnrollmentStatus;
      idempotencyKey: string;
      correlationId: string;
    }>,
  ): Promise<LinkedInLocalControlResult>;
  /** Read-only bounded inventory. There is no claim, HTTP permission, remote
   * stop acknowledgment or Resume capability in this store. */
  loadLinkedInControlIntents(
    command: Readonly<{
      companyId: string;
      roleId: string;
      enrollmentId: string | null;
    }>,
  ): Promise<
    | Readonly<{ outcome: "loaded"; intents: readonly LinkedInControlIntent[] }>
    | Readonly<{ outcome: "not_found" | "invalid_request" | "incomplete" }>
  >;
}

export class LinkedInControlInventoryIncompleteError extends Error {
  readonly code = linkedInControlInventoryIncompleteCode;
  constructor() {
    super("LinkedIn control inventory is incomplete.");
    this.name = "LinkedInControlInventoryIncompleteError";
  }
}
