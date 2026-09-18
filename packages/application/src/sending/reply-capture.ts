import {
  decideConversationThreadBinding,
  evaluateReplyAttribution,
  type ReplyAttributionRefusal,
  type ReplyEnrollmentFacts,
  type ReplyIdentityEvidence,
} from "@provena/domain";
import type { OperatorAlertPort } from "../operator-alerts.ts";

/**
 * Reducing one inbound provider fact into a reply.
 *
 * The shared observation router owns matching and recording the fact; this owns
 * deciding whether the fact may be believed and, when it may, turning it into a
 * conversation, an inbound message, a reply and one pending Triage handoff.
 *
 * Triage does not exist. That is not a temporary hole this module papers over:
 * every reply it records is stored with a handoff in `pending`, and nothing here
 * has any way to move it out of that state. A reply that reads as pending is
 * telling the truth about the system, and the reason this slice can be built at
 * all is that the evidence and the classification of the evidence are separable.
 */

/** What the router hands a reply handler once it has recorded the fact. */
export type ReplyFactContext = Readonly<{
  correlationId: string;
  /** Optional webhook provenance. Reconcile observations deliberately carry null. */
  deliveryId: string | null;
  evidence: ReplyIdentityEvidence;
  /** Facts Provena holds about the matched enrollment, for the joint identity check. */
  facts: ReplyEnrollmentFacts;
  now: Date;
  observationId: string;
  /**
   * `applied` means this exact content was already reduced. The router settles
   * duplicates by content hash before a handler is reached, so this is the
   * replay of an identical delivery rather than a second reply.
   */
  observationState: "applied" | "pending";
  occurredAt: Date;
  providerConnectionId: string;
  /**
   * The reply's own provider identifiers and content, extracted by the caller.
   * The observed Instantly `reply_received` payload carries no body, so these
   * are routinely absent and absence must not read as an empty reply.
   */
  reply: InboundReplyContent;
}>;

export type InboundReplyContent = Readonly<{
  /**
   * Null whenever the provider did not supply the body. Persistence carries a
   * separate content-availability state, independent of source provenance.
   */
  bodyText: string | null;
  contentUnavailable?: boolean;
  externalMessageId: string | null;
  /** Null is not a dedupe key; an unthreaded reply binds no thread. */
  externalThreadId: string | null;
  subject: string | null;
}>;

export type EnsureConversationResult =
  | Readonly<{ conversationId: string; outcome: "created" | "existing" }>
  | Readonly<{ outcome: "not_found" }>;

export type ConversationThreadBindingOutcome =
  | "already_bound"
  | "bound"
  | "conflict"
  | "invalid_thread_id"
  | "merged"
  | "not_found";

/**
 * What the stop half of `record_reply` did, reported as two numbers that must
 * never become one.
 *
 * `queuedControlCount` is stop intent appended to
 * `app.enrollment_control_transitions`; `heldWithoutControlCount` is work that
 * took the hold and got no transition, because a control must name the provider
 * campaign it acts in and a LinkedIn enrollment has none. Summing them, or
 * reporting only the queued figure, tells an operator a stop is in hand when
 * nothing will ever act on it. Any reader surfaces the held count separately.
 *
 * A zero queued count is not a failure. An enrollment already carrying an open
 * control keeps it — `enrollment_control_transitions_open_key` is unique across
 * the open states, and a second stop for the same intent is the same intent.
 */
export type ReplyStopCounts = Readonly<{
  heldWithoutControlCount: number;
  queuedControlCount: number;
}>;

export type RecordReplyResult =
  | Readonly<{
      handoffState: string;
      messageId: string;
      outboxEventId: string;
      outcome: "recorded";
      stop: ReplyStopCounts;
    }>
  // No stop counts, deliberately. The command returns zeroes on a replay
  // because it did nothing, and a zero here would be indistinguishable from a
  // first delivery that queued nothing. Absent is the truthful shape: this
  // outcome carries no statement about stop intent at all.
  | Readonly<{
      handoffState: string | null;
      messageId: string;
      outcome: "duplicate";
    }>
  | Readonly<{ outcome: "not_found" }>
  | Readonly<{ outcome: "observation_mismatch" }>
  /** The provider email is already recorded for a different owner. */
  | Readonly<{ outcome: "owner_conflict" }>;

export type ObservationApplicationOutcome =
  "already_applied" | "applied" | "not_applicable" | "not_found";

export interface ReplyCaptureStorePort {
  /**
   * `private.bind_sending_conversation_thread`. Refuses rather than merges when
   * the thread already belongs to another Company or candidacy.
   */
  readonly bindConversationThread: (
    command: Readonly<{
      conversationId: string;
      externalThreadId: string;
      providerConnectionId: string;
    }>,
  ) => Promise<ConversationThreadBindingOutcome>;
  /** `private.ensure_enrollment_conversation`. Idempotent per enrollment. */
  readonly ensureConversation: (
    command: Readonly<{ correlationId: string; sequenceEnrollmentId: string }>,
  ) => Promise<EnsureConversationResult>;
  /** `private.mark_sending_observation_applied`. */
  readonly markObservationApplied: (
    observationId: string,
    appliedAt: Date,
  ) => Promise<ObservationApplicationOutcome>;
  /**
   * `private.record_reply`. Message, reply, pending handoff and the IDs-only
   * outbox intent commit together, along with the reply-driven stop the same
   * command owns. Nothing here composes those from separate calls, because a
   * reply recorded without its handoff is a reply nobody will ever triage, and a
   * reply recorded without its stop leaves a sequence running against someone
   * who has already answered it.
   *
   * The stop is the command's, not this module's, and this is the contract this
   * consumer depends on. It is stated here rather than agreed in conversation so
   * that the caller's expectation and the writer's behaviour are reviewable
   * against each other, and it follows `architecture.md:844-845`, which
   * specifies both rows of the reply reduction.
   *
   * For a reply on an **active or pending** enrollment:
   * - The enrollment reaches the terminal `app.sequence_status` `'replied'` with
   *   `completed_at` set. `stop_reason` stays null, and not for want of a value:
   *   M10's closed list is `manual | role_archived | suppressed | reassigned`
   *   and omits a reply deliberately, because a reply holds a lead pending a
   *   Member decision rather than ending it. A reply is a terminal status, not a
   *   stop reason.
   * - The campaign membership completes.
   * - Executions of this enrollment that have **not** reached a terminal status
   *   are cancelled. Naming the terminal side is deliberate: enumerating the
   *   live statuses instead would silently miss any future one, and the failure
   *   mode of that mistake is a step sending to someone who already replied.
   * - One immutable `app.enrollment_control_transitions` row, kind `'stop'`,
   *   cause `'reply'`, scoped to the enrollment's provider campaign. Settlement
   *   is `record_enrollment_stopped`'s and does not move enrollment status.
   * - Other non-terminal enrollments of this Person **at this Company** gain a
   *   clearable `'replied_on_other_role'` hold and their own stop transitions.
   *   Company scope is read from the membership's campaign and role, never from
   *   `sequence_enrollments.company_id`, which is null for a LinkedIn enrollment
   *   and would therefore spare exactly the rows this exists to hold.
   * - A LinkedIn enrollment takes the hold and produces no transition, having no
   *   provider campaign to scope one to, and is not counted as a queued stop. A
   *   count that inflates would report a cessation nobody performed.
   *
   * For a reply on a **historical** source (completed, stopped or reassigned):
   * the reply is still persisted and handed off, the historical disposition is
   * preserved rather than rewritten. Every eligible current successor and
   * other enrollment at that Company receives the durable hold and local stop;
   * another Company remains untouched.
   *
   * Enrollments already in a terminal status are left alone in every case. That
   * is the difference between recording history and rewriting it, and it is why
   * a bounce that arrives after a reply keeps its own disposition.
   *
   * The command does not trust the earlier match. Connection, provider
   * campaign, historical lead-address ownership, mailbox and optional custom
   * enrollment identity cross this port so PostgreSQL can lock their rows and
   * revalidate the complete association immediately before mutation. That is
   * also the fence for a reconcile-sourced reply, whose `deliveryId` is null.
   */
  readonly recordReply: (
    command: Readonly<{
      addressDiffers: boolean;
      bodyText: string;
      contentUnavailable: boolean;
      correlationId: string;
      /** Optional webhook row; null is the source-neutral reconcile contract. */
      deliveryId: string | null;
      externalMessageId: string | null;
      externalThreadId: string | null;
      leadEmail: string;
      mailboxAddress: string;
      observationId: string;
      occurredAt: Date;
      providerCampaignInternalId: string;
      providerConnectionId: string;
      provenaEnrollmentId: string | null;
      replySenderAddress: string | null;
      sequenceEnrollmentId: string;
      subject: string | null;
    }>,
  ) => Promise<RecordReplyResult>;
}

export type CaptureReplyResult =
  | Readonly<{
      /** Whether the provider's thread identity was accepted for this conversation. */
      threadBinding: ConversationThreadBindingOutcome | "skipped";
      messageId: string;
      outcome: "recorded" | "duplicate";
    }>
  | Readonly<{
      outcome: "pending_consumer";
      reasonCode:
        | ReplyAttributionRefusal
        | "reply_identity_conflict"
        | "reply_observation_mismatch"
        | "reply_owner_conflict"
        | "reply_unattributed";
    }>
  | Readonly<{
      errorCode: "reply_enrollment_missing";
      outcome: "rejected";
      permanent: boolean;
    }>;

/**
 * Reduce one matched inbound fact into a reply.
 *
 * Order matters and is deliberate. `record_reply` first verifies the immutable
 * observation and atomically ensures the conversation while writing the reply.
 * Only after that succeeds do we load the conversation identifier and bind the
 * thread. A conversation with a message and no bound thread is merely incomplete;
 * an empty conversation created before evidence verification is an unearned claim.
 *
 * A binding conflict does not withdraw the reply. The reply's attribution came
 * from connection, campaign, mailbox, address and custom identifier agreeing;
 * the provider's threading disagreeing with that is a reason not to merge two
 * conversations, not a reason to lose a real reply and leave the sequence
 * running. Refusing the merge is the whole protection — discarding the reply
 * would be a second, worse failure wearing the first one's justification.
 */
export async function captureReply(
  ports: Readonly<{ alerts: OperatorAlertPort; store: ReplyCaptureStorePort }>,
  context: ReplyFactContext,
): Promise<CaptureReplyResult> {
  const attribution = evaluateReplyAttribution(context.evidence, context.facts);
  if (attribution.decision === "refuse") {
    // Durable and unreduced. The fact stays pending because the association we
    // were offered is not one we are willing to write into a Company.
    if (context.deliveryId !== null) {
      await ports.alerts.raise({
        dedupeKey: `${attribution.reasonCode}:${context.observationId}`,
        reasonCode: attribution.reasonCode,
        subjectId: context.deliveryId,
        subjectType: "webhook_inbox",
        type: "manual_triage",
      });
    }
    return Object.freeze({
      outcome: "pending_consumer",
      reasonCode: attribution.reasonCode,
    });
  }

  // The domain decision proves these are present. Keep the runtime assertion at
  // this boundary as well so a future evaluator change cannot weaken the SQL
  // command's evidence contract through a type assertion.
  if (
    context.evidence.leadEmail === null ||
    context.evidence.mailboxAddress === null ||
    context.evidence.providerCampaignId === null
  ) {
    throw new Error("reply_attribution_invariant");
  }

  const recorded = await ports.store.recordReply({
    addressDiffers: attribution.addressDiffers,
    // Not null-coalesced to a sentence, a placeholder or a marker string. The
    // explicit availability flag is what a reader resolves into "unavailable".
    bodyText: context.reply.bodyText ?? "",
    contentUnavailable:
      context.reply.contentUnavailable ?? context.reply.bodyText === null,
    correlationId: context.correlationId,
    deliveryId: context.deliveryId,
    externalMessageId: context.reply.externalMessageId,
    externalThreadId: context.reply.externalThreadId,
    leadEmail: context.evidence.leadEmail,
    mailboxAddress: context.evidence.mailboxAddress,
    observationId: context.observationId,
    occurredAt: context.occurredAt,
    providerCampaignInternalId: context.facts.providerCampaignInternalId,
    providerConnectionId: context.providerConnectionId,
    provenaEnrollmentId: context.evidence.provenaEnrollmentId,
    replySenderAddress: context.evidence.fromAddress,
    sequenceEnrollmentId: context.facts.sequenceEnrollmentId,
    subject: context.reply.subject,
  });

  if (recorded.outcome === "not_found") {
    return Object.freeze({
      errorCode: "reply_enrollment_missing",
      outcome: "rejected",
      permanent: true,
    });
  }

  if (
    recorded.outcome === "observation_mismatch" ||
    recorded.outcome === "owner_conflict"
  ) {
    const reasonCode =
      recorded.outcome === "owner_conflict"
        ? ("reply_owner_conflict" as const)
        : ("reply_observation_mismatch" as const);
    // Raised for a poll as well. A poll has no delivery row to name, so the task
    // names the connection; without it a refused poll observation surfaced
    // nowhere at all.
    await ports.alerts.raise({
      dedupeKey: `${reasonCode}:${context.observationId}`,
      reasonCode,
      subjectId: context.deliveryId ?? context.providerConnectionId,
      subjectType:
        context.deliveryId === null ? "provider_connection" : "webhook_inbox",
      type: "manual_triage",
    });
    return Object.freeze({ outcome: "pending_consumer", reasonCode });
  }

  const conversation = await ports.store.ensureConversation({
    correlationId: context.correlationId,
    sequenceEnrollmentId: context.facts.sequenceEnrollmentId,
  });
  if (conversation.outcome === "not_found") {
    // `record_reply` just ensured this mapping in the same transaction. Treat a
    // missing readback as transient repository inconsistency so a replay can
    // converge through the duplicate path instead of declaring the reply absent.
    throw new Error("reply_conversation_invariant");
  }

  if (recorded.outcome === "duplicate") {
    // Either this observation's own reply replayed, or a second observation of
    // a provider email already recorded for this enrollment under a different
    // evidence key (the webhook and the history poll key the same email
    // differently). `record_reply` applies the second kind itself, attaching
    // its body if the stored message had none; this marker is then already
    // applied and only guards a replay whose first attempt stopped short of it.
    await ports.store.markObservationApplied(
      context.observationId,
      context.now,
    );
  }

  // `recorded.stop` is deliberately not propagated. Nothing reads it yet, and
  // the only wrong way to carry it forward is as one number: the queued and
  // held counts answer different questions, and a LinkedIn enrollment is held
  // while queueing nothing. Reporting no figure is honest; reporting a total
  // would tell an operator a stop is in hand that nothing will act on.
  const binding = decideConversationThreadBinding(
    context.reply.externalThreadId,
  );

  const threadBinding =
    binding.decision === "skip"
      ? ("skipped" as const)
      : await ports.store.bindConversationThread({
          conversationId: conversation.conversationId,
          externalThreadId: binding.externalThreadId,
          providerConnectionId: context.providerConnectionId,
        });

  if (threadBinding === "conflict") {
    if (context.deliveryId !== null)
      await ports.alerts.raise({
        dedupeKey: `reply_thread_identity_conflict:${context.observationId}`,
        reasonCode: "reply_thread_identity_conflict",
        subjectId: context.deliveryId,
        subjectType: "webhook_inbox",
        type: "manual_triage",
      });
  }

  return Object.freeze({
    messageId: recorded.messageId,
    outcome: recorded.outcome,
    threadBinding,
  });
}

/**
 * An inbound fact the router could not attribute, or attributed to contradictory
 * owners.
 *
 * Production preserves this as an ownerless conversation, message and reply,
 * then commits pending Triage work without touching an enrollment. This pure
 * decision remains useful to callers that have not reached that durable reducer.
 */
export function captureUnattributedInbound(
  match: Readonly<{ state: "conflict" | "unmatched" }>,
): CaptureReplyResult {
  // Kept apart because they mean different things to an operator. `unmatched`
  // is an inbound message from someone no campaign of ours is addressing;
  // `conflict` is one where two owners claim the same address in one provider
  // campaign, which is contradictory evidence about work we are doing.
  return Object.freeze({
    outcome: "pending_consumer",
    reasonCode:
      match.state === "conflict"
        ? "reply_identity_conflict"
        : "reply_unattributed",
  });
}
