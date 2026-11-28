/**
 * The LinkedIn review panel's one command, with no server-only imports so the
 * panel can type against it.
 */

export type ResolveLinkedInReviewInput = Readonly<{
  /** Link only: one of the enrollments the review offered. */
  enrollmentId: string | null;
  expectedVersion: number;
  idempotencyKey: string;
  kind: "dismiss" | "link";
  /** Dismiss only; empty once trimmed records no note. */
  note: string;
  observationId: string;
}>;

export const linkedInReviewErrorCodes = Object.freeze([
  /** Another Member resolved or changed it since it loaded. */
  "conflict",
  "already_resolved",
  /** The chosen candidate is no longer one the review offers. */
  "choice_not_offered",
  /** LinkedIn outreach could not be fully checked; nothing changed. */
  "incomplete",
  "idempotency_conflict",
  "invalid",
  "note_too_long",
  "not_enabled",
  "not_found",
  "unavailable",
] as const);

export type LinkedInReviewErrorCode = (typeof linkedInReviewErrorCodes)[number];

export type ResolveLinkedInReviewActionState =
  /** The message joined that Role conversation as the candidate's reply. */
  | Readonly<{
      conversationId: string;
      /** The conversation already opens in Triage for this Member. */
      conversationReadable: boolean;
      status: "linked";
    }>
  /** Recorded as reviewed; nothing resumed. */
  | Readonly<{ status: "dismissed" }>
  | Readonly<{ code: LinkedInReviewErrorCode; status: "error" }>;
