import type { HistoricalReplyReviewsState } from "./triage-action-state";
import type {
  LinkedInReplyBlockReason,
  LinkedInReplyPanel,
} from "./linkedin-reply-view-model";
import type { TriageMessageBodies } from "./message-body-view";

import { triageReplySendUnknownOutcomeCode } from "@provena/application";
import type { SubmissionClientState } from "@provena/application";
import type { SubmissionDeliveryState } from "./submission-delivery-state";
import type {
  ReplyClassificationErrorCode,
  TriageChannel,
  TriageBadgeResult,
  TriageCountsResult,
  TriageInboxCursor,
  TriageInboxPageResult,
  TriageInboxRow,
  TriageInboxScope,
  TriageThreadActionRow,
  TriageThreadView,
} from "@provena/application";
import {
  canClassifyAgain,
  deriveTriageInboxTab,
  deriveTriageRowBadge,
  isTriageThreadClosed,
  isTriageThreadReopened,
  replyClassificationStates,
  replyLabelSources,
  replyLabels,
  triageCloseOutcomes,
  triageConversationStatuses,
  triageDeclineChips,
  triageEdgeTags,
  triageInboxTabs,
  triageNotInterestedChips,
  triageThreadStates,
  type ReplyLabel,
  type ReplyLabelSource,
  type TriageCloseOutcome,
  type TriageEdgeTag,
  type TriageInboxTab,
  type TriageThreadFacts,
} from "@provena/domain";

/*
 * Every value here is a typed code. Copy is TRI-06's: it renders these codes
 * from `Product.Triage.*` in `messages/en.json`, so nothing below is a
 * user-visible string except data the reads already carry.
 */

export type TriageRegionData<View> =
  | Readonly<{ status: "ready"; view: View }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>;

/** T18: My roles on every entry, All roles for a Member assigned no Role. */
export function resolveTriageInboxScope(
  requested: TriageInboxScope | null,
  actorHasAssignedRoles: boolean,
): TriageInboxScope {
  if (requested !== null) return requested;
  return actorHasAssignedRoles ? "my_roles" : "all_roles";
}

export type TriagePillTone =
  "destructive" | "info" | "neutral" | "success" | "warning";

/** The §B row badges, plus TS56's pill for a state the screen cannot read. */
export type TriageStatePill =
  | Readonly<{ kind: "content_not_available"; tone: "destructive" }>
  | Readonly<{ kind: "needs_label"; tone: "warning" }>
  | Readonly<{ kind: "classifying"; tone: "info" }>
  | Readonly<{ kind: "unmatched"; tone: "warning" }>
  | Readonly<{ kind: "reopened"; tone: "info" }>
  | Readonly<{ kind: "different_address"; tone: "info" }>
  | Readonly<{ kind: "stopping_at_provider"; tone: "info" }>
  | Readonly<{
      kind: "closed";
      outcome: TriageCloseOutcome;
      tone: TriagePillTone;
    }>
  | Readonly<{ kind: "tagged"; tag: TriageEdgeTag; tone: "neutral" }>
  | Readonly<{ kind: "status_unavailable"; rawCode: string; tone: "neutral" }>;

export type TriageStateRecognition =
  | Readonly<{ kind: "recognised" }>
  | Readonly<{ kind: "unrecognised"; rawCode: string }>;

const rawCodePattern = /^[a-z0-9_]{1,64}$/u;

/** A raw code is shown in monospace, so only an enum-shaped value is echoed. */
function rawValue(value: unknown): string {
  if (value === null) return "null";
  return typeof value === "string" && rawCodePattern.test(value)
    ? value
    : "unrecognised";
}

function unrecognised(field: string, value: unknown): TriageStateRecognition {
  return Object.freeze({
    kind: "unrecognised",
    rawCode: `${field}=${rawValue(value)}`,
  });
}

function isMember(
  values: readonly string[],
  value: unknown,
  nullable: boolean,
): boolean {
  if (value === null) return nullable;
  return typeof value === "string" && values.includes(value);
}

/**
 * TS56. The reads validate each closed set, so this guards what reaches the
 * mapper by another route and the combinations the screen has no drawing for:
 * the reserved `closed` status, a handled thread with no outcome, an unmatched
 * thread carrying a label or a decision's outcome, and a dismissed matched one.
 */
export function recogniseTriageThreadFacts(
  facts: TriageThreadFacts,
): TriageStateRecognition {
  const closedSets: readonly (readonly [
    string,
    unknown,
    readonly string[],
    boolean,
  ])[] = [
    ["status", facts.status, triageConversationStatuses, false],
    ["triage_state", facts.triageState, triageThreadStates, false],
    ["close_outcome", facts.closeOutcome, triageCloseOutcomes, true],
    [
      "classification_state",
      facts.classificationState,
      replyClassificationStates,
      false,
    ],
    ["current_label", facts.currentLabel, replyLabels, true],
    ["current_label_source", facts.currentLabelSource, replyLabelSources, true],
    ["edge_tag", facts.edgeTag, triageEdgeTags, true],
  ];
  for (const [field, value, values, nullable] of closedSets) {
    if (!isMember(values, value, nullable)) return unrecognised(field, value);
  }
  if (facts.status === "closed") return unrecognised("status", facts.status);
  if (facts.triageState === "handled" && facts.closeOutcome === null) {
    return unrecognised("close_outcome", null);
  }
  if (facts.status === "unmatched" && facts.currentLabel !== null) {
    return unrecognised("current_label", facts.currentLabel);
  }
  // Dismissed is the only way an unmatched reply closes, and only an unmatched
  // reply is dismissed.
  if (
    facts.closeOutcome !== null &&
    (facts.status === "unmatched") !== (facts.closeOutcome === "dismissed")
  ) {
    return unrecognised("close_outcome", facts.closeOutcome);
  }
  return Object.freeze({ kind: "recognised" });
}

/** Checks exhaustiveness at compile time and falls back for a runtime stray. */
function unhandled<Fallback>(value: never, fallback: Fallback): Fallback {
  return fallback;
}

function closedPillTone(outcome: TriageCloseOutcome): TriagePillTone | null {
  switch (outcome) {
    case "submitted":
      return "success";
    case "declined":
    case "dismissed":
      return "neutral";
    case "not_interested":
      return "destructive";
    default:
      return unhandled(outcome, null);
  }
}

function statusUnavailable(rawCode: string): TriageStatePill {
  return Object.freeze({
    kind: "status_unavailable",
    rawCode,
    tone: "neutral",
  });
}

/** The one pill a row or thread carries, by the §B priority table. */
export function toTriageStatePill(
  facts: TriageThreadFacts,
  options: Readonly<{ showClosed: boolean }>,
): TriageStatePill | null {
  const recognition = recogniseTriageThreadFacts(facts);
  if (recognition.kind === "unrecognised") {
    return statusUnavailable(recognition.rawCode);
  }
  const badge = deriveTriageRowBadge(facts, options);
  if (badge === null) return null;
  switch (badge) {
    case "content_not_available":
      return Object.freeze({ kind: badge, tone: "destructive" });
    case "needs_label":
      return Object.freeze({ kind: badge, tone: "warning" });
    case "classifying":
      return Object.freeze({ kind: badge, tone: "info" });
    case "unmatched":
      return Object.freeze({ kind: badge, tone: "warning" });
    case "reopened":
      return Object.freeze({ kind: badge, tone: "info" });
    case "different_address":
      return Object.freeze({ kind: badge, tone: "info" });
    case "stopping_at_provider":
      return Object.freeze({ kind: badge, tone: "info" });
    case "closed": {
      const outcome = facts.closeOutcome;
      const tone = outcome === null ? null : closedPillTone(outcome);
      return outcome === null || tone === null
        ? statusUnavailable(`close_outcome=${rawValue(outcome)}`)
        : Object.freeze({ kind: badge, outcome, tone });
    }
    case "tagged":
      return facts.edgeTag === null
        ? statusUnavailable("edge_tag=null")
        : Object.freeze({ kind: badge, tag: facts.edgeTag, tone: "neutral" });
    default:
      return unhandled(badge, statusUnavailable(`badge=${rawValue(badge)}`));
  }
}

export type TriageRowSecondLine =
  /** TS9: an unmatched row reads its subject, not a snippet. */
  | Readonly<{ kind: "subject"; subject: string | null }>
  /** TS7: the latest inbound body has not arrived. */
  | Readonly<{ kind: "content_not_available" }>
  | Readonly<{ kind: "snippet"; outbound: boolean; snippet: string }>
  | Readonly<{ kind: "empty" }>;

export type TriageInboxRowView = Readonly<{
  pendingHistoricalReplyReview?: true;
  candidateName: string | null;
  channel: TriageChannel;
  conversationId: string;
  lastActivityAt: string;
  pill: TriageStatePill | null;
  /** TS9 names the receiving mailbox on an unmatched row. */
  receivingMailboxAddress: string | null;
  secondLine: TriageRowSecondLine;
  senderAddress: string | null;
  unmatched: boolean;
  unread: boolean;
}>;

export type TriageInboxGroupView = Readonly<{
  companyId: string | null;
  companyName: string | null;
  /** Stable across pages for a React key; null ids are an unresolved Role. */
  key: string;
  roleId: string | null;
  roleTitle: string | null;
  rows: readonly TriageInboxRowView[];
}>;

function toRowSecondLine(row: TriageInboxRow): TriageRowSecondLine {
  if (row.facts.status === "unmatched") {
    return Object.freeze({ kind: "subject", subject: row.subject });
  }
  if (
    row.latestMessageDirection === "inbound" &&
    !row.facts.latestInboundContentAvailable
  ) {
    return Object.freeze({ kind: "content_not_available" });
  }
  if (row.snippet === null) return Object.freeze({ kind: "empty" });
  return Object.freeze({
    kind: "snippet",
    outbound: row.latestMessageDirection === "outbound",
    snippet: row.snippet,
  });
}

export function toTriageInboxRowView(
  row: TriageInboxRow,
  options: Readonly<{ showClosed: boolean }>,
): TriageInboxRowView {
  return Object.freeze({
    ...(row.pendingHistoricalReplyReview === true
      ? { pendingHistoricalReplyReview: true as const }
      : {}),
    candidateName: row.candidateName,
    channel: row.channel,
    conversationId: row.conversationId,
    lastActivityAt: row.lastActivityAt,
    pill: toTriageStatePill(row.facts, options),
    receivingMailboxAddress: row.receivingMailboxAddress,
    secondLine: toRowSecondLine(row),
    senderAddress: row.senderAddress,
    unmatched: row.facts.status === "unmatched",
    unread: row.unread,
  });
}

/**
 * The read returns rows already in group order, so a group is a run of rows
 * sharing a Company and Role. Pass every loaded page's rows together; a group
 * split across a page boundary joins again here.
 */
export function groupTriageInboxRows(
  rows: readonly TriageInboxRow[],
  options: Readonly<{ showClosed: boolean }>,
): readonly TriageInboxGroupView[] {
  const groups: {
    companyId: string | null;
    companyName: string | null;
    key: string;
    roleId: string | null;
    roleTitle: string | null;
    rows: TriageInboxRowView[];
  }[] = [];
  for (const row of rows) {
    const key = `${row.companyId ?? "none"}:${row.roleId ?? "none"}`;
    let group = groups.at(-1);
    if (group?.key !== key) {
      group = {
        companyId: row.companyId,
        companyName: row.companyName,
        key,
        roleId: row.roleId,
        roleTitle: row.roleTitle,
        rows: [],
      };
      groups.push(group);
    }
    group.rows.push(toTriageInboxRowView(row, options));
  }
  return Object.freeze(
    groups.map((group) =>
      Object.freeze({ ...group, rows: Object.freeze(group.rows) }),
    ),
  );
}

export type TriageInboxEmptyState =
  | Readonly<{ kind: "none" }>
  /** TS49. */
  | Readonly<{ kind: "tab_empty"; tab: TriageInboxTab }>
  /** TS3. */
  | Readonly<{
      kind: "no_search_results";
      search: string;
      tab: TriageInboxTab;
    }>;

export type TriageInboxView = Readonly<{
  actorHasAssignedRoles: boolean;
  emptyState: TriageInboxEmptyState;
  generatedAt: string;
  groups: readonly TriageInboxGroupView[];
  includeClosed: boolean;
  nextCursor: TriageInboxCursor | null;
  /** Kept so Show more can regroup every loaded page's rows together. */
  rows: readonly TriageInboxRow[];
  scope: TriageInboxScope;
  search: string | null;
  tab: TriageInboxTab;
}>;

export function toTriageInboxView(
  page: Extract<TriageInboxPageResult, { outcome: "loaded" }>,
  query: Readonly<{
    cursor: TriageInboxCursor | null;
    includeClosed: boolean;
    scope: TriageInboxScope;
    search: string | null;
    tab: TriageInboxTab;
  }>,
): TriageInboxView {
  const search = query.search?.trim() ?? "";
  // A later page arriving empty follows rows already drawn, so it is not TS49.
  const emptyState: TriageInboxEmptyState =
    page.rows.length > 0 || query.cursor !== null
      ? Object.freeze({ kind: "none" })
      : search.length > 0
        ? Object.freeze({ kind: "no_search_results", search, tab: query.tab })
        : Object.freeze({ kind: "tab_empty", tab: query.tab });
  return Object.freeze({
    actorHasAssignedRoles: page.actorHasAssignedRoles,
    emptyState,
    generatedAt: page.generatedAt,
    groups: groupTriageInboxRows(page.rows, {
      showClosed: query.includeClosed,
    }),
    includeClosed: query.includeClosed,
    nextCursor: page.nextCursor,
    rows: page.rows,
    scope: query.scope,
    search: query.search,
    tab: query.tab,
  });
}

export type TriageCountsView = Readonly<{
  actorHasAssignedRoles: boolean;
  counts: Readonly<Record<TriageInboxTab, number>>;
  generatedAt: string;
  /** Pending LinkedIn reviews, drawn beside the Unmatched count, never in it. */
  linkedinReviewCount: number;
  scope: TriageInboxScope;
}>;

export function toTriageCountsView(
  result: Extract<TriageCountsResult, { outcome: "loaded" }>,
  scope: TriageInboxScope,
): TriageCountsView {
  return Object.freeze({
    actorHasAssignedRoles: result.actorHasAssignedRoles,
    counts: result.counts,
    generatedAt: result.generatedAt,
    linkedinReviewCount: result.linkedinReviewCount,
    scope,
  });
}

export type TriageTabView = Readonly<{
  /** Null draws the tab name alone: zero, loading (TS51) or unavailable (TS55). */
  count: number | null;
  /** Unmatched only: pending LinkedIn reviews, null at zero or unknown. */
  linkedinReviewCount: number | null;
  tab: TriageInboxTab;
}>;

/** Pass null while the counts are loading. Unavailable is never a zero. */
export function toTriageTabs(
  counts: TriageRegionData<TriageCountsView> | null,
): readonly TriageTabView[] {
  return Object.freeze(
    triageInboxTabs.map((tab) => {
      const count = counts?.status === "ready" ? counts.view.counts[tab] : null;
      const reviews =
        tab === "unmatched" && counts?.status === "ready"
          ? counts.view.linkedinReviewCount
          : 0;
      return Object.freeze({
        count: count === null || count === 0 ? null : count,
        linkedinReviewCount: reviews === 0 ? null : reviews,
        tab,
      });
    }),
  );
}

/**
 * TS50 means nothing anywhere: every tab known to be zero across All roles,
 * with no search, Company or Role filter and Show closed off. Anything
 * narrower is TS49 or TS3, and unknown counts are never empty.
 */
export function isTriageInboxEmpty(
  counts: TriageRegionData<TriageCountsView> | null,
  query: Readonly<{
    companyId: string | null;
    includeClosed: boolean;
    roleId: string | null;
    search: string | null;
  }>,
): boolean {
  return (
    counts?.status === "ready" &&
    counts.view.scope === "all_roles" &&
    query.companyId === null &&
    query.roleId === null &&
    !query.includeClosed &&
    (query.search?.trim() ?? "") === "" &&
    triageInboxTabs.every((tab) => counts.view.counts[tab] === 0) &&
    counts.view.linkedinReviewCount === 0
  );
}

export type TriageBadgeView = Readonly<{ count: number; generatedAt: string }>;

export function toTriageBadgeView(
  result: Extract<TriageBadgeResult, { outcome: "loaded" }>,
): TriageBadgeView {
  // A pending LinkedIn review is waiting work in Triage too, so the sidebar
  // counts it; it is never inside the email count it sits beside.
  return Object.freeze({
    count: result.count + result.linkedinReviewCount,
    generatedAt: result.generatedAt,
  });
}

/** The sidebar badge's number: absent at zero and whenever not ready. */
export function toTriageBadgeCount(
  badge: TriageRegionData<TriageBadgeView> | null,
): number | null {
  return badge?.status === "ready" && badge.view.count > 0
    ? badge.view.count
    : null;
}

/** TS22's seven reasons. */
export type TriageClassificationFailureReason =
  | "not_configured"
  | "out_of_credit"
  | "declined"
  | "timed_out"
  | "output_unusable"
  | "retries_exhausted"
  | "could_not_finish";

export function toTriageClassificationFailureReason(
  code: ReplyClassificationErrorCode | null,
): TriageClassificationFailureReason {
  switch (code) {
    case "configuration_unavailable":
    case "prompt_unavailable":
      return "not_configured";
    case "provider_credits_exhausted":
      return "out_of_credit";
    case "provider_refused":
      return "declined";
    case "provider_timeout":
      return "timed_out";
    case "reply_classification_output_invalid":
      return "output_unusable";
    case "workflow_retries_exhausted":
      return "retries_exhausted";
    case "provider_authentication_failed":
    case "provider_permission_denied":
    case "provider_rate_limited":
    case "provider_unavailable":
    case "provider_unknown_failure":
    case null:
      return "could_not_finish";
    default:
      return unhandled(code, "could_not_finish");
  }
}

type ClosingFacts = Readonly<{
  handledAt: string | null;
  handledByDisplayName: string | null;
}>;

/** §E, in its order. At most two show; `toTriageThreadView` takes the first two. */
export type TriageBanner =
  /** TS19. */
  | Readonly<{
      kind: "ai_label";
      label: ReplyLabel;
      rationale: string | null;
    }>
  /** TS20. */
  | Readonly<{ kind: "classifying" }>
  /** TS21. */
  | Readonly<{ kind: "awaiting_content" }>
  /** TS22. */
  | Readonly<{
      kind: "classification_failed";
      reason: TriageClassificationFailureReason;
      tryAgainOffered: boolean;
    }>
  /** TS23. */
  | Readonly<{ kind: "classification_not_enabled" }>
  /** TS24: reopened after Declined, or after a dismissed unmatched reply. */
  | (ClosingFacts &
      Readonly<{
        candidateName: string | null;
        kind: "reopened";
        outcome: "declined" | "dismissed";
      }>)
  /** TS25. */
  | (ClosingFacts &
      Readonly<{
        candidateName: string | null;
        companyId: string | null;
        companyName: string | null;
        /** Open Company page; absent when the read resolved no Company. */
        companySlug: string | null;
        kind: "reopened_after_not_interested";
        suppressed: boolean;
      }>)
  /** TS26: closed as Submitted, or reopened after it; `note` is View note's. */
  | (ClosingFacts &
      Readonly<{
        kind: "submitted";
        note: string | null;
      }>)
  /** TS27. */
  | Readonly<{ kind: "stopping_at_provider" }>
  /** TS28. */
  | Readonly<{ kind: "stop_unconfirmed" }>
  /** TS57: the send is queued or being sent; nothing is confirmed yet. */
  | Readonly<{ kind: "reply_sending" }>
  /** TS29: the provider's answer was lost; reconciliation settles it. */
  | Readonly<{ kind: "reply_may_have_sent" }>
  /** TS58: refused or failed; the composer reopens holding `sendId`'s text. */
  | Readonly<{
      candidateName: string | null;
      companyName: string | null;
      kind: "reply_not_sent";
      reason: TriageReplyNotSentReason;
      sendId: string;
      /**
       * F6's promise holds only while the thread is open. A closed thread draws
       * no composer, so the banner does not offer text it cannot reopen.
       */
      textKept: boolean;
    }>
  /**
   * The send stopped waiting after the database's ambiguity dwell. Not TS58:
   * "your reply was not sent" is a claim nobody can make here, and the kept
   * text with its one-press resend is exactly the shortcut that would put a
   * second copy in front of a candidate who may already have the first.
   */
  | Readonly<{ candidateName: string | null; kind: "reply_outcome_unknown" }>
  /** TS30. */
  | Readonly<{
      alternateAddress: string | null;
      detail: string | null;
      kind: "tagged";
      tag: TriageEdgeTag;
    }>;

const maximumBanners = 2;

/** TS58's {reason}, from the send's recorded code. */
export type TriageReplyNotSentReason =
  | "could_not_send"
  | "expired"
  | "lost"
  | "mailbox_unusable"
  | "mailbox_daily_limit"
  | "person_suppressed"
  | "provider_disconnected"
  | "provider_refused"
  | "recipient_unverified"
  | "thread_closed"
  | "channel_unsupported";

/**
 * Every code TS58 can name. The dwell's code is excluded rather than mapped: an
 * unknown outcome draws its own banner, so this mapping stays exhaustive over
 * the codes that really do mean the email did not go out.
 */
type ReplySendErrorCode = Exclude<
  NonNullable<
    NonNullable<TriageThreadActionRow["latestReplySend"]>["errorCode"]
  >,
  typeof triageReplySendUnknownOutcomeCode
>;

export function toTriageReplyNotSentReason(
  code: ReplySendErrorCode | null,
): TriageReplyNotSentReason {
  switch (code) {
    case "person_suppressed":
    case "mailbox_unusable":
    case "mailbox_daily_limit":
    case "provider_disconnected":
    case "recipient_unverified":
    case "thread_closed":
    case "channel_unsupported":
      return code;
    case "send_expired":
      return "expired";
    case "provider_lost_no_evidence":
      return "lost";
    case "provider_conflict":
    case "provider_rate_limited":
    case "provider_request_invalid":
    case "provider_unauthorized":
      return "provider_refused";
    case null:
      return "could_not_send";
    default:
      return unhandled(code, "could_not_send");
  }
}

/**
 * The reply send this thread is waiting on or last lost, when the read says
 * reply sending is available. A sibling thread's send is that thread's to show.
 */
function replySendBanner(thread: TriageThreadView): TriageBanner | null {
  if (thread.channel === "linkedin") return null;
  const send = thread.actionRow.latestReplySend;
  if (!thread.availability.replySend || send === null || !send.onThisThread) {
    return null;
  }
  if (send.ambiguous) return Object.freeze({ kind: "reply_may_have_sent" });
  if (send.live) return Object.freeze({ kind: "reply_sending" });
  if (send.errorCode === triageReplySendUnknownOutcomeCode) {
    return Object.freeze({
      candidateName: thread.candidate?.name ?? null,
      kind: "reply_outcome_unknown",
    });
  }
  if (send.status === "refused" || send.status === "failed") {
    return Object.freeze({
      candidateName: thread.candidate?.name ?? null,
      companyName: thread.companyName,
      kind: "reply_not_sent",
      reason: toTriageReplyNotSentReason(send.errorCode),
      sendId: send.sendId,
      textKept: send.isIntro || !isTriageThreadClosed(thread.facts),
    });
  }
  return null;
}

/**
 * TS58's kept text: the composer reopens holding what the Member wrote. Null
 * unless the thread's newest send was refused or failed.
 */
export type TriageKeptReply = Readonly<{ sendId: string; text: string }>;

/** Only the current protected read can fill closing facts while turning Submit off. */
export function isTriageOwnerInactive(thread: TriageThreadView): boolean {
  // A LinkedIn thread's read turns Submit off for the channel, so it carries
  // the owner's state as its own fact.
  if (thread.channel === "linkedin") return !thread.ownerActive;
  return thread.availability.closingDetails && !thread.availability.submission;
}

function toKeptReply(thread: TriageThreadView): TriageKeptReply | null {
  if (thread.channel === "linkedin") return null;
  const send = thread.actionRow.latestReplySend;
  if (
    isTriageOwnerInactive(thread) ||
    !thread.availability.replySend ||
    send === null ||
    !send.onThisThread ||
    send.live ||
    (send.status !== "refused" && send.status !== "failed") ||
    // Every other code means the email demonstrably did not go out, which is
    // what makes one press of Edit and resend safe. This one means nobody
    // knows, so the Member writes again deliberately or not at all.
    send.errorCode === triageReplySendUnknownOutcomeCode ||
    send.bodyText === null
  ) {
    return null;
  }
  return Object.freeze({ sendId: send.sendId, text: send.bodyText });
}

/**
 * Phase-3 facts arrive typed `null` until their migration widens them, so a
 * flag is read through this rather than compared with a literal.
 */
function isOpenTask(value: boolean | null): boolean {
  return value === true;
}

function classificationBanner(
  thread: TriageThreadView,
  conflict: TriageThreadConflict | null,
): TriageBanner | null {
  const badge = deriveTriageRowBadge(thread.facts, { showClosed: false });
  switch (badge) {
    case "content_not_available":
      return Object.freeze({ kind: "awaiting_content" });
    case "classifying":
      return Object.freeze({ kind: "classifying" });
    case "needs_label":
      switch (thread.classification.state) {
        case "failed":
          return Object.freeze({
            kind: "classification_failed",
            reason: toTriageClassificationFailureReason(
              thread.classification.errorCode,
            ),
            tryAgainOffered: isClassifyAgainOffered(thread, conflict),
          });
        case "not_enabled":
          return Object.freeze({ kind: "classification_not_enabled" });
        // Never requested is not a failure: the row still reads Needs a
        // label and the overflow offers Classify again.
        default:
          return null;
      }
    default:
      return null;
  }
}

function decisionBanners(thread: TriageThreadView): TriageBanner[] {
  const { closing, facts } = thread;
  const closingFacts = {
    handledAt: closing.handledAt,
    handledByDisplayName: closing.handledByDisplayName,
  };
  const note = closing.submissionNote;
  const banners: TriageBanner[] = [];
  if (isTriageThreadReopened(facts)) {
    const outcome = closing.reopenedFromOutcome ?? facts.closeOutcome;
    switch (outcome) {
      case "declined":
      case "dismissed":
        banners.push({
          ...closingFacts,
          candidateName: thread.candidate?.name ?? null,
          kind: "reopened",
          outcome,
        });
        break;
      case "not_interested":
        banners.push({
          ...closingFacts,
          candidateName: thread.candidate?.name ?? null,
          companyId: thread.companyId,
          companyName: thread.companyName,
          companySlug: thread.companySlug,
          kind: "reopened_after_not_interested",
          suppressed: thread.candidate?.suppressed ?? false,
        });
        break;
      case "submitted":
        banners.push({ ...closingFacts, kind: "submitted", note });
        break;
      // Reopened with no recorded outcome: say nothing rather than guess.
      case null:
        break;
      default:
        unhandled(outcome, null);
    }
  } else if (
    isTriageThreadClosed(facts) &&
    facts.closeOutcome === "submitted"
  ) {
    banners.push({ ...closingFacts, kind: "submitted", note });
  }
  if (isOpenTask(thread.operatorTasks.stopUnconfirmedOpen)) {
    banners.push({ kind: "stop_unconfirmed" });
  } else if (facts.providerStopPending) {
    banners.push({ kind: "stopping_at_provider" });
  }
  return banners;
}

/** Classify again and TS22's Try again are one offer, off during a conflict. */
function isClassifyAgainOffered(
  thread: TriageThreadView,
  conflict: TriageThreadConflict | null,
): boolean {
  return (
    conflict === null &&
    !isTriageOwnerInactive(thread) &&
    canClassifyAgain(thread.facts)
  );
}

export function toTriageBanners(
  thread: TriageThreadView,
  conflict: TriageThreadConflict | null,
): readonly TriageBanner[] {
  const banners: TriageBanner[] = [];
  // The reply send leads: its state decides whether Reply is on, and it must
  // not be the banner the two-banner limit drops.
  const reply = replySendBanner(thread);
  if (reply !== null) banners.push(reply);
  if (thread.facts.currentLabelSource === "ai" && thread.label.current) {
    banners.push({
      kind: "ai_label",
      label: thread.label.current,
      rationale: thread.classification.rationale,
    });
  }
  const classification = classificationBanner(thread, conflict);
  if (classification !== null) banners.push(classification);
  banners.push(...decisionBanners(thread));
  if (thread.edgeTag !== null) {
    banners.push({
      alternateAddress: thread.edgeTag.alternateAddress,
      detail: thread.edgeTag.detail,
      kind: "tagged",
      tag: thread.edgeTag.type,
    });
  }
  return Object.freeze(
    banners.slice(0, maximumBanners).map((banner) => Object.freeze(banner)),
  );
}

/** Another Member's write, learned from a refused command (TS33). */
export type TriageThreadConflict = Readonly<{
  changedByDisplayName: string | null;
}>;

export type TriageActionDisabledReason =
  /** TS56. */
  | Readonly<{ kind: "unknown_state" }>
  /** TS33. */
  | Readonly<{ changedByDisplayName: string | null; kind: "conflict" }>
  /**
   * A decision this read cannot offer yet: any decision whose facts an older
   * read marks unavailable.
   */
  | Readonly<{ kind: "not_available_yet" }>
  /** Protected decisions refuse an inactive Role or Company. */
  | Readonly<{ kind: "owner_inactive" }>
  /** §F Submit: a submission for this candidacy is already with the client. */
  | Readonly<{ kind: "submission_in_flight" }>
  /** A confirmed intro ends the client approval path for this candidacy. */
  | Readonly<{ kind: "intro_already_sent" }>
  /** §F Not interested: the Person is already suppressed at the Company. */
  | Readonly<{ companyName: string | null; kind: "already_suppressed" }>
  /**
   * §F Reply: `TRIAGE_REPLY_SEND_ENABLED` is off in this web runtime. The
   * mailbox a send would have left from is carried so the reason can name the
   * inbox to answer from by hand; null when the thread resolves none.
   */
  | Readonly<{ kind: "reply_send_disabled"; mailboxAddress: string | null }>
  /** §F Reply: the thread's mailbox is retired or otherwise unusable. */
  | Readonly<{ kind: "mailbox_unusable" }>
  /** §F Reply: the Instantly connection is not connected. */
  | Readonly<{ kind: "provider_disconnected" }>
  /** §F Reply: the Person is suppressed at the Company. */
  | Readonly<{ companyName: string | null; kind: "person_suppressed" }>
  /** §F Reply: TS57 or TS29 on this thread. */
  | Readonly<{ kind: "reply_in_flight" }>
  /** One live send per candidacy: another thread's send is being confirmed. */
  | Readonly<{ kind: "reply_in_flight_elsewhere" }>
  /** The reply came from an address nobody stored, so suppression cannot be checked. */
  | Readonly<{ kind: "recipient_unverified" }>
  /** No inbound reply with a subject to answer under. */
  | Readonly<{ kind: "no_inbound_to_answer" }>
  /** Reply: a LinkedIn thread is answered in LinkedIn, not from Provena. */
  | Readonly<{ kind: "channel_unsupported" }>
  /**
   * Reply on a LinkedIn thread (PRO-619): the gate, this conversation's own
   * sends, or the database's admission refusal, each with its own line.
   */
  | Readonly<{
      candidateName: string | null;
      companyName: string | null;
      kind: "linkedin_reply_blocked";
      reason: LinkedInReplyBlockReason;
      senderName: string | null;
    }>
  /** Submit: not offered from a LinkedIn conversation yet. */
  | Readonly<{ kind: "submit_channel_unsupported" }>;

export type TriageActionButton =
  | Readonly<{ enabled: true }>
  | Readonly<{ enabled: false; reason: TriageActionDisabledReason }>;

export const triageActionButtons = Object.freeze([
  "submit",
  "decline",
  "reply",
  "not_interested",
] as const);

export type TriageActionButtonName = (typeof triageActionButtons)[number];

/** A decision that resolves inside its own dialog (TS34). */
export type TriageDecisionDialogName = Exclude<TriageActionButtonName, "reply">;

type StandardClosingChip =
  | (typeof triageDeclineChips)[number]
  | (typeof triageNotInterestedChips)[number];

const standardClosingChips: readonly string[] = Object.freeze([
  ...triageDeclineChips,
  ...triageNotInterestedChips,
]);

function isStandardClosingChip(code: string): code is StandardClosingChip {
  return standardClosingChips.includes(code);
}

/**
 * TS35's one-line reason. A standard chip is a code the screen labels itself;
 * an anti-pattern is the Role Brain item's text as it stood; otherwise the
 * start of the Member's own words.
 */
export type TriageCloseReason =
  | Readonly<{ code: StandardClosingChip; kind: "chip" }>
  | Readonly<{ kind: "brain_item"; text: string }>
  | Readonly<{ kind: "text"; text: string }>;

export type TriageRecordedClosingChip =
  | Readonly<{ code: StandardClosingChip; kind: "standard" }>
  | Readonly<{ kind: "anti_pattern"; label: string }>;

/** Everything a Decline or Not interested recorded, for View reasons. */
export type TriageRecordedReasons = Readonly<{
  chips: readonly TriageRecordedClosingChip[];
  text: string | null;
}>;

export type TriageThreadFooter =
  | Readonly<{
      buttons: Readonly<Record<TriageActionButtonName, TriageActionButton>>;
      kind: "action_row";
    }>
  /** TS35: the row is replaced by the outcome. */
  | (ClosingFacts &
      Readonly<{
        kind: "closed";
        outcome: TriageCloseOutcome;
        reason: TriageCloseReason | null;
        /** Decision 8: offered on every Decline and Not interested with reasons. */
        recordedReasons: TriageRecordedReasons | null;
      }>)
  /**
   * §K. `linking` governs both the link card and Not a candidate: TS59 while
   * the read says linking is unavailable, off with the reason on a conflict.
   */
  | Readonly<{
      kind: "unmatched";
      linking: TriageActionButton;
    }>;

export type TriageLabelControl =
  /** Unmatched threads have no label (§K). */
  | Readonly<{ kind: "absent" }>
  | Readonly<{
      current: ReplyLabel | null;
      kind: "enabled";
      setAt: string | null;
      setByMemberDisplayName: string | null;
      source: ReplyLabelSource | null;
    }>
  /** TS14. */
  | Readonly<{
      current: ReplyLabel | null;
      kind: "disabled";
      reason:
        | Readonly<{ kind: "awaiting_content" }>
        | Readonly<{ kind: "owner_inactive" }>
        | Readonly<{ kind: "unknown_state" }>
        | Readonly<{ changedByDisplayName: string | null; kind: "conflict" }>;
    }>;

export type TriageThreadViewModel = Readonly<{
  clientState?: SubmissionClientState | null;
  clientDelivery?: SubmissionDeliveryState;
  /** Sanitized sequence presentation prepared only by the server loader. */
  messageBodies?: TriageMessageBodies;
  historicalReviews?: HistoricalReplyReviewsState;
  banners: readonly TriageBanner[];
  /** The header overflow's Classify again (§C). */
  classifyAgainOffered: boolean;
  footer: TriageThreadFooter;
  generatedAt: string;
  /** TS58: what a refused or failed send kept, for the composer to reopen. */
  keptReply: TriageKeptReply | null;
  labelControl: TriageLabelControl;
  recognition: TriageStateRecognition;
  /** The web runtime's reply-send gate, carried so a re-derivation keeps it. */
  replySendEnabled: boolean;
  /** A LinkedIn thread's reply state (PRO-619); null on an email thread. */
  linkedInReply: LinkedInReplyPanel | null;
  /** Header pill; TS56 draws Status unavailable with its raw code. */
  statePill: TriageStatePill | null;
  /** Null for an unrecognised state: the screen does not guess a tab. */
  tab: TriageInboxTab | null;
  thread: TriageThreadView;
}>;

function disabled(reason: TriageActionDisabledReason): TriageActionButton {
  return Object.freeze({ enabled: false, reason: Object.freeze(reason) });
}

function actionRow(
  buttons: Record<TriageActionButtonName, TriageActionButton>,
): TriageThreadFooter {
  return Object.freeze({ buttons: Object.freeze(buttons), kind: "action_row" });
}

function allDisabled(reason: TriageActionDisabledReason): TriageThreadFooter {
  const button = disabled(reason);
  return actionRow({
    decline: button,
    not_interested: button,
    reply: button,
    submit: button,
  });
}

const enabled: TriageActionButton = Object.freeze({ enabled: true });
const notAvailableYet = disabled({ kind: "not_available_yet" });

function toCloseReason(
  closing: TriageThreadView["closing"],
): TriageCloseReason | null {
  const summary = closing.closeReasonSummary?.trim() ?? "";
  if (summary === "") return null;
  switch (closing.closeReasonSource) {
    case "chip":
      return isStandardClosingChip(summary)
        ? Object.freeze({ code: summary, kind: "chip" })
        : null;
    case "brain_item":
      return Object.freeze({ kind: "brain_item", text: summary });
    case "text":
      return Object.freeze({ kind: "text", text: summary });
    case null:
      return null;
    default:
      return unhandled(closing.closeReasonSource, null);
  }
}

function toRecordedReasons(
  thread: TriageThreadView,
  outcome: TriageCloseOutcome,
): TriageRecordedReasons | null {
  if (outcome !== "declined" && outcome !== "not_interested") return null;
  const chips: TriageRecordedClosingChip[] = [];
  for (const chip of thread.closing.chips ?? []) {
    if (chip.kind === "anti_pattern") {
      if (chip.label.trim() !== "") {
        chips.push(Object.freeze({ kind: "anti_pattern", label: chip.label }));
      }
    } else if (isStandardClosingChip(chip.code)) {
      chips.push(Object.freeze({ code: chip.code, kind: "standard" }));
    }
  }
  const text = thread.closing.text?.trim() ?? "";
  if (chips.length === 0 && text === "") return null;
  return Object.freeze({
    chips: Object.freeze(chips),
    text: text === "" ? null : text,
  });
}

/**
 * §F Reply, in the order a Member can act on: the gate, a send being
 * confirmed, then what would refuse a new one. A health halt or a paused
 * campaign blocks nothing (T24): the read's `mailboxUsable` already allows both.
 */
function linkedInReplyButton(
  thread: TriageThreadView,
  panel: LinkedInReplyPanel | null,
): TriageActionButton {
  if (isTriageOwnerInactive(thread)) {
    return disabled({ kind: "owner_inactive" });
  }
  const reason: LinkedInReplyBlockReason | null =
    panel === null || panel.status === "unavailable"
      ? "state_unavailable"
      : panel.block;
  if (reason === null) return enabled;
  return disabled({
    candidateName: thread.candidate?.name ?? null,
    companyName: thread.companyName,
    kind: "linkedin_reply_blocked",
    reason,
    senderName:
      panel?.status === "ready" ? panel.originalSenderDisplayName : null,
  });
}

function sendButton(
  thread: TriageThreadView,
  replySendEnabled: boolean,
  kind: "reply" | "intro",
  linkedInReply: LinkedInReplyPanel | null = null,
): TriageActionButton {
  if (thread.channel === "linkedin") {
    // The approved intro is an email send; nothing LinkedIn offers it.
    return kind === "intro"
      ? disabled({ kind: "channel_unsupported" })
      : linkedInReplyButton(thread, linkedInReply);
  }
  const { actionRow } = thread;
  if (isTriageOwnerInactive(thread)) {
    return disabled({ kind: "owner_inactive" });
  }
  if (kind === "intro") {
    if (!actionRow.introSendEligible) return notAvailableYet;
  } else if (!thread.availability.replySend) {
    return notAvailableYet;
  }
  if (!replySendEnabled) {
    return disabled({
      kind: "reply_send_disabled",
      mailboxAddress: actionRow.replyComposer?.sender?.address ?? null,
    });
  }
  const send = actionRow.latestReplySend;
  if (send !== null && send.onThisThread && (send.live || send.ambiguous)) {
    return disabled({ kind: "reply_in_flight" });
  }
  if (
    actionRow.replySendBlockedBySiblingThread === true ||
    (send !== null && !send.onThisThread && (send.live || send.ambiguous))
  ) {
    return disabled({ kind: "reply_in_flight_elsewhere" });
  }
  // The claim refuses a suppressed Person *or* a suppressed linked from-address,
  // so the button reads the fact the command enforces, not Person suppression.
  if (
    actionRow.recipientSuppressed === true ||
    thread.candidate?.suppressed === true
  ) {
    return disabled({
      companyName: thread.companyName,
      kind: "person_suppressed",
    });
  }
  if (actionRow.mailboxUsable !== true) {
    return disabled({ kind: "mailbox_unusable" });
  }
  if (actionRow.providerConnected !== true) {
    return disabled({ kind: "provider_disconnected" });
  }
  if (actionRow.recipientUnverified === true) {
    return disabled({ kind: "recipient_unverified" });
  }
  if (
    actionRow.replyComposer === null ||
    actionRow.replyComposer.subject === null ||
    actionRow.replyComposer.answerableReplyMessageId === null
  ) {
    return disabled({ kind: "no_inbound_to_answer" });
  }
  return enabled;
}

export function replyButton(
  thread: TriageThreadView,
  replySendEnabled: boolean,
  linkedInReply: LinkedInReplyPanel | null = null,
): TriageActionButton {
  return sendButton(thread, replySendEnabled, "reply", linkedInReply);
}

/** The approved intro has its own server-side eligibility on a handled thread. */
export function introSendButton(
  thread: TriageThreadView,
  replySendEnabled: boolean,
): TriageActionButton {
  return sendButton(thread, replySendEnabled, "intro");
}

function toFooter(
  thread: TriageThreadView,
  recognition: TriageStateRecognition,
  conflict: TriageThreadConflict | null,
  replySendEnabled: boolean,
  linkedInReply: LinkedInReplyPanel | null,
): TriageThreadFooter {
  if (recognition.kind === "unrecognised") {
    return allDisabled({ kind: "unknown_state" });
  }
  const { availability, facts } = thread;
  if (isTriageThreadClosed(facts) && facts.closeOutcome !== null) {
    return Object.freeze({
      handledAt: thread.closing.handledAt,
      handledByDisplayName: thread.closing.handledByDisplayName,
      kind: "closed",
      outcome: facts.closeOutcome,
      reason: toCloseReason(thread.closing),
      recordedReasons: toRecordedReasons(thread, facts.closeOutcome),
    });
  }
  const conflictReason: TriageActionDisabledReason | null =
    conflict === null
      ? null
      : {
          changedByDisplayName: conflict.changedByDisplayName,
          kind: "conflict",
        };
  if (facts.status === "unmatched") {
    return Object.freeze({
      kind: "unmatched",
      linking:
        conflictReason !== null
          ? disabled(conflictReason)
          : availability.unmatchedLinking
            ? enabled
            : notAvailableYet,
    });
  }
  if (conflictReason !== null) return allDisabled(conflictReason);
  // Current reads fill closing details. The guarded read turns only Submit
  // off when the owner is inactive; legacy phase-one reads fill neither.
  if (isTriageOwnerInactive(thread)) {
    return allDisabled({ kind: "owner_inactive" });
  }
  return actionRow({
    decline: availability.closingDetails ? enabled : notAvailableYet,
    not_interested: !availability.closingDetails
      ? notAvailableYet
      : thread.candidate?.suppressed === true
        ? disabled({
            companyName: thread.companyName,
            kind: "already_suppressed",
          })
        : enabled,
    reply: replyButton(thread, replySendEnabled, linkedInReply),
    // A LinkedIn thread carries no submission facts, so nothing is inferred.
    submit:
      thread.channel === "linkedin"
        ? disabled({ kind: "submit_channel_unsupported" })
        : !availability.submission
          ? notAvailableYet
          : thread.introSentAt !== null
            ? disabled({ kind: "intro_already_sent" })
            : thread.actionRow.submissionInFlight === true
              ? disabled({ kind: "submission_in_flight" })
              : enabled,
  });
}

function toLabelControl(
  thread: TriageThreadView,
  recognition: TriageStateRecognition,
  conflict: TriageThreadConflict | null,
): TriageLabelControl {
  const current = thread.label.current;
  if (recognition.kind === "unrecognised") {
    return Object.freeze({
      current,
      kind: "disabled",
      reason: Object.freeze({ kind: "unknown_state" }),
    });
  }
  if (thread.facts.status === "unmatched") {
    return Object.freeze({ kind: "absent" });
  }
  if (conflict !== null) {
    return Object.freeze({
      current,
      kind: "disabled",
      reason: Object.freeze({
        changedByDisplayName: conflict.changedByDisplayName,
        kind: "conflict",
      }),
    });
  }
  if (isTriageOwnerInactive(thread)) {
    return Object.freeze({
      current,
      kind: "disabled",
      reason: Object.freeze({ kind: "owner_inactive" }),
    });
  }
  if (!thread.facts.latestInboundContentAvailable) {
    return Object.freeze({
      current,
      kind: "disabled",
      reason: Object.freeze({ kind: "awaiting_content" }),
    });
  }
  return Object.freeze({
    current,
    kind: "enabled",
    setAt: thread.label.setAt,
    setByMemberDisplayName: thread.label.setByMemberDisplayName,
    source: thread.label.source,
  });
}

/**
 * Maps the thread read's facts. `conflict` and `replySendEnabled` are the
 * inputs the read cannot carry: a conflict is passed after a command is refused
 * as `triage_conflict`, and the reply-send gate is web runtime configuration
 * (closed when omitted).
 */
export function toTriageThreadView(
  thread: TriageThreadView,
  generatedAt: string,
  options: Readonly<{
    conflict?: TriageThreadConflict | null;
    replySendEnabled?: boolean;
    clientDelivery?: SubmissionDeliveryState;
    clientState?: SubmissionClientState | null;
    linkedInReply?: LinkedInReplyPanel | null;
  }> = {},
): TriageThreadViewModel {
  const conflict = options.conflict ?? null;
  const linkedInReply =
    thread.channel === "linkedin" ? (options.linkedInReply ?? null) : null;
  const replySendEnabled = options.replySendEnabled ?? false;
  const recognition = recogniseTriageThreadFacts(thread.facts);
  const recognised = recognition.kind === "recognised";
  return Object.freeze({
    clientState: options.clientState ?? null,
    clientDelivery: options.clientDelivery ?? { status: "disabled" as const },
    banners: recognised ? toTriageBanners(thread, conflict) : Object.freeze([]),
    classifyAgainOffered:
      recognised && isClassifyAgainOffered(thread, conflict),
    footer: toFooter(
      thread,
      recognition,
      conflict,
      replySendEnabled,
      linkedInReply,
    ),
    generatedAt,
    keptReply: recognised ? toKeptReply(thread) : null,
    labelControl: toLabelControl(thread, recognition, conflict),
    linkedInReply,
    recognition,
    replySendEnabled,
    statePill: toTriageStatePill(thread.facts, { showClosed: true }),
    tab: recognised ? deriveTriageInboxTab(thread.facts) : null,
    thread,
  });
}

/**
 * Decision 7: an unmatched sender's display name is quoted only when it looks
 * like a fragment, a single token ending in "." or of at most two characters.
 */
export function isTriageNameFragment(name: string): boolean {
  const trimmed = name.trim();
  return (
    [...trimmed].length <= 2 || (!/\s/u.test(trimmed) && trimmed.endsWith("."))
  );
}

/**
 * The dialogs address a candidate by first name (§G, §H). The read carries the
 * full name only, so the first word stands in; null when there is no name.
 */
export function triageCandidateFirstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/u)[0] ?? "";
  return first === "" ? null : first;
}
