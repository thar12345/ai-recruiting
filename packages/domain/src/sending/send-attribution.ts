import { sendingPolicyDayAt } from "./calendar.ts";
import {
  sendingAvailable,
  sendingUnavailable,
  type SendingModelResult,
} from "./day-policy.ts";

/**
 * What a provider's sent and per-lead-completion facts are allowed to conclude.
 *
 * Two separations run through this file and neither is cosmetic.
 *
 * The first is between a fact and the state it justifies. A send that actually
 * left the mailbox happened whatever Provena's enrollment says, so a late
 * `email_sent` arriving after a reply, a stop or a bounce is still recorded and
 * still counts against its day — and still never moves the enrollment back out
 * of the terminal state it reached. That is why no plan produced here carries an
 * enrollment status: there is no shape of this module that can reopen one.
 *
 * The second is between three provider times. Occurrence is when the send
 * happened and is the only input to the sending day; resource creation is the
 * provider's own row chronology and is the only thing a history page may be
 * bounded by; receipt is neither. Counting a day by creation time misfiles every
 * backfilled send, and paging by occurrence silently skips rows whose occurrence
 * was corrected after creation.
 *
 * The rule that does the most work is negative. Attribution to a copy version
 * and a step is UNAVAILABLE by default, and the caller cannot supply a campaign's
 * current serialization pointer to make it available: there is no parameter for
 * one. A version is only ever read off a candidate execution that already holds
 * it. Provider copy reevaluation lag means the words a lead received are not
 * necessarily the words the current pointer names, and an unavailable version is
 * a smaller error than a confident wrong one.
 */

export type SendingEnrollmentStatus =
  | "active"
  | "bounced"
  | "completed_no_response"
  | "failed"
  | "paused"
  | "pending"
  | "replied"
  | "suppressed"
  | "stopped"
  | "stopping";

/**
 * The statuses from which nothing may move an enrollment forward again. Kept
 * here rather than in a caller so that "record without reopening" is one
 * decision rather than one per handler.
 */
const terminalEnrollmentStatuses: ReadonlySet<SendingEnrollmentStatus> =
  new Set([
    "bounced",
    "completed_no_response",
    "failed",
    "replied",
    "suppressed",
    "stopped",
  ]);

export function isTerminalSendingEnrollmentStatus(
  status: SendingEnrollmentStatus,
): boolean {
  return terminalEnrollmentStatuses.has(status);
}

export type SendAttributionUnavailableReason =
  /** More than one unclaimed execution could be this send. */
  | "ambiguous_candidate_execution"
  /** The provider named a mailbox other than the one the enrollment sends from. */
  | "mailbox_identity_conflict"
  /** Every candidate execution is already claimed by another recorded send. */
  | "no_unclaimed_candidate_execution"
  /** The provider supplied no external message id, so the send is provisional. */
  | "provisional_message_id";

export type SendContentUnavailableReason =
  "body_not_supplied" | "provisional_message_id";

/** One provider sent fact, already parsed and already identity-matched. */
export type ObservedSendFact = Readonly<{
  /**
   * Null while the provider has given no durable message identity. A send with
   * no external id is recorded and stays provisional; it is never attributed,
   * because nothing distinguishes it from the next provisional send to the same
   * lead.
   */
  externalMessageId: string | null;
  /** The mailbox address the provider says sent it, when it says. */
  mailboxAddress: string | null;
  /** The provider's own occurrence time. The sending day comes from this alone. */
  occurredAt: Date;
  /**
   * The provider's CURRENT lead step. Deliberately not used to choose an
   * execution on its own: after two sends it names one position for both.
   */
  providerStepOrdinal: number | null;
  /** Provider row-creation chronology. Bounds a history page and nothing else. */
  resourceCreatedAt: Date | null;
  /** Present only when the provider actually supplied the words that were sent. */
  sentBodyText: string | null;
}>;

export type SendEnrollmentSnapshot = Readonly<{
  /**
   * `app.campaign_memberships.first_sent_at`. Set once: a second send never
   * rewrites it and never clears it.
   *
   * There is no separate "contacted" fact. `contacted_at` exists on no table in
   * the chain, and the column comment on `first_sent_at` says M13 counts
   * contacted members from this fact rather than from enrollment state. Modelling
   * the two independently would invent a second source of truth for a figure that
   * is already defined as derived from the first.
   */
  firstSentAt: Date | null;
  /** The address of the mailbox the enrollment was released on, when known. */
  mailboxAddress: string | null;
  status: SendingEnrollmentStatus;
  /** The policy zone the sending day is counted in. */
  timeZone: string;
}>;

/**
 * One execution this send could be. `claimedByObservationId` is what stops two
 * distinct sends collapsing onto one execution: a candidate another observation
 * already took is not a candidate.
 */
export type SendExecutionCandidate = Readonly<{
  campaignVersionId: string;
  claimedByObservationId: string | null;
  /** The provider position this execution corresponds to, when established. */
  position: number | null;
  sequenceStepExecutionId: string;
  status:
    "bounced" | "cancelled" | "delivered" | "failed" | "scheduled" | "sent";
}>;

export type SendAttribution =
  | Readonly<{
      campaignVersionId: string;
      sequenceStepExecutionId: string;
      state: "resolved";
    }>
  | Readonly<{
      reasonCode: SendAttributionUnavailableReason;
      state: "unavailable";
    }>;

export type SendContent =
  | Readonly<{ bodyText: string; state: "available" }>
  | Readonly<{
      reasonCode: SendContentUnavailableReason;
      state: "unavailable";
    }>;

export type SendConfirmationPlan = Readonly<{
  attribution: SendAttribution;
  content: SendContent;
  /**
   * Non-null only on the send that first establishes contact. Contacted is
   * derived from this and is not a second freeze.
   */
  freezeFirstSentAt: Date | null;
  /**
   * Always null. A send is evidence, never a lifecycle transition: an
   * enrollment that replied, stopped or bounced stays where it is, and one that
   * has not is moved by its own commands rather than by an observation.
   */
  readonly enrollmentStatusChange: null;
  /** Null when the provider supplied no durable identity for this message. */
  externalMessageId: string | null;
  /** The day this send is counted against, from occurrence and nothing else. */
  sendingDay: string;
}>;

const isIdentity = (value: string): boolean =>
  value.length > 0 && value === value.trim();

function normalizedAddress(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

/**
 * A candidate is eligible when no other observation has taken it and it has not
 * already resolved to something a send cannot be. `sent` and `delivered` stay
 * eligible: a redelivered fact for an execution this same observation already
 * claimed must land back on it rather than be refused.
 */
function eligibleCandidates(
  candidates: readonly SendExecutionCandidate[],
  observationId: string,
): readonly SendExecutionCandidate[] {
  return candidates.filter(
    (candidate) =>
      candidate.status !== "cancelled" &&
      (candidate.claimedByObservationId === null ||
        candidate.claimedByObservationId === observationId),
  );
}

function resolveAttribution(
  fact: ObservedSendFact,
  candidates: readonly SendExecutionCandidate[],
  observationId: string,
): SendAttribution {
  if (fact.externalMessageId === null) {
    // Actual outbound evidence is the precondition for attribution, not the
    // enrollment's current position. Without a message identity a second
    // provisional send to the same lead is indistinguishable from this one.
    return Object.freeze({
      reasonCode: "provisional_message_id",
      state: "unavailable",
    });
  }

  const eligible = eligibleCandidates(candidates, observationId);
  const alreadyMine = eligible.filter(
    (candidate) => candidate.claimedByObservationId === observationId,
  );
  const chosen = alreadyMine.length > 0 ? alreadyMine : eligible;

  if (chosen.length === 0) {
    return Object.freeze({
      reasonCode: "no_unclaimed_candidate_execution",
      state: "unavailable",
    });
  }
  if (chosen.length > 1) {
    // The provider's current step ordinal is NOT used to break this tie. It
    // names the lead's position now, which after two sends is the same value for
    // both of them, so using it here is exactly the collapse the acceptance
    // forbids. An ambiguous send stays unattributed until outbound history
    // settles it.
    return Object.freeze({
      reasonCode: "ambiguous_candidate_execution",
      state: "unavailable",
    });
  }

  const only = chosen[0];
  if (only === undefined) {
    return Object.freeze({
      reasonCode: "no_unclaimed_candidate_execution",
      state: "unavailable",
    });
  }
  return Object.freeze({
    campaignVersionId: only.campaignVersionId,
    sequenceStepExecutionId: only.sequenceStepExecutionId,
    state: "resolved",
  });
}

/**
 * Plan one sent fact.
 *
 * `observationId` identifies the fact being planned so that replaying it lands
 * back on the execution it already claimed instead of being refused as
 * ambiguous.
 */
export function planSendConfirmation(
  input: Readonly<{
    candidates: readonly SendExecutionCandidate[];
    enrollment: SendEnrollmentSnapshot;
    fact: ObservedSendFact;
    observationId: string;
  }>,
): SendingModelResult<SendConfirmationPlan> {
  if (!isIdentity(input.observationId)) {
    return sendingUnavailable("evidence_incomplete");
  }
  if (
    input.fact.externalMessageId !== null &&
    !isIdentity(input.fact.externalMessageId)
  ) {
    return sendingUnavailable("evidence_incomplete");
  }

  const day = sendingPolicyDayAt(
    input.fact.occurredAt,
    input.enrollment.timeZone,
  );
  if (day.status === "unavailable") return day;

  const observedMailbox = normalizedAddress(input.fact.mailboxAddress);
  const frozenMailbox = normalizedAddress(input.enrollment.mailboxAddress);
  const mailboxConflict =
    observedMailbox !== null &&
    frozenMailbox !== null &&
    observedMailbox !== frozenMailbox;

  const attribution: SendAttribution = mailboxConflict
    ? Object.freeze({
        reasonCode: "mailbox_identity_conflict",
        state: "unavailable",
      })
    : resolveAttribution(input.fact, input.candidates, input.observationId);

  const content: SendContent =
    input.fact.externalMessageId === null
      ? Object.freeze({
          reasonCode: "provisional_message_id",
          state: "unavailable",
        })
      : input.fact.sentBodyText === null
        ? Object.freeze({
            reasonCode: "body_not_supplied",
            state: "unavailable",
          })
        : Object.freeze({
            bodyText: input.fact.sentBodyText,
            state: "available",
          });

  return sendingAvailable(
    Object.freeze({
      attribution,
      content,
      enrollmentStatusChange: null,
      externalMessageId: input.fact.externalMessageId,
      // Freezing is unconditional on the enrollment's status on purpose. A send
      // that arrived after a reply still contacted the person, and refusing to
      // record that because the enrollment moved on loses a true fact. What the
      // terminal state forbids is a status change, and there is none to make.
      freezeFirstSentAt:
        input.enrollment.firstSentAt === null ? input.fact.occurredAt : null,
      sendingDay: day.value,
    }),
  );
}

export type SequenceCompletionRefusalReason =
  /** The enrollment already completed; a redelivery completes nothing twice. */
  | "already_completed"
  /** Provider evidence names no final step, or names one that did not send. */
  | "final_step_evidence_unsupported"
  /** A reply is recorded, so this is not a completion without a response. */
  | "reply_recorded"
  /** Stopped, bounced or not yet active. Completion needs an active enrollment. */
  | "enrollment_not_active";

export type SequenceCompletionPlan =
  | Readonly<{ completedAt: Date; decision: "complete" }>
  | Readonly<{
      decision: "refuse";
      reasonCode: SequenceCompletionRefusalReason;
    }>;

/**
 * Per-lead completion evidence.
 *
 * `allStepsSent` means every actual step in the enrollment's immutable campaign
 * version has an attributed send observation. A raw count cannot establish that:
 * repeated sends for one earlier step must never stand in for the final step.
 * Provider status is not evidence either, and campaign-level completion remains
 * informational.
 */
export type SequenceCompletionEvidence = Readonly<{
  enrollmentStatus: SendingEnrollmentStatus;
  /** True only when every actual sequence step has attributed send evidence. */
  allStepsSent: boolean;
  hasRecordedReply: boolean;
  /** The provider's own occurrence time for the completion. */
  occurredAt: Date;
}>;

export function planSequenceCompletion(
  evidence: SequenceCompletionEvidence,
): SequenceCompletionPlan {
  if (evidence.enrollmentStatus === "completed_no_response") {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "already_completed",
    });
  }
  // Checked before the status so that a replied enrollment reports the reply
  // rather than the generic not-active refusal: the two are different findings
  // and an operator reading them needs the specific one.
  if (evidence.hasRecordedReply || evidence.enrollmentStatus === "replied") {
    return Object.freeze({ decision: "refuse", reasonCode: "reply_recorded" });
  }
  if (evidence.enrollmentStatus !== "active") {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "enrollment_not_active",
    });
  }
  if (!evidence.allStepsSent) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "final_step_evidence_unsupported",
    });
  }
  return Object.freeze({
    completedAt: evidence.occurredAt,
    decision: "complete",
  });
}

/**
 * One outbound message read back from the provider's own history, used to settle
 * a send that arrived provisionally.
 */
export type OutboundEvidenceRecord = Readonly<{
  bodyText: string | null;
  createdAt: Date;
  externalMessageId: string;
  mailboxAddress: string;
  occurredAt: Date;
  providerCampaignId: string | null;
  /** The provider email resource id, distinct from its message id. */
  providerResourceId: string;
  providerStep: string | null;
  recipientAddress: string;
  subject: string;
}>;

export type OutboundAttributionRefusalReason =
  "evidence_ambiguous" | "evidence_not_found" | "observation_already_bound";

export type OutboundAttributionPlan =
  | Readonly<{ decision: "bind"; evidence: OutboundEvidenceRecord }>
  | Readonly<{
      decision: "refuse";
      reasonCode: OutboundAttributionRefusalReason;
    }>;

/**
 * Bind a provisional send to the provider's own outbound record.
 *
 * Identity must agree on every axis available — campaign, mailbox and recipient
 * — and so must the message itself: the provider email id when the callback
 * named one, otherwise occurrence times within the tolerance the caller states.
 * Any one of those disagreeing leaves the observation provisional, because the
 * alternative is attaching a message identity to the wrong send, which is
 * unrecoverable once the history is immutable.
 *
 * The provider can deliver a callback minutes late and stamp it with the
 * delivery time, so an exact email id is not held to the tolerance. Without an
 * id, timestamps are compared, never trusted as identity: two sends to one lead
 * from one mailbox inside the tolerance are ambiguous and stay unbound.
 */
export function planOutboundAttribution(
  input: Readonly<{
    boundExternalMessageId: string | null;
    candidates: readonly OutboundEvidenceRecord[];
    /** Milliseconds of occurrence disagreement the caller accepts. */
    occurrenceToleranceMs: number;
    provisional: Readonly<{
      mailboxAddress: string | null;
      occurredAt: Date;
      providerCampaignId: string | null;
      /**
       * The provider email id the callback named, when it named one. An exact
       * match is the same message however late the callback arrived; a
       * different id is never the same message.
       */
      providerResourceId: string | null;
      recipientAddress: string | null;
    }>;
  }>,
): OutboundAttributionPlan {
  // Settlement and durable acknowledgement are separate transactions. A
  // retry may revalidate the same identity, but can never replace a bound one.
  if (
    input.boundExternalMessageId !== null &&
    !input.candidates.some(
      (candidate) =>
        candidate.externalMessageId === input.boundExternalMessageId,
    )
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "observation_already_bound",
    });
  }

  const campaignId = input.provisional.providerCampaignId;
  const mailbox = normalizedAddress(input.provisional.mailboxAddress);
  const recipient = normalizedAddress(input.provisional.recipientAddress);
  const occurredAt = input.provisional.occurredAt.getTime();

  // Missing identity on the provisional side cannot be matched around. Treating
  // an absent campaign or address as "matches anything" is how one lead's
  // message id lands on another lead's send.
  if (
    campaignId === null ||
    mailbox === null ||
    recipient === null ||
    !Number.isFinite(occurredAt) ||
    !Number.isFinite(input.occurrenceToleranceMs) ||
    input.occurrenceToleranceMs < 0
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  }

  const resourceId = input.provisional.providerResourceId;
  const matches = input.candidates.filter(
    (candidate) =>
      candidate.providerCampaignId === campaignId &&
      normalizedAddress(candidate.mailboxAddress) === mailbox &&
      normalizedAddress(candidate.recipientAddress) === recipient &&
      (resourceId !== null
        ? candidate.providerResourceId === resourceId
        : Math.abs(candidate.occurredAt.getTime() - occurredAt) <=
          input.occurrenceToleranceMs),
  );

  const distinct = new Set(matches.map((match) => match.externalMessageId));
  if (distinct.size === 0) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  }
  if (distinct.size > 1) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "evidence_ambiguous",
    });
  }

  const only = matches[0];
  if (only === undefined) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "evidence_not_found",
    });
  }
  if (
    input.boundExternalMessageId !== null &&
    only.externalMessageId !== input.boundExternalMessageId
  ) {
    return Object.freeze({
      decision: "refuse",
      reasonCode: "observation_already_bound",
    });
  }
  return Object.freeze({
    decision: "bind",
    evidence: only,
  });
}
