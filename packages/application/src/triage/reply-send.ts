import { composeSenderClosing } from "@provena/domain";

import type { ProviderErrorKind } from "../outreach-ports.ts";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "../provider-effects.ts";
import {
  sendingReplyAmbiguousCodes,
  sendingReplyRejectionCodes,
  triageReplyProviderEffectName,
  type SendingReplyAmbiguousCode,
  type SendingReplyOutcome,
  type SendingReplyPort,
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
  "intro_not_approved",
  "intro_already_sent",
  /**
   * The reply came from an address nobody stored, so suppression cannot be
   * checked against the address it would go back to.
   */
  "recipient_unverified",
  /** A LinkedIn thread: Provena does not send LinkedIn replies (PRO-619). */
  "channel_unsupported",
] as const);

export type TriageReplySendRequestRefusal =
  (typeof triageReplySendRequestRefusals)[number];

/**
 * Suppression and mailbox state re-checked in the claim, immediately before
 * the provider call; a refusal there settles the send `refused`.
 */
export const triageReplySendClaimRefusals = Object.freeze([
  "mailbox_daily_limit",
  "mailbox_unusable",
  "person_suppressed",
  "provider_disconnected",
  "recipient_unverified",
  /** Unsettled for a day: refused rather than sent late. */
  "send_expired",
  /** A Member closed the thread while the send waited. */
  "thread_closed",
  /** A LinkedIn thread: Provena does not send LinkedIn replies (PRO-619). */
  "channel_unsupported",
] as const);

export type TriageReplySendClaimRefusal =
  (typeof triageReplySendClaimRefusals)[number];

/**
 * Reconciliation found no trace of an ambiguous send in two passes. No
 * provider returns it.
 */
export const triageReplySendLostCode = "provider_lost_no_evidence";

/**
 * Provena stopped waiting on a send whose outcome reconciliation could never
 * decide. Deliberately not `triageReplySendLostCode`: that code means the
 * mailbox's sent history was read to its end and held no such email, while this
 * one claims nothing about the email at all. No provider returns it and no
 * worker settlement writes it; only the dwell sweep does.
 */
export const triageReplySendUnknownOutcomeCode = "provider_outcome_unknown";

/** Every code a `failed` send may carry. */
export const triageReplySendFailureCodes = Object.freeze([
  ...sendingReplyRejectionCodes,
  triageReplySendLostCode,
  triageReplySendUnknownOutcomeCode,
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
  /** True only for the post-approval intro. Omitted by legacy reply callers. */
  intro?: boolean;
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
 * appends the composed closing for ordinary replies. An intro template already
 * includes the sender's first name and is delivered verbatim.
 */
export type TriageReplySendClaim = Readonly<{
  bodyText: string;
  candidacyId: string;
  claimToken: string;
  companyId: string;
  /** The Company the composed closing names. */
  companyName: string;
  isIntro: boolean;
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

/**
 * One ambiguous send reconciliation may now look for: sent at least five
 * minutes ago, oldest first. The closing is recomposed from `sender` and
 * `companyName` to compare the delivered text; `expectedProviderThreadId` is
 * the thread's provider identifier, null while Sending has not bound it.
 */
export type AmbiguousTriageReplySendDue = Readonly<{
  ambiguousAt: string;
  bodyText: string;
  isIntro: boolean;
  companyName: string;
  expectedProviderThreadId: string | null;
  mailboxAddress: string;
  reconcilePassCount: number;
  sendId: string;
  sender: Readonly<{ firstName: string; lastName: string; title: string }>;
  sendingInboxId: string;
  subject: string;
  /** When the send was first claimed: no matching email can predate it. */
  windowStartedAt: string;
}>;

export type ListAmbiguousTriageReplySendsDueQuery = Readonly<{
  /** At most fifty. */
  limit: number;
  now: Date;
}>;

/**
 * A send that never settled: queued for five minutes, or claimed with a lapsed
 * lease. Recovery claims it again; the claim decides whether the provider can
 * have been called. Listing a send unsettled for an hour also raises its
 * operator task.
 */
export type TriageReplySendDue = Readonly<{
  candidacyId: string;
  companyId: string;
  createdAt: string;
  leaseExpiresAt: string | null;
  outboxEventId: string;
  roleId: string;
  sendId: string;
  status: "claimed" | "queued";
}>;

export type ListTriageReplySendsDueQuery = Readonly<{
  /** At most one hundred. */
  limit: number;
  now: Date;
}>;

export type SweepStuckTriageReplySendsCommand = Readonly<{
  /** At most one hundred. */
  limit: number;
  now: Date;
}>;

/** Counts only: the sweep says what it did without naming a send. */
export type SweepStuckTriageReplySendsResult = Readonly<{
  /** Sends given up on as `send_expired`, each provably never sent. */
  expired: number;
  scanned: number;
  /** Sends unsettled for an hour, whose one operator task is now open. */
  tasked: number;
}>;

export type SweepStaleAmbiguousTriageReplySendsCommand = Readonly<{
  /** At most one hundred. */
  limit: number;
  now: Date;
}>;

/** Counts only: the sweep says what it did without naming a send. */
export type SweepStaleAmbiguousTriageReplySendsResult = Readonly<{
  /**
   * Sends that stopped waiting, each carrying
   * `triageReplySendUnknownOutcomeCode`. Nothing was sent and nothing was
   * proven; the candidacy is simply answerable again.
   */
  resolved: number;
  scanned: number;
}>;

export interface TriageReplySendStorePort {
  /**
   * One connection-wide reservation for each physical sent-history page. The
   * database clock judges how long the caller may wait on the shared budget
   * row, so the request carries the budget still left rather than a worker
   * wall-clock deadline the database would compare against its own clock.
   * `expired` means that budget elapsed and ends the pass; `unavailable` is
   * scoped to this send alone and skips only it.
   */
  readonly admitTriageReplyHistoryRead: (
    request: Readonly<{
      sendId: string;
      mailboxAddress: string;
      threadId: string;
      /** 1 to 600000 milliseconds. */
      budgetMs: number;
    }>,
  ) => Promise<
    | Readonly<{ outcome: "admitted" }>
    | Readonly<{ outcome: "deferred"; retryAt: Date }>
    | Readonly<{ outcome: "expired" | "unavailable" }>
  >;
  /** A late response still cools down the connection after its send settles. */
  readonly recordTriageReplyHistoryCooldown: (
    request: Readonly<{ sendId: string; retryAt: Date }>,
  ) => Promise<void>;
  /** The database clock grants and judges the lease; `now` is not sent. */
  readonly claimTriageReplySend: (
    command: Readonly<{ now: Date; sendId: string }>,
  ) => Promise<ClaimTriageReplySendPortResult>;
  readonly listAmbiguousTriageReplySendsDue: (
    query: ListAmbiguousTriageReplySendsDueQuery,
  ) => Promise<readonly AmbiguousTriageReplySendDue[]>;
  readonly listTriageReplySendsDue: (
    query: ListTriageReplySendsDueQuery,
  ) => Promise<readonly TriageReplySendDue[]>;
  /**
   * Expires sends nobody delivered in a day and raises the operator task for
   * sends unsettled for an hour. It contacts no provider, so the worker runs it
   * whatever its reply-send gates say: otherwise a send queued while the web
   * gate alone is on never reaches a terminal state, and the candidacy's live
   * key blocks every later reply for good.
   */
  readonly sweepStuckTriageReplySends: (
    command: SweepStuckTriageReplySendsCommand,
  ) => Promise<SweepStuckTriageReplySendsResult>;
  /**
   * Settles sends left ambiguous longer than the database's dwell, so a search
   * outcome reconciliation cannot decide — a near-miss body, two matches, an
   * unreadable history, an unbound thread — stops holding the candidacy's one
   * live key for ever. It reads no history and calls nothing, so like the stuck
   * sweep it runs whatever the reply-send gates say; an environment whose key
   * was removed is exactly where reconciliation never runs at all.
   */
  readonly sweepStaleAmbiguousTriageReplySends: (
    command: SweepStaleAmbiguousTriageReplySendsCommand,
  ) => Promise<SweepStaleAmbiguousTriageReplySendsResult>;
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

/**
 * The text the candidate receives: what the Member wrote, then the closing
 * `composeSenderClosing` builds for the mailbox person. The send row keeps the
 * Member's text alone, so the closing is appended here, once per send, and
 * reconciliation recomposes the same text to recognise the email.
 */
export function composeTriageReplyDeliveredText(
  input: Readonly<{
    bodyText: string;
    companyName: string;
    isIntro?: boolean;
    sender: Readonly<{ firstName: string; lastName: string; title: string }>;
  }>,
): string {
  if (input.isIntro === true) return input.bodyText;
  return `${input.bodyText}\n\n${composeSenderClosing({
    ...input.sender,
    companyName: input.companyName,
  })}`;
}

/**
 * How long the provider effect is held. It outlasts the send claim's own
 * two-minute lease, so the send row's lease always lapses first and the claim
 * function, not the effect executor, decides what a lapsed attempt means.
 */
export const triageReplyEffectLeaseSeconds = 180;

export type SendTriageReplyPorts = Readonly<{
  idempotency: ProviderIdempotencyPort;
  now: () => Date;
  reply: Pick<SendingReplyPort, "replyToEmail" | "canDispatch">;
  store: Pick<
    TriageReplySendStorePort,
    "claimTriageReplySend" | "recordTriageReplySent" | "settleTriageReplySend"
  >;
}>;

/** Identifiers and codes only: nothing here reaches run history as text. */
export type SendTriageReplyResult =
  | Readonly<{ outcome: "not_found" | "stale" | "not_enabled" }>
  | Readonly<{ outcome: "busy"; retryAt: string }>
  | Readonly<{ code: TriageReplySendClaimRefusal; outcome: "refused" }>
  | Readonly<{ outcome: "sent"; replayed: boolean }>
  | Readonly<{ code: SendingReplyRejectionCode; outcome: "failed" }>
  | Readonly<{ code: SendingReplyAmbiguousCode; outcome: "ambiguous" }>
  /** The email went, but another holder settled the send meanwhile. */
  | Readonly<{ outcome: "sent_after_settlement" }>;

/** Thrown for a state the next delivery must look at again, never resend. */
export class TriageReplySendRetryableError extends Error {
  constructor(code: string) {
    super(code);
    this.name = "TriageReplySendRetryableError";
  }
}

const rejectionKinds: Readonly<
  Record<SendingReplyRejectionCode, ProviderErrorKind>
> = Object.freeze({
  provider_conflict: "conflict",
  provider_rate_limited: "rate_limited",
  provider_request_invalid: "invalid_request",
  provider_unauthorized: "unauthorized",
});

function isRejectionCode(value: string): value is SendingReplyRejectionCode {
  return (sendingReplyRejectionCodes as readonly string[]).includes(value);
}

function isAmbiguousCode(value: string): value is SendingReplyAmbiguousCode {
  return (sendingReplyAmbiguousCodes as readonly string[]).includes(value);
}

/**
 * Architecture §3.7: claim, append the closing, call the provider once as a
 * claimed effect keyed on the send, then settle. A send is never re-sent: a
 * rejection settles it failed, and anything that may hide a delivered email
 * settles it ambiguous for reconciliation, whose own reconcile hook here
 * reports indeterminate so the executor can never read "absent" and call again.
 */
export async function sendTriageReply(
  ports: SendTriageReplyPorts,
  command: Readonly<{ sendId: string }>,
): Promise<SendTriageReplyResult> {
  if (ports.reply.canDispatch?.(command.sendId) === false) {
    return Object.freeze({ outcome: "not_enabled" });
  }
  const claimed = await ports.store.claimTriageReplySend({
    now: ports.now(),
    sendId: command.sendId,
  });
  switch (claimed.outcome) {
    case "not_found":
    case "stale":
      return Object.freeze({ outcome: claimed.outcome });
    case "busy":
      return Object.freeze({ outcome: "busy", retryAt: claimed.retryAt });
    case "refused":
      return Object.freeze({ code: claimed.code, outcome: "refused" });
    case "claimed":
      break;
  }
  const { claim } = claimed;
  if (ports.reply.canDispatch?.(claim.sendId) === false) {
    return Object.freeze({ outcome: "not_enabled" });
  }
  const deliveredBodyText = composeTriageReplyDeliveredText(claim);

  let answer: SendingReplyOutcome | null = null;
  const effect = await executeProviderEffect(
    { idempotency: ports.idempotency },
    {
      fingerprint: Object.freeze({
        effectName: triageReplyProviderEffectName,
        provider: "instantly" as const,
        subjectId: claim.sendId,
      }),
      resourceType: "email",
      perform: async () => {
        answer = await ports.reply.replyToEmail(
          {
            bodyText: deliveredBodyText,
            eaccount: claim.mailboxAddress,
            replyToUuid: claim.replyToExternalEmailId,
            subject: claim.subject,
          },
          { sendId: claim.sendId },
        );
        switch (answer.outcome) {
          case "accepted":
            return Object.freeze({
              externalId: answer.emailId,
              outcome: "accepted" as const,
            });
          case "rejected":
            return Object.freeze({
              errorCode: answer.code,
              kind: rejectionKinds[answer.code],
              outcome: "rejected" as const,
              // Settled failed below; releasing the effect would reopen it.
              retryable: false,
            });
          case "ambiguous":
            return Object.freeze({
              outcome: "ambiguous" as const,
              reasonCode: answer.code,
            });
        }
      },
      // The provider holds no tag to look up. Only the settlement sweep,
      // matching thread, subject, text and window, can decide.
      reconcile: () =>
        Promise.resolve(
          Object.freeze({
            reasonCode: "triage_reply_settled_by_reconciliation",
            state: "indeterminate" as const,
          }),
        ),
    },
    { leaseSeconds: triageReplyEffectLeaseSeconds, now: ports.now() },
  );

  const settle = async (
    settlement:
      | Readonly<{ errorCode: SendingReplyRejectionCode; status: "failed" }>
      | Readonly<{
          errorCode: SendingReplyAmbiguousCode;
          status: "ambiguous";
        }>,
  ): Promise<SendTriageReplyResult> => {
    const settled = await ports.store.settleTriageReplySend({
      ...settlement,
      claimToken: claim.claimToken,
      sendId: claim.sendId,
    });
    if (settled.outcome === "not_found") {
      throw new TriageReplySendRetryableError("triage_reply_send_vanished");
    }
    if (settled.outcome === "stale") return Object.freeze({ outcome: "stale" });
    return settlement.status === "failed"
      ? Object.freeze({ code: settlement.errorCode, outcome: "failed" })
      : Object.freeze({ code: settlement.errorCode, outcome: "ambiguous" });
  };

  // `answer` is assigned inside `perform`, which TypeScript cannot see.
  const provider = answer as SendingReplyOutcome | null;

  switch (effect.outcome) {
    case "accepted":
    case "confirmed": {
      if (effect.replayed || provider?.outcome !== "accepted") {
        // A previous attempt was accepted but its answer, and so the thread,
        // is gone. Reconciliation finds the email; nothing is sent again.
        return settle({
          errorCode: "provider_response_malformed",
          status: "ambiguous",
        });
      }
      const recorded = await ports.store.recordTriageReplySent({
        claimToken: claim.claimToken,
        deliveredBodyText,
        providerEmailId: provider.emailId,
        providerThreadId: provider.threadId,
        sendId: claim.sendId,
        sentAt: ports.now(),
      });
      switch (recorded.outcome) {
        case "recorded":
        case "replayed":
          return Object.freeze({
            outcome: "sent",
            replayed: recorded.outcome === "replayed",
          });
        case "stale":
          return Object.freeze({ outcome: "sent_after_settlement" });
        case "not_found":
          throw new TriageReplySendRetryableError("triage_reply_send_vanished");
      }
      break;
    }
    case "failed": {
      const code =
        provider?.outcome === "rejected" ? provider.code : effect.errorCode;
      if (!effect.retryable && isRejectionCode(code)) {
        return settle({ errorCode: code, status: "failed" });
      }
      // A stored failure this lane did not write cannot prove no email went.
      return settle({ errorCode: "provider_unavailable", status: "ambiguous" });
    }
    case "ambiguous": {
      const code =
        provider?.outcome === "ambiguous"
          ? provider.code
          : isAmbiguousCode(effect.reasonCode)
            ? effect.reasonCode
            : "provider_timeout";
      return settle({ errorCode: code, status: "ambiguous" });
    }
    case "in_flight":
    case "reconciled_absent":
    case "blocked":
      // The send stays claimed; its lease lapses and the next claim, which
      // sees any held effect row, settles it ambiguous rather than calling.
      throw new TriageReplySendRetryableError(
        `triage_reply_effect_${effect.outcome}`,
      );
  }
  throw new TriageReplySendRetryableError("triage_reply_send_unsettled");
}
