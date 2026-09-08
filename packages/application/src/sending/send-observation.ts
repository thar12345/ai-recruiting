import {
  planSendConfirmation,
  planSequenceCompletion,
  type SendEnrollmentSnapshot,
  type SendExecutionCandidate,
  type SendingEnrollmentStatus,
} from "@provena/domain";

import type {
  MatchedSendingFactContext,
  SendingFactHandler,
  SendingFactHandlerResult,
} from "./observation-router.ts";

/**
 * The two fact reducers SND-12 owns: a send that actually left a mailbox, and a
 * per-lead completion.
 *
 * Both are thin on purpose. Every decision lives in `planSendConfirmation` and
 * `planSequenceCompletion` in `@provena/domain`, where it is testable without a
 * database, and this file is the part that reads a snapshot, hands it to the
 * decision and writes the result through one protected command.
 *
 * What is NOT here is as deliberate as what is. There is no path that changes an
 * enrollment's status from a send, and no parameter anywhere in this file
 * through which a campaign's current serialization pointer could reach an
 * attribution: a version is only ever read off a candidate execution that
 * already holds it.
 */

export type SendConfirmationOutcome =
  | "attribution_conflict"
  | "duplicate"
  | "not_found"
  | "observation_mismatch"
  | "recorded";

export type SequenceCompletionOutcome =
  | "already_completed"
  | "completed"
  | "not_found"
  | "observation_mismatch"
  | "refused_enrollment_not_active"
  | "refused_final_step_evidence_unsupported"
  | "refused_reply_recorded";

export type SendingSnapshot = Readonly<{
  candidates: readonly SendExecutionCandidate[];
  enrollment: SendEnrollmentSnapshot;
}>;

export type SequenceCompletionSnapshot = Readonly<{
  enrollmentStatus: SendingEnrollmentStatus;
  /**
   * Whether stored evidence supports the sequence's final step having sent.
   *
   * The predicate is DISTINCT recorded `send` observations for the enrollment
   * being at least the step count of its campaign version — not a send
   * attributed to the last step. The obvious reading was the attributed one and
   * it is unimplementable: the observed `email_sent` payload carries no message
   * identifier, so per-step attribution may never resolve and no member would
   * ever complete. A predicate that can never fire is not conservative.
   *
   * Distinct, not merely counted: a redelivery of one send must not advance the
   * count and complete a member early.
   *
   * Read from durable facts under the same lock the command takes — never from
   * the provider's own lead status, which reads Completed for a replied lead and
   * a finished-without-reply lead alike.
   */
  finalStepSent: boolean;
  hasRecordedReply: boolean;
}>;

/**
 * The protected commands this slice consumes, stated as a contract rather than
 * derived from these signatures, because they are written in migration 12 by
 * another lane against three consumers' stated needs.
 *
 * Shared with SND-13: `record_send_confirmed` writes the `sent` row of
 * `app.message_delivery_events` and `record_hard_bounce` writes the `bounced`
 * one. The two shapes must stay identical — Enrichment's invalidation
 * establishes a bounce by joining that row through message, execution,
 * enrollment and membership, and a send row shaped differently would not be
 * found by the same join.
 */
export interface SendingFactStore {
  /**
   * `private.record_send_confirmed`.
   *
   * Locks the enrollment first, and NEVER changes its status: a send arriving
   * after a reply, a stop or a bounce is recorded in full and moves no
   * lifecycle. Replay is keyed on `observationId`, so a redelivery writes no
   * second message, counts no second day and consumes no second reservation.
   *
   * Freezing is expressed in the update rather than in a branch — set where the
   * column is still null — so it is idempotent under concurrency and not merely
   * under replay. A null argument means do not touch.
   *
   * Computes the sending day itself from the occurrence and the stored policy,
   * so a caller cannot misfile a send against an allowance; the day it used
   * comes back for comparison. A provisional send with no attribution still
   * counts against its day, because it physically happened.
   *
   * Touches `app.sequence_step_executions` only when an execution is supplied.
   * With none, every execution stays scheduled and the observation carries the
   * send alone — unresolved version or step belongs in observation staging
   * rather than inventing an id to satisfy a required foreign key.
   *
   * `providerStep` is the provider's own statement of which step it sent, and it
   * is EVIDENCE, never authority. The command resolves an execution only where
   * this step and the enrollment's earliest unclaimed scheduled execution agree
   * — the same discipline `find_enrollment_for_webhook` applies to a supplied
   * enrollment id, which it checks against the address mapping rather than
   * letting it override one. Disagreement, an absent step, or no candidate all
   * leave every execution untouched.
   *
   * Agreement is required because `step` alone is a current-position field: the
   * spike observed a reply reporting step 1 for a reply to step 2, and left the
   * send semantics explicitly unconfirmed. Resolving on it alone would be the
   * collapse "solely by enrollment and current position" that this slice must
   * prevent. Two independent signals concurring is not "solely", and they can
   * only disagree when a callback was lost — which is exactly when attribution
   * is genuinely ambiguous and must not be guessed.
   *
   * The VERSION stays unresolved either way. §3.6 is strict about it because
   * provider copy reevaluation lag makes the current pointer no evidence of the
   * words actually sent; the step is a question about which message, not which
   * words. `sending_observations_execution_check` permits either link to be null
   * independently under `attributed`, so the split is representable.
   *
   * The outbound `app.messages` row it writes MUST carry the link back to the
   * observation this send came from. `app.messages.body_text` is `not null`, and
   * a provisional send has no body, so the row is written with `''`; architecture
   * §3.6 permits that only while the LINKED observation marks content
   * unavailable. Without the link there is no way for a reader to tell an
   * unfetched body from a message that genuinely said nothing, and the rule
   * degrades into "an empty body means whatever you assume". The inbound side has
   * the same exposure and the same fix.
   */
  readonly recordSendConfirmed: (
    request: Readonly<{
      campaignVersionId: string | null;
      correlationId: string;
      externalMessageId: string | null;
      freezeContactedAt: Date | null;
      freezeFirstSentAt: Date | null;
      observationId: string;
      occurredAt: Date;
      /** The provider's own step. Evidence for the command to corroborate. */
      providerStep: number | null;
      sentBodyText: string | null;
      sequenceEnrollmentId: string;
      sequenceStepExecutionId: string | null;
      subject: string | null;
    }>,
  ) => Promise<
    Readonly<{
      outcome: SendConfirmationOutcome;
      sendingDay: string | null;
    }>
  >;
  /**
   * `private.record_sequence_completed`.
   *
   * Re-checks the `SequenceCompletionSnapshot` operands under its own lock and
   * refuses by name when they do not hold; its refusal wins over the snapshot
   * this slice read a moment earlier. It writes a completion and nothing else:
   * no reply, no stop, no suppression.
   */
  readonly recordSequenceCompleted: (
    request: Readonly<{
      correlationId: string;
      observationId: string;
      occurredAt: Date;
      sequenceEnrollmentId: string;
    }>,
  ) => Promise<Readonly<{ outcome: SequenceCompletionOutcome }>>;
  readonly loadCompletionSnapshot: (
    sequenceEnrollmentId: string,
  ) => Promise<SequenceCompletionSnapshot | null>;
  readonly loadSendSnapshot: (
    sequenceEnrollmentId: string,
  ) => Promise<SendingSnapshot | null>;
  /**
   * `private.settle_sending_observation_attribution`. Binds the message id the
   * `email_sent` webhook never carried, once outbound history supplies it.
   */
  readonly settleAttribution: (
    request: Readonly<{
      campaignVersionId: string;
      externalMessageId: string;
      observationId: string;
      sequenceStepExecutionId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome:
        | "already_settled"
        | "conflict"
        | "not_attributed"
        | "not_found"
        | "settled";
    }>
  >;
}

const applied: SendingFactHandlerResult = Object.freeze({ outcome: "applied" });

function pending(reasonCode: string): SendingFactHandlerResult {
  return Object.freeze({ outcome: "pending_consumer", reasonCode });
}

function rejected(
  errorCode: string,
  permanent: boolean,
): SendingFactHandlerResult {
  return Object.freeze({ errorCode, outcome: "rejected", permanent });
}

export function createSendConfirmationHandler(
  ports: Readonly<{ store: SendingFactStore }>,
): SendingFactHandler {
  return Object.freeze({
    async applyMatched(
      context: MatchedSendingFactContext,
    ): Promise<SendingFactHandlerResult> {
      if (context.observationState === "applied") {
        // A prior delivery of this exact content already reduced. Doing anything
        // here would count one physical send twice.
        return applied;
      }

      const snapshot = await ports.store.loadSendSnapshot(
        context.match.sequenceEnrollmentId,
      );
      if (snapshot === null) {
        return rejected("sending_enrollment_unavailable", false);
      }

      const plan = planSendConfirmation({
        candidates: snapshot.candidates,
        enrollment: snapshot.enrollment,
        fact: {
          externalMessageId: context.envelope.resourceId,
          mailboxAddress: context.envelope.mailboxAddress,
          occurredAt: context.envelope.occurredAt,
          providerStepOrdinal: context.envelope.stepOrdinal,
          resourceCreatedAt: context.envelope.resourceCreatedAt,
          // The observed `email_sent` payload carries no message identifier and
          // no body — only `reply_received` carries one. So a webhook send is
          // provisional with content explicitly unavailable, rather than an
          // empty message a reader would show as the copy that was sent.
          sentBodyText: null,
        },
        observationId: context.observationId,
      });

      if (plan.status === "unavailable") {
        // A refusal the decision could not resolve — an unusable policy zone or
        // an identity that is not one. Permanent: retrying the same stored
        // payload produces the same answer.
        return rejected(`sending_send_plan_${plan.reason}`, true);
      }

      const result = await ports.store.recordSendConfirmed({
        campaignVersionId:
          plan.value.attribution.state === "resolved"
            ? plan.value.attribution.campaignVersionId
            : null,
        correlationId: context.correlationId,
        externalMessageId: plan.value.externalMessageId,
        freezeContactedAt: plan.value.freezeContactedAt,
        freezeFirstSentAt: plan.value.freezeFirstSentAt,
        observationId: context.observationId,
        occurredAt: context.envelope.occurredAt,
        // Passed through unchanged. The command corroborates it against its own
        // release history; this slice neither derives it nor defaults it, so a
        // provider that omits the step leaves every execution untouched rather
        // than resolving to whatever position happens to be next.
        providerStep: context.envelope.stepOrdinal,
        sentBodyText:
          plan.value.content.state === "available"
            ? plan.value.content.bodyText
            : null,
        sequenceEnrollmentId: context.match.sequenceEnrollmentId,
        sequenceStepExecutionId:
          plan.value.attribution.state === "resolved"
            ? plan.value.attribution.sequenceStepExecutionId
            : null,
        subject: null,
      });

      switch (result.outcome) {
        case "duplicate":
        case "recorded":
          // The command owns the sending day and computes it under its own lock;
          // this slice computes one too, from a snapshot read outside that lock.
          // They can only differ if the policy moved between the two, which
          // means the send was counted against an allowance the plan did not
          // assume — a real race, not a hypothetical, and silent if unchecked.
          //
          // The fact stays durable and applied; what fails is the DELIVERY, so a
          // human sees it before more sends are released against a day nobody
          // agrees on. Permanent, because re-reading reaches the same
          // disagreement, and safe to dead-letter after a successful write
          // because replay is keyed on the observation and answers `duplicate`.
          return result.sendingDay !== null &&
            result.sendingDay !== plan.value.sendingDay
            ? rejected("sending_send_day_disagreement", true)
            : applied;
        case "attribution_conflict":
        case "observation_mismatch":
          // The evidence and the row disagree. A retry re-reads the same rows
          // and reaches the same disagreement, so this is permanent and becomes
          // operator evidence rather than a retry loop.
          return rejected(`sending_send_${result.outcome}`, true);
        case "not_found":
          return rejected("sending_enrollment_unavailable", false);
      }
    },
    factKind: "send",
    // A send whose identity does not resolve stays a send with an unresolved
    // association. There is no separate kind for an unattributed outbound fact,
    // and inventing an owner to give it one is the address-only merge the
    // acceptance forbids arriving by another door.
    unresolvedFactKind: null,
  });
}

export function createSequenceCompletionHandler(
  ports: Readonly<{ store: SendingFactStore }>,
): SendingFactHandler {
  return Object.freeze({
    async applyMatched(
      context: MatchedSendingFactContext,
    ): Promise<SendingFactHandlerResult> {
      if (context.observationState === "applied") return applied;

      const snapshot = await ports.store.loadCompletionSnapshot(
        context.match.sequenceEnrollmentId,
      );
      if (snapshot === null) {
        return rejected("sending_enrollment_unavailable", false);
      }

      const plan = planSequenceCompletion({
        enrollmentStatus: snapshot.enrollmentStatus,
        finalStepSent: snapshot.finalStepSent,
        hasRecordedReply: snapshot.hasRecordedReply,
        occurredAt: context.envelope.occurredAt,
      });

      if (plan.decision === "refuse") {
        // Not a failure. The provider said the lead finished; Provena's own
        // evidence does not support completing this member, and the fact stays
        // durable and pending so a later repair can replay it rather than a
        // synthesized completion standing in for it.
        return pending(`sending_completion_${plan.reasonCode}`);
      }

      const result = await ports.store.recordSequenceCompleted({
        correlationId: context.correlationId,
        observationId: context.observationId,
        occurredAt: plan.completedAt,
        sequenceEnrollmentId: context.match.sequenceEnrollmentId,
      });

      switch (result.outcome) {
        case "already_completed":
        case "completed":
          return applied;
        case "refused_enrollment_not_active":
        case "refused_final_step_evidence_unsupported":
        case "refused_reply_recorded":
          // The command re-checked under its own lock and disagreed with the
          // snapshot this handler read. The command is the authority; its
          // refusal is recorded as the pending reason rather than overridden.
          return pending(`sending_completion_${result.outcome}`);
        case "observation_mismatch":
          return rejected("sending_completion_observation_mismatch", true);
        case "not_found":
          return rejected("sending_enrollment_unavailable", false);
      }
    },
    factKind: "sequence_completed",
    unresolvedFactKind: null,
  });
}
