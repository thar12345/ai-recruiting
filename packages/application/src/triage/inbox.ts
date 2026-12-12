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
import type {
  TriageReplySendClaimRefusal,
  TriageReplySendFailureCode,
  TriageReplySendStatus,
} from "./reply-send.ts";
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

/** The channel a Triage conversation's replies arrived on. */
export const triageChannels = Object.freeze(["email", "linkedin"] as const);

export type TriageChannel = (typeof triageChannels)[number];

/**
 * Mailbox, sender address and subject are email facts. A LinkedIn thread has
 * none of them, so its variant pins them null rather than leaving a reader to
 * guess what an empty address means.
 */
type TriageChannelFacts =
  | Readonly<{
      channel: "email";
      receivingMailboxAddress: string | null;
      senderAddress: string | null;
      subject: string | null;
    }>
  | Readonly<{
      channel: "linkedin";
      receivingMailboxAddress: null;
      senderAddress: null;
      subject: null;
    }>;

/**
 * One inbox row. It never carries a message body: `snippet` is a preview of at
 * most 120 characters. Company and Role are null only for an unmatched reply
 * whose receiving mailbox resolves to no Role.
 */
export type TriageInboxRow = TriageInboxRowFacts & TriageChannelFacts;

export type TriageEmailInboxRow = Extract<TriageInboxRow, { channel: "email" }>;
export type TriageLinkedInInboxRow = Extract<
  TriageInboxRow,
  { channel: "linkedin" }
>;

type TriageInboxRowFacts = Readonly<{
  /** Exact-message review may remain pending after the latest reply is handled. */
  pendingHistoricalReplyReview?: true;
  candidateName: string | null;
  companyId: string | null;
  companyName: string | null;
  conversationId: string;
  facts: TriageThreadFacts;
  lastActivityAt: string;
  latestMessageDirection: ReplyMessageDirection;
  roleId: string | null;
  roleTitle: string | null;
  snippet: string | null;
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

/** Open work, including handled threads with unresolved exact-message ownership review. */
export type TriageCountsResult =
  | Readonly<{
      actorHasAssignedRoles: boolean;
      counts: Readonly<Record<TriageInboxTab, number>>;
      generatedAt: string;
      /**
       * Pending LinkedIn reviews under the same scope, Company and Role (not
       * search). Counted beside, never inside, `counts.unmatched`.
       */
      linkedinReviewCount: number;
      outcome: "loaded";
    }>
  | TriageReadRefusal;

export type TriageBadgeResult =
  | Readonly<{
      count: number;
      generatedAt: string;
      /** Pending LinkedIn reviews, beside and not inside `count`. */
      linkedinReviewCount: number;
      outcome: "loaded";
    }>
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
 * The candidacy's newest reply send, or the live one when there is one. A
 * refused or failed send carries the Member's text so the composer reopens
 * holding it; nothing else carries a body.
 */
export type TriageThreadReplySendView = Readonly<{
  ambiguous: boolean;
  bodyText: string | null;
  createdAt: string;
  errorCode: TriageReplySendClaimRefusal | TriageReplySendFailureCode | null;
  live: boolean;
  /** False when the send answers a sibling thread of the same candidacy. */
  onThisThread: boolean;
  /** This exact send was requested as the post-approval intro. */
  isIntro: boolean;
  sendId: string;
  sentAt: string | null;
  sentByMemberDisplayName: string | null;
  status: TriageReplySendStatus;
}>;

/**
 * Every fact is null for an unmatched thread, which has no candidacy to
 * submit or answer for. The reply-send gate is runtime configuration and is
 * not read here.
 */
export type TriageThreadActionRow = Readonly<{
  latestReplySend: TriageThreadReplySendView | null;
  /** Exact approved submission with unfinished intro task and no sent intro. */
  introSendEligible: boolean;
  /** The thread's mailbox exists and is not retired, halted or failed. */
  mailboxUsable: boolean | null;
  providerConnected: boolean | null;
  /**
   * The Person, or the address a linked reply came from, is suppressed at the
   * Company. The claim's own predicate, so Reply is off wherever the send
   * would be refused `person_suppressed`.
   */
  recipientSuppressed: boolean | null;
  /** The reply came from an address nobody stored (`recipient_unverified`). */
  recipientUnverified: boolean | null;
  replyComposer: Readonly<{
    /** The newest reply a send would answer; null when none can be. */
    answerableReplyMessageId: string | null;
    /**
     * The mailbox the reply leaves from: the person the closing is composed
     * from, and the address the composer's header names. Not the thread's
     * `receivingMailboxAddress`, which only an unmatched thread resolves.
     */
    sender: Readonly<{
      address: string;
      firstName: string;
      lastName: string;
      title: string;
    }> | null;
    /** Null when the thread has no subject to answer under. */
    subject: string | null;
  }> | null;
  /** A live send on another thread of the candidacy keeps Reply off. */
  replySendBlockedBySiblingThread: boolean | null;
  submissionInFlight: boolean | null;
}>;

/**
 * The thread read's fixed shape. `availability` says which groups a database
 * revision fills, rather than reading an unfilled group as "none".
 */
export type TriageThreadView = TriageThreadViewFacts &
  (
    | Readonly<{
        actionRow: TriageThreadActionRow;
        channel: "email";
        receivingMailboxAddress: string | null;
        subject: string | null;
      }>
    | Readonly<{
        /**
         * No Email reply-send facts: LinkedIn replies use their own composer
         * state. Submit is offered from `availability.submission`.
         */
        actionRow: null;
        channel: "linkedin";
        receivingMailboxAddress: null;
        subject: null;
        /** A submission for this candidacy is still with the client. */
        submissionInFlight: boolean;
      }>
  );

export type TriageEmailThreadView = Extract<
  TriageThreadView,
  { channel: "email" }
>;
export type TriageLinkedInThreadView = Extract<
  TriageThreadView,
  { channel: "linkedin" }
>;

type TriageThreadViewFacts = Readonly<{
  acknowledgement: Readonly<{
    handoffState: TriageReplyHandoffState | null;
    outcome: ReplyHandoffAcknowledgementOutcome | null;
    refused: boolean;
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
  /**
   * The Role and Company are live. A thread whose owner is not can still be
   * opened, replied to by hand, declined or closed as Not interested.
   */
  ownerActive: boolean;
  personId: string | null;
  roleId: string | null;
  /** The current Role scheduling link, from the protected thread read. */
  roleSchedulingUrl: string | null;
  roleTitle: string | null;
  /** Any confirmed intro send for this candidacy, even after later replies. */
  introSentAt: string | null;
  sequence: Readonly<{
    heldRoles: readonly Readonly<{ roleId: string; roleTitle: string }>[];
    stoppedAt: string | null;
  }>;
  status: TriageConversationStatus;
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

/**
 * Why an inbound LinkedIn message was held for review instead of being
 * captured as a candidate's reply. Every candidate enrollment it could belong
 * to had its LinkedIn actions held and a remote Stop requested when it was.
 */
export const linkedInReplyQuarantineReasons = Object.freeze([
  "direction_unproven",
  "thread_contested",
  "poll_conflict",
  "evidence_redacted",
  "control_inventory_incomplete",
  "scope_mismatch",
  /** Reduction failed and was recorded fail-closed with an operator task. */
  "reduction_failed",
] as const);

export type LinkedInReplyQuarantineReason =
  (typeof linkedInReplyQuarantineReasons)[number];

/** The page size `load_linkedin_reply_quarantines` accepts at most. */
export const linkedInReplyQuarantinePageLimit = 50;

/** A candidate enrollment a Member may attach the message to. */
export type LinkedInReplyQuarantineChoice = Readonly<{
  candidacyId: string;
  candidateName: string;
  companyId: string;
  companyName: string;
  enrollmentId: string;
  enrollmentStatus: string;
  roleId: string;
  roleTitle: string;
}>;

/**
 * A pending review, placed under the Role of the conversation it was polled
 * from. It never carries the message body.
 */
export type LinkedInReplyQuarantine = Readonly<{
  /** The bound conversation's candidate, when one is known. */
  candidateName: string | null;
  choices: readonly LinkedInReplyQuarantineChoice[];
  companyId: string;
  companyName: string;
  contentAvailable: boolean;
  observationId: string;
  occurredAt: string;
  reasonCode: LinkedInReplyQuarantineReason;
  reducedAt: string;
  roleId: string;
  roleTitle: string;
  /** The optimistic version a resolution must name. */
  version: number;
}>;

/** The Triage list's own scope and filters; search does not apply. */
export type LoadLinkedInReplyQuarantinesQuery = Readonly<{
  actor: TriageActor;
  companyId: string | null;
  /** Between 1 and 50. */
  limit: number;
  roleId: string | null;
  scope: TriageInboxScope;
}>;

export type LoadLinkedInReplyQuarantinesResult =
  | Readonly<{
      outcome: "loaded";
      /** Newest first. */
      rows: readonly LinkedInReplyQuarantine[];
      /** More pending reviews exist than the page holds. */
      truncated: boolean;
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" }>;

/**
 * The one read that returns a quarantined message's body, drawn only in the
 * resolution panel. Null unless the content is unredacted, non-empty text.
 */
export type LinkedInReplyQuarantineDetail = Readonly<{
  body: string | null;
  /** The exact enrollments a link may name, ordered by enrollment id. */
  choices: readonly LinkedInReplyQuarantineChoice[];
  companyId: string;
  companyName: string;
  contentAvailable: boolean;
  observationId: string;
  occurredAt: string;
  reasonCode: LinkedInReplyQuarantineReason;
  roleId: string;
  roleTitle: string;
  version: number;
}>;

export type LoadLinkedInReplyQuarantineDetailQuery = Readonly<{
  actor: TriageActor;
  observationId: string;
}>;

export type LoadLinkedInReplyQuarantineDetailResult =
  | (Readonly<{ outcome: "loaded" }> & LinkedInReplyQuarantineDetail)
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" | "not_found" }>;

export const resolveLinkedInReplyQuarantineOutcomes = Object.freeze([
  "resolved",
  "quarantine_conflict",
  "already_resolved",
  "enrollment_not_offered",
  "idempotency_conflict",
  /** Link found the LinkedIn control inventory incomplete; nothing changed. */
  "incomplete",
  "invalid_request",
  "not_found",
  "actor_forbidden",
] as const);

export type ResolveLinkedInReplyQuarantineOutcome =
  (typeof resolveLinkedInReplyQuarantineOutcomes)[number];

/** The longest dismissal note the door accepts. */
export const linkedInReplyQuarantineNoteMaxLength = 2000;

/**
 * Link attaches the message to the chosen enrollment's Role conversation as
 * that candidate's reply. Dismiss records the review and resumes nothing: the
 * held actions stay held and the Stop stays terminal.
 */
export type ResolveLinkedInReplyQuarantineCommand = Readonly<{
  actor: TriageActor;
  correlationId: string;
  decision:
    | Readonly<{ enrollmentId: string; kind: "link" }>
    | Readonly<{ kind: "dismiss"; note: string | null }>;
  expectedVersion: number;
  idempotencyKey: string;
  observationId: string;
}>;

export type ResolveLinkedInReplyQuarantineResult =
  | Readonly<{
      /** The Role conversation the linked message now belongs to. */
      conversationId: string;
      decision: "link";
      outcome: "resolved";
      replayed: boolean;
      version: number;
    }>
  | Readonly<{
      conversationId: null;
      decision: "dismiss";
      outcome: "resolved";
      replayed: boolean;
      version: number;
    }>
  | Readonly<{ outcome: "quarantine_conflict"; version: number }>
  | Readonly<{
      outcome: Exclude<
        ResolveLinkedInReplyQuarantineOutcome,
        "quarantine_conflict" | "resolved"
      >;
    }>;

export interface LinkedInReplyQuarantineReadPort {
  readonly loadLinkedInReplyQuarantineDetail: (
    query: LoadLinkedInReplyQuarantineDetailQuery,
  ) => Promise<LoadLinkedInReplyQuarantineDetailResult>;
  readonly loadLinkedInReplyQuarantines: (
    query: LoadLinkedInReplyQuarantinesQuery,
  ) => Promise<LoadLinkedInReplyQuarantinesResult>;
}

export interface LinkedInReplyQuarantineStorePort {
  readonly resolveLinkedInReplyQuarantine: (
    command: ResolveLinkedInReplyQuarantineCommand,
  ) => Promise<ResolveLinkedInReplyQuarantineResult>;
}
