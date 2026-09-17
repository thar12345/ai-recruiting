import type { TriageActor } from "./ports.ts";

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
  "triage_conflict",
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
  "not_found",
  "actor_forbidden",
] as const);

export type DismissUnmatchedReplyOutcome =
  (typeof dismissUnmatchedReplyOutcomes)[number];

export type LinkUnmatchedReplyCommand = Readonly<{
  actor: TriageActor;
  candidacyId: string;
  conversationId: string;
  correlationId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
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

export interface UnmatchedReplyStorePort {
  readonly dismissUnmatchedReply: (
    command: DismissUnmatchedReplyCommand,
  ) => Promise<Readonly<{ outcome: DismissUnmatchedReplyOutcome }>>;
  readonly linkUnmatchedReply: (
    command: LinkUnmatchedReplyCommand,
  ) => Promise<Readonly<{ outcome: LinkUnmatchedReplyOutcome }>>;
}
