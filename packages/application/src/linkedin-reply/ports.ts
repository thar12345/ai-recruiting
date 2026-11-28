import type {
  HeyReachReplyAmbiguousCode,
  HeyReachReplyRejectionCode,
} from "../heyreach-reply-port.ts";

/**
 * Names the claimed provider effect in `app.provider_effects`. Renaming it
 * would orphan every claim already recorded under the old name.
 */
export const linkedInTriageReplyProviderEffectName = "heyreach_linkedin_reply";

export const linkedInTriageReplyBodyMaximumLength = 4000;

/** `app.linkedin_triage_replies.state`. */
export const linkedInTriageReplyStates = Object.freeze([
  "queued",
  "claimed",
  "dispatching",
  "accepted",
  "confirmed",
  "unknown",
  "unresolved",
  "refused",
  "failed",
] as const);
export type LinkedInTriageReplyState =
  (typeof linkedInTriageReplyStates)[number];

/**
 * `private.linkedin_triage_reply_refusal`: why a reply cannot be sent from the
 * original hiring manager's account into the existing conversation now. Checked
 * when the reply is requested and again before the possible-dispatch mark.
 */
export const linkedInTriageReplyRefusalCodes = Object.freeze([
  "thread_binding_unproven",
  "history_unavailable",
  "original_sender_unavailable",
  "sender_incident_open",
  "person_suppressed",
  "inbound_unreviewed",
  "thread_contested",
  "authority_unavailable",
] as const);
export type LinkedInTriageReplyRefusalCode =
  (typeof linkedInTriageReplyRefusalCodes)[number];

/** Refusal codes a claim may settle besides the admission ones. */
export const linkedInTriageReplyClaimRefusalCodes = Object.freeze([
  ...linkedInTriageReplyRefusalCodes,
  /** Queued for a day without dispatch: refused rather than sent late. */
  "send_expired",
  /** New conversation activity reached the thread after the CPL wrote: the
   * reply is refused rather than sent out of order. */
  "thread_changed",
] as const);
export type LinkedInTriageReplyClaimRefusalCode =
  (typeof linkedInTriageReplyClaimRefusalCodes)[number];

/** `unknown_code`: the message may have been sent. */
export type LinkedInTriageReplyUnknownCode =
  | HeyReachReplyAmbiguousCode
  /** The worker held the possible-dispatch mark and its lease lapsed. */
  | "lease_lapsed";

/** `failure_code`: the message demonstrably was not sent. */
export type LinkedInTriageReplyFailureCode = HeyReachReplyRejectionCode;

/**
 * Protected frozen intent returned by the claim. It stays inside the private
 * worker step; step results, events and logs carry only `sendId` and codes.
 */
export type LinkedInTriageReplyClaim = Readonly<{
  sendId: string;
  claimToken: string;
  claimGeneration: number;
  providerConnectionId: string;
  workspaceId: string;
  /** The original physical sender's HeyReach LinkedIn account id. */
  senderAccountId: string;
  conversationId: string;
  bodyText: string;
  correlationId: string;
}>;

export type LinkedInTriageReplyFence = Readonly<{
  sendId: string;
  claimToken: string;
  claimGeneration: number;
}>;

export type LinkedInTriageReplyClaimResult =
  | Readonly<{ outcome: "claimed"; claim: LinkedInTriageReplyClaim }>
  /** A live claim holds the send until `retryAt`. */
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{
      outcome: "refused";
      code: LinkedInTriageReplyClaimRefusalCode;
    }>
  /** Already past claiming, including a lapsed possible dispatch the claim
   * just settled `unknown`. Never returns the frozen intent again. */
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

export type LinkedInTriageReplyDispatchMark =
  | Readonly<{ outcome: "dispatching" }>
  /** Admission failed under the fence: settled `refused`, provably unsent. */
  | Readonly<{
      outcome: "refused";
      code: LinkedInTriageReplyRefusalCode | "thread_changed";
    }>
  /** The sender's message budget for the Toronto day is spent, manual
   * reserve included: settled back to `queued`, provably unsent, and due
   * again at `retryAt`, the next budget day. Never sent over the cap. */
  | Readonly<{ outcome: "deferred_budget"; retryAt: string }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** One provider outcome, recorded under the claim fence. */
export type LinkedInTriageReplyResult =
  | Readonly<{ kind: "accepted" }>
  | Readonly<{ kind: "rejected"; failureCode: LinkedInTriageReplyFailureCode }>
  | Readonly<{ kind: "ambiguous"; unknownCode: HeyReachReplyAmbiguousCode }>;

export type LinkedInTriageReplyRecordOutcome =
  | Readonly<{ outcome: "recorded"; state: LinkedInTriageReplyState }>
  | Readonly<{ outcome: "stale" | "not_found" | "invalid_request" }>;

/** Envelope identifiers of a queued send whose delivery may be re-emitted. */
export type LinkedInTriageReplyDue = Readonly<{
  sendId: string;
  outboxEventId: string;
  companyId: string;
  roleId: string;
  candidacyId: string;
  correlationId: string;
}>;

export type LinkedInTriageReplySweepCounts = Readonly<{
  /** Lapsed claims that never reached the possible-dispatch mark. */
  requeued: number;
  /** Lapsed claims after the possible-dispatch mark, now `unknown`. */
  lapsedUnknown: number;
  /** `unknown` past 24 hours, now `unresolved` with a manual Triage task. */
  unresolved: number;
  /** `accepted` sends with no echo after 30 minutes on a healthy poll. */
  echoOverdue: number;
}>;

/** Worker-only doors (`provena_worker`). Each runs in its own transaction;
 * none spans the provider request. */
export interface LinkedInTriageReplyStorePort {
  claimLinkedInTriageReply(
    command: Readonly<{
      sendId: string;
      claimToken: string;
      leaseSeconds: number;
    }>,
  ): Promise<LinkedInTriageReplyClaimResult>;
  /** Reruns admission, then durably records possible dispatch. The HTTP
   * request may start only after this commits. */
  markLinkedInTriageReplyDispatching(
    fence: LinkedInTriageReplyFence,
    /** 64-char lowercase hex sha256 of the HeyReach key, no prefix; checked
     * against the delivery authority's credential binding. */
    credentialSha256: string,
  ): Promise<LinkedInTriageReplyDispatchMark>;
  recordLinkedInTriageReplyResult(
    fence: LinkedInTriageReplyFence,
    result: LinkedInTriageReplyResult,
  ): Promise<LinkedInTriageReplyRecordOutcome>;
  /** Makes the bound inbox poll due now so the echo is read soon. Locks only
   * the poll. */
  expediteLinkedInReplyPoll(
    command: Readonly<{ sendId: string }>,
  ): Promise<
    Readonly<{ outcome: "expedited" | "not_found" | "invalid_request" }>
  >;
  /** Provider-free housekeeping. */
  sweepLinkedInTriageReplies(
    command: Readonly<{ limit: number }>,
  ): Promise<
    | Readonly<{ outcome: "swept"; counts: LinkedInTriageReplySweepCounts }>
    | Readonly<{ outcome: "invalid_request" }>
  >;
  listLinkedInTriageRepliesDue(
    command: Readonly<{ limit: number }>,
  ): Promise<
    | Readonly<{ outcome: "listed"; sends: readonly LinkedInTriageReplyDue[] }>
    | Readonly<{ outcome: "invalid_request" }>
  >;
}
