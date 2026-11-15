import type { TriageActor } from "./ports.ts";
import type { TriageConflictResult } from "./thread-commands.ts";

/**
 * A candidacy may be linked only through a membership that could have received
 * the email being answered.
 */
export const unmatchedLinkEligibleMembershipStates = Object.freeze([
  "email_eligible",
  "enrolled",
  "completed",
] as const);

export type UnmatchedLinkEligibleMembershipState =
  (typeof unmatchedLinkEligibleMembershipStates)[number];

export function isUnmatchedLinkEligibleMembershipState(
  value: unknown,
): value is UnmatchedLinkEligibleMembershipState {
  return (unmatchedLinkEligibleMembershipStates as readonly unknown[]).includes(
    value,
  );
}

export const linkUnmatchedReplyOutcomes = Object.freeze([
  "linked",
  "already_linked",
  "not_unmatched",
  "candidate_not_on_role",
  "membership_not_eligible",
  "provider_connection_mismatch",
  "thread_closed",
  "triage_conflict",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type LinkUnmatchedReplyOutcome =
  (typeof linkUnmatchedReplyOutcomes)[number];

export const dismissUnmatchedReplyOutcomes = Object.freeze([
  "dismissed",
  "already_dismissed",
  "not_unmatched",
  "triage_conflict",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type DismissUnmatchedReplyOutcome =
  (typeof dismissUnmatchedReplyOutcomes)[number];

/**
 * Linking moves the reply into the candidacy's enrollment thread and deletes
 * the emptied unmatched conversation, so the command addresses the reply, which
 * survives, and a retry or a second Member still gets `already_linked`. It
 * requests classification of the linked reply, so the gate the database cannot
 * read is passed in.
 */
export type LinkUnmatchedReplyCommand = Readonly<{
  actor: TriageActor;
  candidacyId: string;
  classifierEnabled: boolean;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  replyMessageId: string;
}>;

/** The web follows `conversationId`: the thread the reply now belongs to. */
export type LinkUnmatchedReplyPortResult =
  | Readonly<{
      conversationId: string;
      outcome: "linked";
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | Readonly<{
      conversationId: string;
      outcome: "already_linked";
      triageLockVersion: number;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        LinkUnmatchedReplyOutcome,
        "already_linked" | "linked" | "triage_conflict"
      >;
    }>;

/** Dismissal is reversible only by an operator runbook, never by a Member. */
export type DismissUnmatchedReplyCommand = Readonly<{
  actor: TriageActor;
  conversationId: string;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  note: string | null;
}>;

export type DismissUnmatchedReplyPortResult =
  | Readonly<{
      edgeCaseId: string;
      outcome: "dismissed";
      triageLockVersion: number;
      wasReplayed: boolean;
    }>
  | TriageConflictResult
  | Readonly<{
      outcome: Exclude<
        DismissUnmatchedReplyOutcome,
        "dismissed" | "triage_conflict"
      >;
    }>;

export interface UnmatchedReplyStorePort {
  readonly dismissUnmatchedReply: (
    command: DismissUnmatchedReplyCommand,
  ) => Promise<DismissUnmatchedReplyPortResult>;
  readonly linkUnmatchedReply: (
    command: LinkUnmatchedReplyCommand,
  ) => Promise<LinkUnmatchedReplyPortResult>;
}

/** The most rows and the longest query the candidate search accepts. */
export const unmatchedLinkCandidateSearchLimit = 20;
export const unmatchedLinkCandidateQueryMaxLength = 200;

/**
 * Candidacies on the Role the receiving mailbox belongs to, through a
 * membership that could have received the email. `sameAddress` rows, whose
 * address normalises to the sender's, come first.
 */
export type SearchUnmatchedLinkCandidatesQuery = Readonly<{
  actor: TriageActor;
  conversationId: string;
  /** Between 1 and 20. */
  limit: number;
  /** Matched against name and address; null lists every eligible row. */
  query: string | null;
}>;

export type UnmatchedLinkCandidate = Readonly<{
  address: string | null;
  candidacyId: string;
  currentTitle: string | null;
  membershipStatus: UnmatchedLinkEligibleMembershipState;
  name: string;
  personId: string;
  sameAddress: boolean;
}>;

/**
 * `role_unresolved` is an unmatched reply whose receiving mailbox belongs to
 * no Role, so there is nobody it could be linked to.
 */
export type SearchUnmatchedLinkCandidatesResult =
  | Readonly<{
      companyName: string;
      generatedAt: string;
      outcome: "loaded";
      roleId: string;
      roleTitle: string;
      rows: readonly UnmatchedLinkCandidate[];
      senderAddress: string | null;
    }>
  | Readonly<{
      outcome:
        "actor_forbidden" | "invalid_request" | "not_found" | "role_unresolved";
    }>;

export interface UnmatchedReplyReadPort {
  readonly searchUnmatchedLinkCandidates: (
    query: SearchUnmatchedLinkCandidatesQuery,
  ) => Promise<SearchUnmatchedLinkCandidatesResult>;
}

/** Exact-message review never changes the thread's latest-reply identity. */
export type HistoricalReplyReviewCandidate = Readonly<{
  enrollmentId: string;
  candidacyId: string;
  roleId: string;
  roleTitle: string;
  companyName: string;
  candidateName: string;
  enrolledAt: string | null;
}>;

export type HistoricalReplyReview = Readonly<{
  replyMessageId: string;
  receivedAt: string;
  senderAddress: string | null;
  mailboxAddress: string | null;
  candidates: readonly HistoricalReplyReviewCandidate[];
}>;

export type LoadHistoricalReplyReviewsQuery = Readonly<{
  actor: TriageActor;
  conversationId: string;
}>;

export type LoadHistoricalReplyReviewsResult =
  | Readonly<{
      outcome: "loaded";
      conversationId: string;
      triageLockVersion: number;
      replies: readonly HistoricalReplyReview[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" | "not_found" }>;

export type ReviewHistoricalReplyCommand = Readonly<{
  actor: TriageActor;
  conversationId: string;
  replyMessageId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  correlationId: string;
  classifierEnabled: boolean;
  decision:
    | Readonly<{ kind: "link"; enrollmentId: string }>
    | Readonly<{ kind: "dismiss"; note: string | null }>;
}>;

export type ReviewHistoricalReplyResult =
  | Readonly<{
      outcome: "reviewed";
      conversationId: string;
      triageLockVersion: number;
      wasReplayed: boolean;
      decision: "link" | "dismiss";
    }>
  | TriageConflictResult
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "invalid_request"
        | "not_found"
        | "not_pending"
        | "owner_inactive"
        | "candidate_not_eligible"
        | "idempotency_conflict";
    }>;

export interface HistoricalReplyReviewPort {
  loadHistoricalReplyReviews(
    query: LoadHistoricalReplyReviewsQuery,
  ): Promise<LoadHistoricalReplyReviewsResult>;
  reviewHistoricalReply(
    command: ReviewHistoricalReplyCommand,
  ): Promise<ReviewHistoricalReplyResult>;
}
