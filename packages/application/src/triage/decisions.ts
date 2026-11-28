import type { TriageActor } from "./ports.ts";
import type { TriageConflictResult } from "./thread-commands.ts";

/**
 * `private.decline_triage_thread`. Declining records why the Role passed on
 * the candidate and suppresses nobody (D1): the Company may still hear from
 * them for another Role.
 */
export const declineTriageThreadOutcomes = Object.freeze([
  "declined",
  "triage_conflict",
  "thread_closed",
  "thread_unmatched",
  "reason_required",
  "unknown_chip",
  "duplicate_chip",
  "text_too_long",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type DeclineTriageThreadOutcome =
  (typeof declineTriageThreadOutcomes)[number];

/**
 * `private.close_triage_thread_not_interested`. The Company suppression is
 * written first, inside the same transaction, so a thread is never closed as
 * Not interested without it. `no_suppression_identifier` is a Person with no
 * address or profile to suppress, and writes nothing.
 */
export const closeTriageThreadNotInterestedOutcomes = Object.freeze([
  "closed_not_interested",
  "triage_conflict",
  "thread_closed",
  "thread_unmatched",
  "no_suppression_identifier",
  "reason_required",
  "unknown_chip",
  "duplicate_chip",
  "text_too_long",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type CloseTriageThreadNotInterestedOutcome =
  (typeof closeTriageThreadNotInterestedOutcomes)[number];

/**
 * What `apply_company_suppression` did. A Person already suppressed at the
 * Company still closes the thread; the audit records which it was.
 */
export const triageSuppressionOutcomes = Object.freeze([
  "created",
  "reactivated",
  "already_suppressed",
  "identifiers_added",
] as const);

export type TriageSuppressionOutcome =
  (typeof triageSuppressionOutcomes)[number];

/**
 * `private.submit_from_triage`. `role_brain_unapproved` is a Role with no
 * approved Brain version to pin the submission to, `draft_not_usable` a
 * source draft that is another candidacy's, not a submission note, or already
 * sent or discarded, and `draft_already_submitted` a source draft an earlier
 * submission already used.
 */
export const submitFromTriageOutcomes = Object.freeze([
  "submitted",
  "submission_in_flight",
  "client_passed_for_role",
  "intro_already_sent",
  "triage_conflict",
  "thread_closed",
  "thread_unmatched",
  "role_brain_unapproved",
  "draft_not_usable",
  "draft_already_submitted",
  /** A LinkedIn conversation: Submit is not offered from one yet. */
  "channel_unsupported",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type SubmitFromTriageOutcome = (typeof submitFromTriageOutcomes)[number];

type TriageDecisionCommand = Readonly<{
  actor: TriageActor;
  conversationId: string;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
}>;

/**
 * Chips are the domain's closed codes; a Decline may also carry the Role
 * Brain's current anti-pattern item ids, which only the database can confirm
 * are current. Blank text is absent.
 */
export type DeclineTriageThreadCommand = TriageDecisionCommand &
  Readonly<{ chips: readonly string[]; text: string | null }>;

export type CloseTriageThreadNotInterestedCommand = DeclineTriageThreadCommand;

/**
 * The note the CPL approved, the draft it started from, if any, and whether
 * the CPL removed the employer logo from this one card.
 */
export type SubmitFromTriageCommand = TriageDecisionCommand &
  Readonly<{
    noteText: string;
    removeEmployerLogo: boolean;
    sourceDraftId: string | null;
  }>;

/**
 * `private.load_triage_submission_card_preview`: the facts and visuals Submit
 * would freeze into the Slack card, read before submitting. It applies
 * Submit's actor, thread and owner checks without Submit's lock.
 */
export const triageSubmissionCardPreviewOutcomes = Object.freeze([
  "loaded",
  "thread_unmatched",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type TriageSubmissionCardPreviewOutcome =
  (typeof triageSubmissionCardPreviewOutcomes)[number];

/** The card's images are the exact URLs Slack would be given. */
export type TriageSubmissionCardPreview = Readonly<{
  candidateName: string;
  cplFirstName: string;
  headline: string | null;
  linkedinUrl: string | null;
  presentation: Readonly<{
    employerLogoUrl: string | null;
    employerName: string | null;
    photoUrl: string | null;
  }>;
  roleTitle: string;
}>;

/**
 * The messages Submit would freeze into the card thread, as the snapshot
 * freezes each line, and the formatter version the snapshot would select.
 * Bodies are candidate content: they go only to the Member's page.
 */
export type TriageSubmissionTranscriptPreview = Readonly<{
  formatterVersion: 2 | 3 | 4;
  lines: readonly Readonly<{
    at: string;
    author: string;
    body: string;
    direction: "inbound" | "outbound";
  }>[];
}>;

export type LoadTriageSubmissionCardPreviewQuery = Readonly<{
  actor: TriageActor;
  conversationId: string;
}>;

export type LoadTriageSubmissionCardPreviewPortResult =
  | Readonly<{
      card: TriageSubmissionCardPreview;
      outcome: "loaded";
      transcript: TriageSubmissionTranscriptPreview;
    }>
  | Readonly<{
      outcome: Exclude<TriageSubmissionCardPreviewOutcome, "loaded">;
    }>;

export type DeclineTriageThreadPortResult =
  | Readonly<{
      feedbackEventId: string;
      outcome: "declined";
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        DeclineTriageThreadOutcome,
        "declined" | "triage_conflict"
      >;
    }>;

export type CloseTriageThreadNotInterestedPortResult =
  | Readonly<{
      feedbackEventId: string;
      outcome: "closed_not_interested";
      suppressionId: string;
      suppressionOutcome: TriageSuppressionOutcome;
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        CloseTriageThreadNotInterestedOutcome,
        "closed_not_interested" | "triage_conflict"
      >;
    }>;

export type SubmitFromTriagePortResult =
  | Readonly<{
      outcome: "submitted";
      submissionId: string;
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        SubmitFromTriageOutcome,
        "submitted" | "triage_conflict"
      >;
    }>;

export interface TriageDecisionStorePort {
  readonly closeTriageThreadNotInterested: (
    command: CloseTriageThreadNotInterestedCommand,
  ) => Promise<CloseTriageThreadNotInterestedPortResult>;
  readonly declineTriageThread: (
    command: DeclineTriageThreadCommand,
  ) => Promise<DeclineTriageThreadPortResult>;
  readonly loadTriageSubmissionCardPreview: (
    query: LoadTriageSubmissionCardPreviewQuery,
  ) => Promise<LoadTriageSubmissionCardPreviewPortResult>;
  readonly submitFromTriage: (
    command: SubmitFromTriageCommand,
  ) => Promise<SubmitFromTriagePortResult>;
}
