/**
 * Where a Triage thread sits and the one badge its row carries.
 *
 * `architecture.md` §3.3 derives these in SQL and mirrors them here, so the
 * list read and the web layer cannot disagree about a row. The badge follows
 * the `screens.md` §B priority table. Three readings of that table are made
 * explicit because its "Shown when" column leaves them implicit:
 *
 *   * badges 1-3 ("Thread sits in Other") are about classifying a matched
 *     reply, so an unmatched thread never carries them and every open row in
 *     the Unmatched tab carries Unmatched;
 *   * badges 1-6 and 9 describe open work, and a closed row -- matched or a
 *     dismissed unmatched reply -- carries only its outcome, Stopping at
 *     Instantly... in place of Not interested while the stop is unconfirmed;
 *   * a closed row is listed only with Show closed on, so without it a closed
 *     thread has no badge at all.
 */

import type {
  ReplyClassificationState,
  ReplyLabel,
  ReplyLabelSource,
} from "./labels.ts";

export const triageThreadStates = Object.freeze([
  "unread",
  "open",
  "handled",
] as const);

export type TriageThreadState = (typeof triageThreadStates)[number];

/** `closed` is reserved: closure is carried by `handled` plus an outcome. */
export const triageConversationStatuses = Object.freeze([
  "open",
  "closed",
  "unmatched",
] as const);

export type TriageConversationStatus =
  (typeof triageConversationStatuses)[number];

export const triageCloseOutcomes = Object.freeze([
  "submitted",
  "declined",
  "not_interested",
  "dismissed",
] as const);

export type TriageCloseOutcome = (typeof triageCloseOutcomes)[number];

export const triageInboxTabs = Object.freeze([
  "interested",
  "not_interested",
  "other",
  "unmatched",
] as const);

export type TriageInboxTab = (typeof triageInboxTabs)[number];

/**
 * The tags Triage writes. The SQL check also retains `out_of_office`,
 * `unmatched_linkedin` and `restart_sequence` for old rows; nothing writes them.
 */
export const triageEdgeTags = Object.freeze([
  "alternate_email",
  "referral",
  "third_party",
  "machine_reply",
  "other",
] as const);

export type TriageEdgeTag = (typeof triageEdgeTags)[number];

/**
 * Edge case types only a Triage command records, never a Member's tag.
 * Dismissing an unmatched reply stores its note as `not_a_candidate`, so the
 * thread reads, which select the newest of the five Member-writable tags, never
 * show a dismissal as "Tagged" and a dismissed row carries its closed pill.
 */
export const triageSystemEdgeCaseTypes = Object.freeze([
  "not_a_candidate",
] as const);

export type TriageSystemEdgeCaseType =
  (typeof triageSystemEdgeCaseTypes)[number];

/** Highest priority first. */
export const triageRowBadges = Object.freeze([
  "content_not_available",
  "needs_label",
  "classifying",
  "unmatched",
  "reopened",
  "different_address",
  "stopping_at_provider",
  "closed",
  "tagged",
] as const);

export type TriageRowBadge = (typeof triageRowBadges)[number];

export type TriageThreadFacts = Readonly<{
  status: TriageConversationStatus;
  triageState: TriageThreadState;
  closeOutcome: TriageCloseOutcome | null;
  handledAt: string | null;
  reopenedAt: string | null;
  currentLabel: ReplyLabel | null;
  currentLabelSource: ReplyLabelSource | null;
  classificationState: ReplyClassificationState;
  classificationJobLive: boolean;
  latestInboundContentAvailable: boolean;
  latestReplyFromDifferentAddress: boolean;
  /** Closed as Not interested and the provider stop is not yet confirmed. */
  providerStopPending: boolean;
  /** A Member's tag; a system edge case such as a dismissal is never one. */
  edgeTag: TriageEdgeTag | null;
}>;

export type TriageRowBadgeOptions = Readonly<{ showClosed: boolean }>;

const classifyAgainStates: ReadonlySet<ReplyClassificationState> = new Set([
  "failed",
  "not_enabled",
  "not_requested",
]);

export function deriveTriageInboxTab(facts: TriageThreadFacts): TriageInboxTab {
  if (facts.status === "unmatched") return "unmatched";
  return facts.currentLabel ?? "other";
}

export function isTriageThreadClosed(facts: TriageThreadFacts): boolean {
  return facts.triageState === "handled";
}

/**
 * The architecture's rule: a later inbound message stamped `reopened_at` after
 * the thread was handled, or the thread is unread again with a closing outcome
 * still on it. A handled thread is closed, not reopened, whatever its stamps.
 */
export function isTriageThreadReopened(facts: TriageThreadFacts): boolean {
  if (isTriageThreadClosed(facts)) return false;
  if (facts.triageState === "unread" && facts.closeOutcome !== null) {
    return true;
  }
  if (facts.reopenedAt === null || facts.handledAt === null) return false;
  return Date.parse(facts.reopenedAt) > Date.parse(facts.handledAt);
}

function awaitsMachineLabel(facts: TriageThreadFacts): boolean {
  return (
    facts.status !== "unmatched" &&
    facts.latestInboundContentAvailable &&
    facts.currentLabelSource !== "member"
  );
}

/**
 * Classify again is offered only while the row reads Needs a label: a Member's
 * label is final, a live job is already answering, there is nothing to
 * classify without the message content, and a closed thread is decided.
 */
export function canClassifyAgain(facts: TriageThreadFacts): boolean {
  return (
    !isTriageThreadClosed(facts) &&
    awaitsMachineLabel(facts) &&
    !facts.classificationJobLive &&
    classifyAgainStates.has(facts.classificationState)
  );
}

export function deriveTriageRowBadge(
  facts: TriageThreadFacts,
  options: TriageRowBadgeOptions,
): TriageRowBadge | null {
  if (isTriageThreadClosed(facts)) {
    if (!options.showClosed) return null;
    return facts.closeOutcome === "not_interested" && facts.providerStopPending
      ? "stopping_at_provider"
      : "closed";
  }

  const matched = facts.status !== "unmatched";
  if (matched && !facts.latestInboundContentAvailable) {
    return "content_not_available";
  }
  if (canClassifyAgain(facts)) return "needs_label";
  // Content that has arrived for an `awaiting_content` reply is picked up by
  // the reconcile hook without a Member asking, so the row is already on its
  // way to a label rather than waiting for one.
  if (
    awaitsMachineLabel(facts) &&
    (facts.classificationJobLive ||
      facts.classificationState === "requested" ||
      facts.classificationState === "awaiting_content")
  ) {
    return "classifying";
  }
  if (!matched) return "unmatched";
  // Opening the thread moves it off `unread`, which is what retires the badge.
  if (facts.triageState === "unread" && isTriageThreadReopened(facts)) {
    return "reopened";
  }
  if (facts.latestReplyFromDifferentAddress) return "different_address";
  if (facts.edgeTag !== null) return "tagged";
  return null;
}
