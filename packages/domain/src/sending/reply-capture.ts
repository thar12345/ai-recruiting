/**
 * The rules a reply must satisfy before it is written into a Company's
 * conversation, and the rules that govern the pending Triage handoff afterwards.
 *
 * Two separate concerns live here because they fail independently. Attribution
 * decides whether we believe a provider fact names a real enrollment strongly
 * enough to reduce it; the handoff decides how often we may re-announce durable
 * work to a consumer that does not exist yet. A reply can be perfectly
 * attributed and its handoff still be undeliverable, and neither should be able
 * to describe the other as broken.
 *
 * Nothing here classifies a reply. Triage owns the label, and V1 has no
 * classifier: `app.replies.predicted_label` and `current_label` stay null, and
 * `triage_status` stays `unread`, because a reply nobody has read is unread.
 */

/**
 * Identity evidence carried by one inbound provider fact, after the shared
 * router has matched it and before this slice reduces it.
 *
 * Every field is evidence about the same claim — that this inbound message
 * belongs to that enrollment — and the point of gathering them in one structure
 * is that they are checked together. Checking them one at a time is how an
 * address match alone comes to outrank a contradicting campaign or mailbox.
 */
export type ReplyIdentityEvidence = Readonly<{
  /**
   * The address the human actually replied from, when the provider reports one.
   * Null means the provider did not say, which is not the same as it being
   * equal to the lead address.
   */
  fromAddress: string | null;
  /** The lead address in the provider campaign, i.e. the address we sent to. */
  leadEmail: string | null;
  /** The mailbox the provider says received this reply. */
  mailboxAddress: string | null;
  providerCampaignId: string | null;
  /** The provider's own lead identifier, when it supplies one. */
  providerLeadId: string | null;
  /** Our identifier round-tripped through the provider's custom fields. */
  provenaEnrollmentId: string | null;
}>;

/**
 * The enrollment the shared matcher settled on, together with the facts we hold
 * about it ourselves. The matcher proves connection, provider campaign, address
 * and custom identifier agree; it does not compare the mailbox or the historical
 * provider lead, so those arrive here to be checked against the evidence.
 */
export type ReplyEnrollmentFacts = Readonly<{
  channel: "email" | "linkedin";
  /**
   * The mailbox address Provena believes this enrollment sends from. Null when
   * the enrollment has no mailbox, which for an email enrollment is itself a
   * contradiction.
   */
  mailboxAddress: string | null;
  /**
   * The provider lead identifier Provena recorded for this enrollment, if any.
   * An enrollment released before the provider assigned one legitimately has
   * none, so null here is silence rather than disagreement.
   */
  providerLeadId: string | null;
  sequenceEnrollmentId: string;
}>;

export type ReplyAttributionRefusal =
  /**
   * The provider named a mailbox that is not the one this enrollment sends
   * from. Two enrollments can share a lead address across Companies while
   * differing only by mailbox, so this is exactly the evidence that stops an
   * address match becoming a cross-Company merge.
   */
  | "reply_mailbox_mismatch"
  /**
   * The provider's lead identifier disagrees with the one we recorded. The lead
   * was reassigned, or the fact belongs to a different lead that happens to
   * share an address.
   */
  | "reply_provider_lead_mismatch"
  /** The round-tripped Provena identifier names a different enrollment. */
  | "reply_enrollment_id_mismatch"
  /**
   * An email reply attributed to an enrollment with no mailbox. M10's channel
   * check makes every email enrollment carry one, so this means the match
   * crossed onto a LinkedIn enrollment.
   */
  | "reply_channel_mismatch"
  /**
   * The fact carries too little identity to be checked at all: no lead address,
   * or no provider campaign to scope it to.
   */
  | "reply_identity_incomplete";

export type ReplyAttributionDecision =
  | Readonly<{
      /**
       * Whether the human replied from an address other than the one we sent
       * to. True only where a differing address was actually observed.
       */
      addressDiffers: boolean;
      decision: "attribute";
    }>
  | Readonly<{ decision: "refuse"; reasonCode: ReplyAttributionRefusal }>;

/**
 * Compare two addresses for identity. Deliberately weaker than the validating
 * normalizer used for Member access: this decides whether two strings name the
 * same mailbox, and a string we cannot validate is still comparable to itself.
 * Returning null for an absent value keeps "not stated" distinguishable from
 * "stated and empty", which a bare lowercase would collapse.
 */
function comparableAddress(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

/**
 * Decide whether one inbound fact may be reduced into a reply on this
 * enrollment.
 *
 * Refusal is not failure. A refused fact stays durable and unreduced, because
 * the alternative — writing a reply into whichever Company the address happened
 * to match — is the one outcome that cannot be undone by a later correction.
 * Every refusal here is therefore a decision to keep evidence rather than to
 * spend it.
 *
 * Silence is not disagreement. A field the provider did not send proves
 * nothing, so only a stated value that contradicts a stated value refuses.
 */
export function evaluateReplyAttribution(
  evidence: ReplyIdentityEvidence,
  facts: ReplyEnrollmentFacts,
): ReplyAttributionDecision {
  const leadEmail = comparableAddress(evidence.leadEmail);
  if (leadEmail === null || evidence.providerCampaignId === null) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_identity_incomplete",
    });
  }

  if (facts.channel !== "email" || facts.mailboxAddress === null) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_channel_mismatch",
    });
  }

  if (
    evidence.provenaEnrollmentId !== null &&
    evidence.provenaEnrollmentId !== facts.sequenceEnrollmentId
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_enrollment_id_mismatch",
    });
  }

  const statedMailbox = comparableAddress(evidence.mailboxAddress);
  const ownMailbox = comparableAddress(facts.mailboxAddress);
  if (
    statedMailbox !== null &&
    ownMailbox !== null &&
    statedMailbox !== ownMailbox
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_mailbox_mismatch",
    });
  }

  if (
    evidence.providerLeadId !== null &&
    facts.providerLeadId !== null &&
    evidence.providerLeadId !== facts.providerLeadId
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_provider_lead_mismatch",
    });
  }

  // A different reply address is evidence about this person, not a new person.
  // It is recorded on the reply and creates no contact, because the address a
  // human happens to answer from does not establish a way to reach them.
  const fromAddress = comparableAddress(evidence.fromAddress);

  return Object.freeze({
    addressDiffers: fromAddress !== null && fromAddress !== leadEmail,
    decision: "attribute",
  });
}

/**
 * Thread evidence, resolved against the conversation this enrollment owns.
 *
 * The binding rule is M12's, in `private.bind_sending_conversation_thread`; what
 * this decides is whether there is anything worth asking it. A provider that
 * reports no thread must not be allowed to bind one, because a null thread is
 * not a dedupe key: every unthreaded conversation would collapse onto every
 * other one.
 */
export type ConversationThreadBindingDecision =
  | Readonly<{ decision: "bind"; externalThreadId: string }>
  | Readonly<{ decision: "skip"; reasonCode: "reply_thread_absent" }>;

export function decideConversationThreadBinding(
  externalThreadId: string | null,
): ConversationThreadBindingDecision {
  const trimmed = externalThreadId?.trim() ?? "";
  return trimmed === ""
    ? Object.freeze({ decision: "skip", reasonCode: "reply_thread_absent" })
    : Object.freeze({ decision: "bind", externalThreadId: trimmed });
}

const second = 1_000;
const minute = 60 * second;
const hour = 60 * minute;

/**
 * Redispatch backoff for a pending Triage handoff.
 *
 * Longer than the webhook inbox's schedule and deliberately so. An unprocessed
 * webhook is latency against work already durable elsewhere; an unacknowledged
 * handoff is work whose consumer does not exist, and retrying that quickly
 * spends a budget to re-announce it to nobody. The tail is an hour because that
 * is roughly how soon a newly deployed Triage should pick up a backlog.
 */
export const replyHandoffRetryDelaysMs: readonly number[] = Object.freeze([
  30 * second,
  2 * minute,
  10 * minute,
  30 * minute,
  hour,
  hour,
  hour,
]);

/**
 * The bound on redispatch attempts. Exhausting it marks the handoff `failed`,
 * which keeps it in the due index rather than removing it: `failed` is a
 * reportable state a later backfill can still pick up, not a discard. Nothing
 * is lost when this is reached — the reply, its message and the handoff row all
 * remain exactly as they were.
 */
export const replyHandoffMaximumAttempts = 8;

/** The per-run bound on how many handoffs one redispatch pass may claim. */
export const replyHandoffDispatchBatchSize = 50;

export type ReplyHandoffDispatchPlan =
  | Readonly<{ attemptCount: number; decision: "retry"; nextRetryAt: Date }>
  | Readonly<{
      attemptCount: number;
      decision: "exhaust";
      reasonCode: "reply_handoff_attempt_budget_exhausted";
    }>;

/**
 * Plan the next redispatch of one handoff whose publication failed.
 *
 * Publication failure only. A successful publication is not planned here
 * because it changes nothing: the handoff stays pending until Triage
 * acknowledges the exact generation, and treating a successful publish as
 * progress towards acceptance is the specific mistake this slice must not make.
 */
export function planReplyHandoffRedispatch(
  attemptCount: number,
  now: Date,
): ReplyHandoffDispatchPlan {
  // The claim command increments before returning, so attemptCount names the
  // failed attempt being settled rather than the attempt before it.
  const delayMs = replyHandoffRetryDelaysMs[attemptCount - 1];

  if (delayMs === undefined || attemptCount >= replyHandoffMaximumAttempts) {
    return Object.freeze({
      attemptCount,
      decision: "exhaust",
      reasonCode: "reply_handoff_attempt_budget_exhausted",
    });
  }

  return Object.freeze({
    attemptCount,
    decision: "retry",
    nextRetryAt: new Date(now.getTime() + delayMs),
  });
}

export type ReplyHandoffAcknowledgement = Readonly<{
  /** The generation Triage is answering for. */
  acknowledgedGeneration: number;
  /** The generation the handoff currently stands at. */
  currentGeneration: number;
  state: "accepted" | "failed" | "pending";
}>;

export type ReplyHandoffAcknowledgementDecision =
  | Readonly<{ decision: "accept" }>
  | Readonly<{
      decision: "refuse";
      reasonCode:
        "reply_handoff_already_accepted" | "reply_handoff_generation_stale";
    }>;

/**
 * Decide whether an acknowledgement answers the dispatch it claims to.
 *
 * A late acknowledgement of a superseded generation is history: the consumer
 * answered an announcement that a redispatch has already replaced, and treating
 * it as current would accept work against a generation nobody is waiting on.
 * The database enforces this too; deciding it here as well is what lets the
 * caller report the refusal rather than discover it as an outcome string.
 */
export function evaluateReplyHandoffAcknowledgement(
  acknowledgement: ReplyHandoffAcknowledgement,
): ReplyHandoffAcknowledgementDecision {
  if (acknowledgement.state === "accepted") {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "reply_handoff_already_accepted",
    });
  }

  return acknowledgement.acknowledgedGeneration ===
    acknowledgement.currentGeneration
    ? Object.freeze({ decision: "accept" })
    : Object.freeze({
        decision: "refuse",
        reasonCode: "reply_handoff_generation_stale",
      });
}
