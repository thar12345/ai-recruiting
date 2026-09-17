import {
  sendingReplyRejectionCodes,
  type SendingReplyAmbiguousCode,
  type SendingReplyRejectionCode,
  type TriageActor,
} from "./ports.ts";

export const triageReplySendStatuses = Object.freeze([
  "queued",
  "claimed",
  "sent",
  "ambiguous",
  "refused",
  "failed",
] as const);

export type TriageReplySendStatus = (typeof triageReplySendStatuses)[number];

/**
 * Refused, never queued: a reply that cannot be sent now is told to the CPL
 * at once rather than left waiting behind a mailbox or gate that may not
 * return.
 */
export const triageReplySendRequestRefusals = Object.freeze([
  "mailbox_unusable",
  "provider_disconnected",
  "reply_send_disabled",
  "person_suppressed",
  "send_in_flight",
  "thread_closed",
  "thread_unmatched",
  "no_inbound_to_answer",
] as const);

export type TriageReplySendRequestRefusal =
  (typeof triageReplySendRequestRefusals)[number];

/**
 * Suppression and mailbox state re-checked in the claim, immediately before
 * the provider call; a refusal there settles the send `refused`.
 */
export const triageReplySendClaimRefusals = Object.freeze([
  "mailbox_unusable",
  "person_suppressed",
  "provider_disconnected",
] as const);

export type TriageReplySendClaimRefusal =
  (typeof triageReplySendClaimRefusals)[number];

/**
 * Reconciliation found no trace of an ambiguous send in two passes. No
 * provider returns it.
 */
export const triageReplySendLostCode = "provider_lost_no_evidence";

/** Every code a `failed` send may carry. */
export const triageReplySendFailureCodes = Object.freeze([
  ...sendingReplyRejectionCodes,
  triageReplySendLostCode,
] as const);

export type TriageReplySendFailureCode =
  (typeof triageReplySendFailureCodes)[number];

/**
 * `private.request_triage_reply_send`. The mailbox is not a parameter: the
 * command derives it from the thread's last outbound message.
 */
export type RequestTriageReplySendCommand = Readonly<{
  actor: TriageActor;
  /** What the CPL wrote, already through the domain reply sanitiser. */
  bodyText: string;
  conversationId: string;
  correlationId: string;
  draftId: string | null;
  expectedLockVersion: number;
  idempotencyKey: string;
  /** The worker-side gate, passed because the database cannot read it. */
  replySendEnabled: boolean;
}>;

export type RequestTriageReplySendPortResult =
  | Readonly<{
      outboxEventId: string;
      outcome: "queued" | "replayed";
      sendId: string;
    }>
  | Readonly<{
      outcome:
        | TriageReplySendRequestRefusal
        | "actor_forbidden"
        | "idempotency_conflict"
        | "invalid_body"
        | "lock_conflict"
        | "not_found";
    }>;

/**
 * The frozen inputs of one send. `bodyText` is what the CPL wrote; the worker
 * appends the composed closing for `sender` before the call.
 */
export type TriageReplySendClaim = Readonly<{
  bodyText: string;
  candidacyId: string;
  claimToken: string;
  companyId: string;
  conversationId: string;
  leaseExpiresAt: string;
  mailboxAddress: string;
  replyToExternalEmailId: string;
  roleId: string;
  sendId: string;
  sender: Readonly<{ firstName: string; lastName: string; title: string }>;
  sendingInboxId: string;
  subject: string;
}>;

export type ClaimTriageReplySendPortResult =
  | Readonly<{ outcome: "not_found" | "stale" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ code: TriageReplySendClaimRefusal; outcome: "refused" }>
  | Readonly<{ claim: TriageReplySendClaim; outcome: "claimed" }>;

export type RecordTriageReplySentCommand = Readonly<{
  claimToken: string;
  /** Body plus closing: the text the candidate actually received. */
  deliveredBodyText: string;
  providerEmailId: string;
  providerThreadId: string;
  sendId: string;
  sentAt: Date;
}>;

export type RecordTriageReplySentPortResult = Readonly<{
  outcome: "not_found" | "recorded" | "replayed" | "stale";
}>;

/**
 * The worker settles a provider rejection `failed` and an ambiguity
 * `ambiguous`; `provider_lost_no_evidence` is reconciliation's alone.
 */
export type SettleTriageReplySendCommand = Readonly<{
  claimToken: string;
  sendId: string;
}> &
  (
    | Readonly<{ errorCode: TriageReplySendClaimRefusal; status: "refused" }>
    | Readonly<{ errorCode: SendingReplyRejectionCode; status: "failed" }>
    | Readonly<{ errorCode: SendingReplyAmbiguousCode; status: "ambiguous" }>
  );

export type SettleTriageReplySendPortResult = Readonly<{
  outcome: "not_found" | "replayed" | "settled" | "stale";
}>;

/**
 * Reconciliation settles only a send whose status is still `ambiguous`; the
 * claim token is not a fence here because the worker that held it has
 * finished. A send that is no longer ambiguous answers `not_ambiguous`.
 */
export type RecordAmbiguousTriageReplySentCommand = Readonly<{
  /** The matched outbound page item's text: what the candidate received. */
  deliveredBodyText: string;
  providerEmailId: string;
  providerThreadId: string;
  sendId: string;
  sentAt: Date;
}>;

export type RecordAmbiguousTriageReplySentPortResult = Readonly<{
  outcome: "not_ambiguous" | "not_found" | "recorded";
}>;

/**
 * One reconciliation pass that found no matching outbound email. The first
 * such pass is recorded and answers `pending_second_pass`; the second settles
 * the send `failed` with `provider_lost_no_evidence` (§3.7). The pass is keyed
 * on the reconcile run so a retried step does not count twice.
 */
export type SettleUnmatchedAmbiguousTriageReplySendCommand = Readonly<{
  now: Date;
  reconcileRunId: string;
  sendId: string;
}>;

export type SettleUnmatchedAmbiguousTriageReplySendPortResult =
  | Readonly<{ outcome: "not_ambiguous" | "not_found" | "pending_second_pass" }>
  | Readonly<{
      errorCode: typeof triageReplySendLostCode;
      outcome: "failed";
    }>;

export interface TriageReplySendStorePort {
  readonly claimTriageReplySend: (
    command: Readonly<{ now: Date; sendId: string }>,
  ) => Promise<ClaimTriageReplySendPortResult>;
  readonly recordAmbiguousTriageReplySent: (
    command: RecordAmbiguousTriageReplySentCommand,
  ) => Promise<RecordAmbiguousTriageReplySentPortResult>;
  readonly recordTriageReplySent: (
    command: RecordTriageReplySentCommand,
  ) => Promise<RecordTriageReplySentPortResult>;
  readonly requestTriageReplySend: (
    command: RequestTriageReplySendCommand,
  ) => Promise<RequestTriageReplySendPortResult>;
  readonly settleTriageReplySend: (
    command: SettleTriageReplySendCommand,
  ) => Promise<SettleTriageReplySendPortResult>;
  readonly settleUnmatchedAmbiguousTriageReplySend: (
    command: SettleUnmatchedAmbiguousTriageReplySendCommand,
  ) => Promise<SettleUnmatchedAmbiguousTriageReplySendPortResult>;
}
