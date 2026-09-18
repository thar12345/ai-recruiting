import type { TriageActor } from "./ports.ts";

/** `roles.client_review_enabled` at the moment of Submit. */
export const triageSubmissionReviewModes = Object.freeze([
  "required",
  "bypassed",
] as const);

export type TriageSubmissionReviewMode =
  (typeof triageSubmissionReviewModes)[number];

/** The most rows `load_role_submissions_awaiting_delivery` returns. */
export const roleSubmissionsAwaitingDeliveryLimit = 50;

/**
 * A submission a Member made from Triage that nothing has delivered to the
 * client yet. It carries no note body; `conversationId` is the thread the
 * submission came from, as it stands after any merge or link.
 */
export type RoleSubmissionAwaitingDelivery = Readonly<{
  candidacyId: string;
  candidateName: string;
  conversationId: string;
  reviewMode: TriageSubmissionReviewMode;
  submissionId: string;
  submittedAt: string;
  submittedByDisplayName: string | null;
}>;

export type RoleSubmissionsAwaitingDeliveryResult =
  | Readonly<{
      generatedAt: string;
      outcome: "loaded";
      /** Newest first. */
      rows: readonly RoleSubmissionAwaitingDelivery[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" | "not_found" }>;

export interface RoleSubmissionsReadPort {
  readonly loadRoleSubmissionsAwaitingDelivery: (
    query: Readonly<{ actor: TriageActor; roleId: string }>,
  ) => Promise<RoleSubmissionsAwaitingDeliveryResult>;
}
