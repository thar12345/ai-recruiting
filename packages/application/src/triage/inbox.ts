import type {
  ReplyClassificationState,
  ReplyLabel,
  ReplyLabelSource,
  ReplyMessageDirection,
  TriageCloseOutcome,
  TriageConversationStatus,
  TriageEdgeTag,
  TriageInboxTab,
  TriageThreadFacts,
  TriageThreadState,
} from "@provena/domain";

import type { ReplyHandoffAcknowledgementOutcome } from "../sending/reply-handoff.ts";
import type { ReplyClassificationErrorCode } from "./classification.ts";
import type { TriageActor } from "./ports.ts";

/**
 * A projection, not an authorization: every active Member may read every
 * thread, and `my_roles` narrows to Roles assigned to the actor.
 */
export const triageInboxScopes = Object.freeze([
  "my_roles",
  "all_roles",
] as const);

export type TriageInboxScope = (typeof triageInboxScopes)[number];

/** The page size `load_triage_inbox` accepts at most. */
export const triageInboxPageLimit = 50;

/**
 * The keyset position after the last row of a page, handed back unchanged.
 * Timestamps are the database's own text so microseconds survive the round
 * trip; a thread whose group moved may repeat or be skipped between pages.
 */
export type TriageInboxCursor = Readonly<{
  companyId: string | null;
  conversationId: string;
  groupLastActivityAt: string;
  lastInboundAt: string;
  roleId: string | null;
  unread: boolean;
}>;

type TriageInboxFilter = Readonly<{
  actor: TriageActor;
  companyId: string | null;
  roleId: string | null;
  scope: TriageInboxScope;
  search: string | null;
}>;

export type LoadTriageInboxQuery = TriageInboxFilter &
  Readonly<{
    cursor: TriageInboxCursor | null;
    includeClosed: boolean;
    /** Between 1 and 50. */
    limit: number;
    tab: TriageInboxTab;
  }>;

export type LoadTriageCountsQuery = TriageInboxFilter;

/**
 * One inbox row. It never carries a message body: `snippet` is a preview of at
 * most 120 characters. Company and Role are null only for an unmatched reply
 * whose receiving mailbox resolves to no Role.
 */
export type TriageInboxRow = Readonly<{
  candidateName: string | null;
  companyId: string | null;
  companyName: string | null;
  conversationId: string;
  facts: TriageThreadFacts;
  lastActivityAt: string;
  latestMessageDirection: ReplyMessageDirection;
  receivingMailboxAddress: string | null;
  roleId: string | null;
  roleTitle: string | null;
  senderAddress: string | null;
  snippet: string | null;
  subject: string | null;
  unread: boolean;
}>;

type TriageReadRefusal = Readonly<{
  outcome: "actor_forbidden" | "invalid_request";
}>;

export type TriageInboxPageResult =
  | Readonly<{
      /** Lets the web default to All roles for an actor with none assigned. */
      actorHasAssignedRoles: boolean;
      generatedAt: string;
      nextCursor: TriageInboxCursor | null;
      outcome: "loaded";
      rows: readonly TriageInboxRow[];
    }>
  | TriageReadRefusal;

/** Open work only: a handled thread is never counted. */
export type TriageCountsResult =
  | Readonly<{
      actorHasAssignedRoles: boolean;
      counts: Readonly<Record<TriageInboxTab, number>>;
      generatedAt: string;
      outcome: "loaded";
    }>
  | TriageReadRefusal;

export type TriageBadgeResult =
  | Readonly<{ count: number; generatedAt: string; outcome: "loaded" }>
  | Readonly<{ outcome: "actor_forbidden" }>;

export const triageThreadMessageSenderKinds = Object.freeze([
  "candidate",
  "unmatched_sender",
  "mailbox",
  "member",
] as const);

export type TriageThreadMessageSenderKind =
  (typeof triageThreadMessageSenderKinds)[number];

export type TriageThreadMessage = Readonly<{
  addressDiffers: boolean;
  /** Null when the provider has not delivered the content. */
  body: string | null;
  contentAvailable: boolean;
  direction: ReplyMessageDirection;
  isReply: boolean;
  messageId: string;
  occurredAt: string;
  recipientAddress: string | null;
  senderAddress: string | null;
  senderDisplayName: string | null;
  senderKind: TriageThreadMessageSenderKind;
  stepCount: number | null;
  stepPosition: number | null;
  subject: string | null;
}>;

export const triageReplyHandoffStates = Object.freeze([
  "pending",
  "accepted",
  "failed",
] as const);

export type TriageReplyHandoffState = (typeof triageReplyHandoffStates)[number];

export const triageClosingChipKinds = Object.freeze([
  "standard",
  "anti_pattern",
] as const);

export type TriageClosingChipKind = (typeof triageClosingChipKinds)[number];

/**
 * A reason recorded when the thread was closed. A standard chip is a domain
 * code the web labels itself; an anti-pattern is a Role Brain item, labelled
 * with its text as it stood.
 */
export type TriageClosingChip = Readonly<
  | { code: string; kind: "anti_pattern"; label: string }
  | { code: string; kind: "standard"; label: null }
>;

/** Which recorded fact the thread's one-line close reason came from. */
export const triageCloseReasonSources = Object.freeze([
  "chip",
  "brain_item",
  "text",
] as const);

export type TriageCloseReasonSource = (typeof triageCloseReasonSources)[number];

export type TriageDeclineAntiPattern = Readonly<{
  itemId: string;
  text: string;
}>;

/**
 * The thread read's fixed shape. Groups whose writers land in later
 * migrations are present and null, and `availability` says which of them are
 * "not yet available" rather than "none", so a later migration flips a flag
 * instead of changing the shape. Reply sending is the one group still
 * unavailable.
 */
export type TriageThreadView = Readonly<{
  acknowledgement: Readonly<{
    handoffState: TriageReplyHandoffState | null;
    outcome: ReplyHandoffAcknowledgementOutcome | null;
    refused: boolean;
  }>;
  actionRow: Readonly<{
    latestReplySendRefusalCode: null;
    latestReplySendState: null;
    mailboxUsable: null;
    providerConnected: null;
    replySendEnabled: null;
    /** Null for an unmatched thread, which has no candidacy to submit. */
    submissionInFlight: boolean | null;
  }>;
  availability: Readonly<{
    closingDetails: boolean;
    replySend: boolean;
    submission: boolean;
    unmatchedLinking: boolean;
  }>;
  candidacyId: string | null;
  candidate: Readonly<{
    currentCompanyName: string | null;
    currentTitle: string | null;
    name: string;
    suppressed: boolean;
  }> | null;
  classification: Readonly<{
    attemptNumber: number | null;
    errorCode: ReplyClassificationErrorCode | null;
    jobLive: boolean;
    predictedLabel: ReplyLabel | null;
    rationale: string | null;
    state: ReplyClassificationState;
  }>;
  closing: Readonly<{
    chips: readonly TriageClosingChip[] | null;
    closeOutcome: TriageCloseOutcome | null;
    /** A chip code, an anti-pattern's text or the first of the free text. */
    closeReasonSummary: string | null;
    closeReasonSource: TriageCloseReasonSource | null;
    handledAt: string | null;
    handledByDisplayName: string | null;
    reopenedAt: string | null;
    reopenedFromOutcome: TriageCloseOutcome | null;
    submissionId: string | null;
    submissionNote: string | null;
    text: string | null;
  }>;
  companyId: string | null;
  companyName: string | null;
  /** For the link to the Company page; null when no Company is resolved. */
  companySlug: string | null;
  conversationId: string;
  /** The current Role Brain's anti-patterns, offered by Decline; null unmatched. */
  declineAntiPatterns: readonly TriageDeclineAntiPattern[] | null;
  edgeTag: Readonly<{
    alternateAddress: string | null;
    detail: string | null;
    taggedAt: string;
    taggedByDisplayName: string | null;
    type: TriageEdgeTag;
  }> | null;
  facts: TriageThreadFacts;
  label: Readonly<{
    current: ReplyLabel | null;
    /** The actor's own newest correction on the latest reply, for its note. */
    latestMemberLabelEventId: string | null;
    setAt: string | null;
    setByMemberDisplayName: string | null;
    source: ReplyLabelSource | null;
  }>;
  latestReplyMessageId: string;
  /** Oldest first. The only Triage read that returns bodies. */
  messages: readonly TriageThreadMessage[];
  operatorTasks: Readonly<{
    acknowledgementRefusedOpen: boolean;
    handoffBudgetExhaustedOpen: boolean;
    intakeFailedOpen: boolean;
    stopUnconfirmedOpen: boolean | null;
    threadIdentityConflictOpen: boolean;
    unattributedInboundOpen: boolean;
  }>;
  personId: string | null;
  receivingMailboxAddress: string | null;
  roleId: string | null;
  roleTitle: string | null;
  sequence: Readonly<{
    heldRoles: readonly Readonly<{ roleId: string; roleTitle: string }>[];
    stoppedAt: string | null;
  }>;
  status: TriageConversationStatus;
  subject: string | null;
  triageLockVersion: number;
  triageState: TriageThreadState;
}>;

export type TriageThreadResult =
  | Readonly<{
      generatedAt: string;
      outcome: "loaded";
      thread: TriageThreadView;
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" | "not_found" }>;

export interface TriageInboxReadPort {
  readonly loadTriageBadge: (actor: TriageActor) => Promise<TriageBadgeResult>;
  readonly loadTriageCounts: (
    query: LoadTriageCountsQuery,
  ) => Promise<TriageCountsResult>;
  readonly loadTriageInbox: (
    query: LoadTriageInboxQuery,
  ) => Promise<TriageInboxPageResult>;
  readonly loadTriageThread: (
    query: Readonly<{ actor: TriageActor; conversationId: string }>,
  ) => Promise<TriageThreadResult>;
}
