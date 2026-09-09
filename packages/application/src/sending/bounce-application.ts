import {
  invalidateContactMethodForBounce,
  type ContactInvalidationStore,
} from "../contact-invalidation.ts";
import {
  enrichmentEnum,
  enrichmentRecord,
  enrichmentTimestamp,
  enrichmentUuid,
} from "../enrichment-values.ts";

import type {
  MatchedSendingFactContext,
  SendingFactHandlerResult,
} from "./observation-fact-handler.ts";

export type RecordHardBounceEvidenceCommand = Readonly<{
  observationId: string;
  correlationId: string;
}>;

export type RecordedHardBounceEvidence = Readonly<{
  /** `duplicate` is the replay of one observation, and carries the original row. */
  outcome: "recorded" | "duplicate";
  deliveryEventId: string;
  /** The address the sequence actually sent to, which is the address that died. */
  contactMethodId: string;
  campaignMembershipId: string;
  /** The enrollment the command resolved, returned so the caller can compare it with the one it named. */
  sequenceEnrollmentId: string;
  /** The stored delivery occurrence, which Enrichment matches exactly. */
  observedAt: string;
}>;

/** One refusal per constituent: a discriminant that is itself a union does not remove its constituent as each value is excluded, and the recorded branch must be reachable only by exhausting every refusal. */
export type HardBounceEvidenceResult =
  | RecordedHardBounceEvidence
  | Readonly<{ outcome: "not_found" }>
  | Readonly<{ outcome: "execution_unresolved" }>
  | Readonly<{ outcome: "message_unresolved" }>
  | Readonly<{ outcome: "observation_mismatch" }>
  | Readonly<{ outcome: "severity_unestablished" }>;

/**
 * Sending's own bounce evidence, written before Enrichment is called.
 *
 * The implementing command is `private.record_hard_bounce`, provided by the
 * M12 webhook migration. SND-13 consumes that command and owns no contact or
 * suppression writer.
 * Its contract, so that the writer and this reducer agree:
 *
 * - Receives exactly two values: the observation and the correlation identifier.
 *   Everything else is reachable from the observation row — its occurrence, its
 *   inbox evidence, its kind, and the enrollment its attribution named, and from
 *   that enrollment the Company, candidacy, Person, connection, channel and
 *   address. The enrollment is deliberately **not** a parameter: this reducer
 *   compares the one the command resolved against the one the router matched, so
 *   passing it in would give the command a value it has no use for, and moving
 *   the comparison inside would leave a guard that production can never reach
 *   because the command would then be checking a claim only it can make. The
 *   argument list is as much of the contract as the returns are — a value this
 *   port sends and the command does not accept is silently discarded.
 * - Idempotent on `observationId`, enforced by a partial unique index on
 *   `message_delivery_events.sending_observation_id` rather than by a branch: a
 *   branch is checked under whatever isolation the caller happens to hold, so
 *   two concurrent deliveries of one fact could both pass it. A replay returns
 *   `duplicate` with the original row rather than writing a second one or
 *   answering with a different address. That column exists because this clause
 *   was otherwise unimplementable — `webhook_inbox_id` is null for a
 *   reconcile-sourced observation and `external_event_id` is null because the
 *   provider supplies none, so nothing else linked a delivery event back to the
 *   fact that produced it.
 * - Persists `app.message_delivery_events` with `status = 'bounced'`,
 *   `failure_code = 'hard_bounce'` and the observation's own occurrence time,
 *   against the outbound email message hanging from this enrollment's execution
 *   — which the clauses below may have it create. It returns that delivery
 *   event's identifier, the enrollment's `contact_method_id` — the address the
 *   sequence sent to, which is the address that died — its membership and the
 *   stored occurrence. Those four and the enrollment below are the whole of what
 *   it returns: this port declares exactly them, so a value the prose asks for
 *   and the type omits could not be read even in principle.
 * - Returns the enrollment it resolved. The caller compares it with the one it
 *   named and refuses on disagreement, because evidence belonging to another
 *   enrollment would invalidate a third party's address: Enrichment checks that
 *   its own join is internally consistent, never that it agrees with the
 *   enrollment the caller asked about.
 * - Cancels every execution of this enrollment that has **not** reached a
 *   terminal status (`sent`, `delivered`, `bounced`, `cancelled`, `failed`),
 *   naming the terminal side rather than the live one so that an execution
 *   state this reducer has never heard of is still stopped rather than silently
 *   left to send to a dead address.
 * - Applies the bounced disposition to the named enrollment only while it is not
 *   already terminal. A replied, suppressed or stopped enrollment keeps its own
 *   disposition: the bounce is still persisted and the address is still
 *   invalidated, but history is never rewritten to say the member bounced.
 * - When the named enrollment is an old reassigned lead, a current successor
 *   changes only if it still sends to this same address; a successor holding a
 *   different address is untouched. `docs/plans/sending/architecture.md` states
 *   these as two rows rather than one, and collapsing them into "stop this
 *   membership's current enrollment" would end a live sequence to a working
 *   address on the strength of a bounce from a dead one.
 * - Sets `message_delivery_events.webhook_inbox_id` from the observation's own
 *   evidence reference, which is null for a reconcile-sourced observation, so a
 *   stored delivery resolves back to the delivery that proved it. Replay
 *   identity is the observation and not `external_event_id`: the provider is not
 *   observed to supply an event identifier, and that column's unique index is
 *   partial, so leaving it null deduplicates nothing.
 * - Creates the provisional outbound `messages` row and attaches it to the
 *   execution when the bounce beats its own send. The provider spike observed
 *   `email_sent` and `email_bounced` six seconds apart, so this is the normal
 *   ordering rather than an edge case, and it cannot be waited out: a `bounced`
 *   execution requires `message_id` by check constraint, and Enrichment reaches
 *   the membership only by joining message to execution, so a bounce with no
 *   linked message never invalidates the address at all. The provisional row
 *   carries an empty `body_text` only alongside the link to the observation that
 *   marks its content unavailable — the bounce proves a message was sent, not
 *   what it said, and without that link no reader can tell an empty body from an
 *   unfetched one. The message's own link names whichever writer created the row
 *   and is never rewritten, which costs a reader nothing: each delivery event
 *   carries its own `webhook_inbox_id`, so the send's evidence and the bounce's
 *   each resolve to the delivery that proved them. Content availability is read
 *   from the delivery events, not from the message's single link.
 * - Adopts rather than duplicates, keyed on the delivery evidence and never on
 *   the execution. The execution cannot be the key: "create only when the
 *   execution has none" is satisfied by any unlinked execution, which is all of
 *   them unless both writers resolve the same one. A provider identifier cannot
 *   be either — the observed `email_sent` and `email_bounced` payloads carry no
 *   message id, so one physical send has no provider-side identity. What this
 *   command adopts is the enrollment's outbound message carrying a `sent`
 *   delivery event and no `bounced` one, **taking the latest by `occurred_at`**:
 *   unordered, a step-2 bounce would attach itself to a cleanly sent step 1,
 *   whose message has exactly that shape. It creates a message only when there
 *   is none to adopt. The send writer's mirror adopts the shape only this
 *   command produces — a `bounced` delivery event with no `sent` one — so one
 *   physical send ends with one row whichever fact arrives first, and neither
 *   ordering is guaranteed.
 * - Two outbound rows for one send would double-count every message-based read.
 *   They would not confuse Enrichment's join, which is keyed on the delivery
 *   event and reaches exactly one message through it: the double count is the
 *   whole of the harm, and a second row is not a safety failure.
 * - Any execution of the correct enrollment satisfies that link. Enrichment's
 *   join reaches the address through `sequence_enrollments.contact_method_id`,
 *   not through the execution, and it constrains no execution status — a
 *   `scheduled` row may carry `message_id`, since the check requires only that a
 *   `sent`, `delivered` or `bounced` one does. So invalidating the address never
 *   depends on knowing which step bounced. Identifying that step is sent-history
 *   attribution and belongs to the send reducer; this command must not assert a
 *   step it cannot establish, and it marks no execution `bounced` — it cancels
 *   the enrollment's non-terminal executions and moves the enrollment, which is
 *   correct whichever step the provider was reporting.
 * - Never repoints an execution's `message_id` once a bounce's delivery evidence
 *   hangs from it. Enrichment runs that join *before* it reads its replay
 *   receipt, so an attribution that later moved the link would turn the replay of
 *   an already-applied bounce into `not_found` — an applied invalidation that can
 *   no longer prove itself. A later attribution resolving the send to a different
 *   execution is therefore operator evidence, not a correction to apply.
 * - The provisional message must satisfy the same predicate Enrichment applies:
 *   `direction = 'outbound'`, `channel = 'email'`, the delivery's own
 *   `provider_connection_id`, and the membership's `candidacy_id` and
 *   `person_id`. A row that misses any of them is invisible to the join and the
 *   address is never invalidated, with nothing to show why.
 * - `execution_unresolved` when no execution of this enrollment can be
 *   identified for the bounce at all. That is a different situation from the
 *   ordering above and must not collapse into it: local release history can be
 *   behind, so the fact waits rather than refusing, and a bounce observation
 *   left pending is the reconcile's recovery signal rather than something this
 *   reducer can settle.
 * - `severity_unestablished` when the observation does not establish a permanent
 *   failure. Instantly is not currently observed to distinguish soft from hard
 *   (`docs/plans/sending/requirements.md` §4·H2 treats every `email_bounced` as
 *   hard), so this is the writer's refusal, not a soft-bounce feature: it is what
 *   keeps a soft bounce from ever reaching Enrichment's invalidation.
 * - `not_found` when the enrollment or its connection is gone.
 * - It never suppresses a Person, invalidates a contact, or writes a membership
 *   status: the named-member projection is Enrichment's, called after this.
 */
export interface HardBounceEvidenceStore {
  recordHardBounceEvidence(
    command: RecordHardBounceEvidenceCommand,
  ): Promise<unknown>;
}

export type MarkSendingObservationAppliedCommand = Readonly<{
  observationId: string;
  now: string;
}>;

export type SendingObservationApplicationResult = Readonly<{
  outcome: "applied" | "already_applied" | "not_applicable" | "not_found";
}>;

/** `private.mark_sending_observation_applied`, called last so the marker never runs ahead of the reduction it records. */
export interface SendingObservationMarkerStore {
  markSendingObservationApplied(
    command: MarkSendingObservationAppliedCommand,
  ): Promise<unknown>;
}

export type HardBounceFactDependencies = Readonly<{
  evidence: HardBounceEvidenceStore;
  invalidation: ContactInvalidationStore;
  observations: SendingObservationMarkerStore;
}>;

export function parseHardBounceEvidenceResult(
  input: unknown,
): HardBounceEvidenceResult | null {
  if (
    enrichmentRecord(input, ["outcome"]) &&
    enrichmentEnum(input.outcome, [
      "execution_unresolved",
      "message_unresolved",
      "observation_mismatch",
      "severity_unestablished",
      "not_found",
    ])
  )
    return Object.freeze({ outcome: input.outcome });
  if (
    !enrichmentRecord(input, [
      "outcome",
      "deliveryEventId",
      "contactMethodId",
      "campaignMembershipId",
      "sequenceEnrollmentId",
      "observedAt",
    ]) ||
    !enrichmentEnum(input.outcome, ["recorded", "duplicate"]) ||
    !enrichmentUuid(input.deliveryEventId) ||
    !enrichmentUuid(input.contactMethodId) ||
    !enrichmentUuid(input.campaignMembershipId) ||
    !enrichmentUuid(input.sequenceEnrollmentId) ||
    !enrichmentTimestamp(input.observedAt)
  )
    return null;
  return Object.freeze({
    outcome: input.outcome,
    deliveryEventId: input.deliveryEventId,
    contactMethodId: input.contactMethodId,
    campaignMembershipId: input.campaignMembershipId,
    sequenceEnrollmentId: input.sequenceEnrollmentId,
    observedAt: input.observedAt,
  });
}

export function parseSendingObservationApplicationResult(
  input: unknown,
): SendingObservationApplicationResult | null {
  if (
    !enrichmentRecord(input, ["outcome"]) ||
    !enrichmentEnum(input.outcome, [
      "applied",
      "already_applied",
      "not_applicable",
      "not_found",
    ])
  )
    return null;
  return Object.freeze({ outcome: input.outcome });
}

/**
 * Reduce one attributed hard-bounce fact.
 *
 * The order is the safety property: Sending's delivery evidence is persisted
 * first, because Enrichment establishes the bounce from that stored row and not
 * from anything this reducer claims, and because a crash between the two must
 * leave evidence to replay from rather than an invalidation nobody can justify.
 * Nothing here suppresses a Person: a bounce says the address is dead, not that
 * the person declined, and this reducer holds no suppression capability at all.
 *
 * Every step is idempotent on identifiers that already exist, so replaying the
 * pair after a partial failure re-applies the same evidence, receives the same
 * receipt back and completes the marker. A previously unfinished named-member
 * projection is still evaluated when the address's first invalidation was
 * already recorded, which is what makes two Companies and reordered
 * observations converge.
 */
export async function applyHardBounceObservation(
  dependencies: HardBounceFactDependencies,
  context: MatchedSendingFactContext,
): Promise<SendingFactHandlerResult> {
  if (context.observationState === "applied") return { outcome: "applied" };

  let evidenceAnswer: unknown;
  try {
    evidenceAnswer = await dependencies.evidence.recordHardBounceEvidence({
      observationId: context.observationId,
      correlationId: context.correlationId,
    });
  } catch {
    return bounceRetry("bounce_evidence_unavailable");
  }
  const evidence = parseHardBounceEvidenceResult(evidenceAnswer);
  // An unreadable answer leaves the write's fate unknown. Retrying is safe
  // because the command is idempotent on the observation, and the inbox row's
  // bounded attempts turn a permanently unreadable answer into operator work.
  if (evidence === null) return bounceRetry("bounce_evidence_unavailable");
  if (evidence.outcome === "not_found")
    return bounceStop("bounce_enrollment_unavailable");
  if (evidence.outcome === "execution_unresolved")
    return {
      outcome: "pending_consumer",
      reasonCode: "bounce_execution_unresolved",
    };
  if (evidence.outcome === "message_unresolved")
    return {
      outcome: "pending_consumer",
      reasonCode: "bounce_message_unresolved",
    };
  if (evidence.outcome === "observation_mismatch")
    return bounceStop("bounce_observation_mismatch");
  if (evidence.outcome === "severity_unestablished")
    return {
      outcome: "pending_consumer",
      reasonCode: "bounce_severity_unestablished",
    };

  // Evidence for a different enrollment would invalidate a third party's
  // address, and nothing downstream would notice: Enrichment validates that its
  // own join is internally consistent, never that it agrees with the enrollment
  // this reducer named. The answer is only useful if it is compared.
  if (evidence.sequenceEnrollmentId !== context.match.sequenceEnrollmentId)
    return bounceStop("bounce_observation_mismatch");

  // The address and occurrence come from the stored evidence rather than from
  // the matched identity: Enrichment matches the delivery row exactly, and the
  // address that bounced is the one the enrollment sent to, which an already
  // reassigned membership no longer selects. Only `recorded` and `duplicate`
  // reach this call; an outcome the parser does not recognize is unreadable
  // rather than proof, and never falls through into an invalidation.
  const application = await invalidateContactMethodForBounce(
    dependencies.invalidation,
    {
      campaignMembershipId: evidence.campaignMembershipId,
      contactMethodId: evidence.contactMethodId,
      correlationId: context.correlationId,
      deliveryEventId: evidence.deliveryEventId,
      observedAt: evidence.observedAt,
    },
  );
  if (application.outcome === "unavailable")
    return bounceRetry("bounce_invalidation_unavailable");
  // Sending persisted the delivery row that Enrichment reloads, so a refusal to
  // find or accept it is a contradiction between two stored records. It is
  // operator evidence, and the observation stays pending rather than being
  // marked as a reduction that did not happen.
  if (application.outcome === "not_found")
    return bounceStop("bounce_evidence_unprovable");
  if (application.outcome === "invalid_request")
    return bounceStop("bounce_invalidation_refused");

  let markerAnswer: unknown;
  try {
    markerAnswer =
      await dependencies.observations.markSendingObservationApplied({
        now: context.now.toISOString(),
        observationId: context.observationId,
      });
  } catch {
    return bounceRetry("bounce_receipt_unavailable");
  }
  const marker = parseSendingObservationApplicationResult(markerAnswer);
  if (marker === null) return bounceRetry("bounce_receipt_unavailable");
  if (marker.outcome === "applied" || marker.outcome === "already_applied")
    return { outcome: "applied" };
  return bounceStop("bounce_observation_unmarkable");
}

/** The reducer as the router registers it. `hard_bounce` has no unresolved form: an unmatched bounce is the router's operator evidence, never an address invalidated on a guess. */
export function createHardBounceFactHandler(
  dependencies: HardBounceFactDependencies,
): Readonly<{
  applyMatched: (
    context: MatchedSendingFactContext,
  ) => Promise<SendingFactHandlerResult>;
  factKind: "hard_bounce";
  unresolvedFactKind: null;
}> {
  return Object.freeze({
    applyMatched: (context: MatchedSendingFactContext) =>
      applyHardBounceObservation(dependencies, context),
    factKind: "hard_bounce" as const,
    unresolvedFactKind: null,
  });
}

function bounceRetry(errorCode: string): SendingFactHandlerResult {
  return { errorCode, outcome: "rejected", permanent: false };
}

function bounceStop(errorCode: string): SendingFactHandlerResult {
  return { errorCode, outcome: "rejected", permanent: true };
}
