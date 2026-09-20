import type { ProviderErrorKind } from "../outreach-ports.ts";
import type {
  SendingCampaignPort,
  SendingCampaignResult,
  SendingLeadAddReceipt,
  SendingLeadInput,
  SendingLeadSnapshot,
} from "../sending-campaign-port.ts";
import type {
  FrozenReleaseBatch,
  FrozenReleaseMember,
  PendingEnrollmentItem,
  SendingReleaseStore,
} from "./release-port.ts";
import { admitSendingReleaseEffect } from "../sending-release-effect-admission.ts";

/**
 * The one place a lead batch reaches a provider.
 *
 * The durable write is already committed before this runs: `release_members`
 * wrote the batch, its frozen members, their enrollments and the day's debit in
 * one transaction, and this function only pushes what that decided. So the
 * ordering here is claim, recheck, call once, settle — and the call sits between
 * two fences it cannot open by itself.
 *
 * Two rules govern every exit:
 *
 * A transport error is never evidence of a non-dispatch. Only the adapter's
 * typed `not_dispatched` outcome proves it never entered provider transport;
 * every throw or uncertain transport outcome settles ambiguous.
 *
 * A definite retryable provider rejection proves the mutation did not happen
 * and releases this holder's control and effect fences together, so the same
 * immutable request can perform again. A typed provider `not_dispatched`
 * result instead terminally fails this batch under the exact fences. Ambiguous
 * failures never use either door. Every definite non-retryable refusal
 * atomically settles the batch and persists the operational gate that blocks
 * fresh admission.
 */

export type OrderedLeadsAddResult =
  | Readonly<{
      outcome: "added";
      batchId: string;
      accepted: number;
      listingComplete: boolean;
      /** Suppression that overtook the batch while the request was in
       * flight. Retained, never resolved here: the stop is a `lead_stop`
       * control on the `enrollment_control_transition` subject, owned by
       * SND-10. */
      cancellationOwed: boolean;
    }>
  | Readonly<{
      outcome: "reconciled";
      batchId: string;
      accepted: number;
      listingComplete: boolean;
    }>
  | Readonly<{ outcome: "ambiguous"; batchId: string; dispatched: boolean }>
  | Readonly<{
      /** The recheck refused between claim and call. Provably no dispatch; the
       * claim and effect are released so a future safe opening can retry. */
      outcome: "refused_before_dispatch";
      batchId: string;
      reason: string;
    }>
  | Readonly<{
      /** The provider answered with a definite error for the whole request. */
      outcome: "refused_by_provider";
      batchId: string;
      errorCode: string;
      retryable: boolean;
    }>
  | Readonly<{ outcome: "not_claimed"; batchId: string; reason: string }>
  | Readonly<{ outcome: "composition_inactive"; batchId: string }>
  | Readonly<{ outcome: "unavailable" }>;

export type OrderedLeadsAddCommand = Readonly<{
  batchId: string;
  /** Stable across this attempt's transport retries and fresh for a recovery
   * attempt, so a replay claims the same lane position rather than a new one. */
  controlRequestId: string;
  ownerToken: string;
  effectToken: string;
  correlationId: string;
  leaseSeconds: number;
}>;

const listPageSize = 100;
const listPageLimit = 10_000;

type TerminalProviderErrorKind = Exclude<
  ProviderErrorKind,
  "rate_limited" | "transient"
>;

type ProviderRejectionDecision =
  | Readonly<{ retryable: true }>
  | Readonly<{ retryable: false; terminalKind: TerminalProviderErrorKind }>;

function providerRejectionDecision(
  kind: ProviderErrorKind,
  declaredRetryable: boolean,
): ProviderRejectionDecision {
  const canonicallyRetryable = kind === "rate_limited" || kind === "transient";
  if (canonicallyRetryable && declaredRetryable) return { retryable: true };

  // A contradictory adapter answer never opens the retry door. Preserve a
  // terminal kind where one exists; retry-only kinds fail closed as unknown.
  return {
    retryable: false,
    terminalKind: canonicallyRetryable ? "unknown" : kind,
  };
}

function unsettled(batch: FrozenReleaseBatch): readonly FrozenReleaseMember[] {
  return batch.members.filter((member) => member.outcome === "not_observed");
}

function leadInputs(
  members: readonly FrozenReleaseMember[],
): readonly SendingLeadInput[] {
  return members.map((member) => ({
    enrollmentId: member.sequenceEnrollmentId,
    email: member.normalizedEmail,
    // Frozen at release. Reading the person's name again here would push a
    // different name from the one the batch was decided on.
    firstName: member.frozenFirstName ?? "",
    lastName: member.frozenLastName,
  }));
}

/**
 * Turn an exhausted listing into per-member evidence. A member the listing
 * does not mention stays `not_observed`: absence is not refusal, and only a
 * documented per-item response may refuse. An incomplete listing cannot prove
 * uniqueness: a missing page may contain a conflicting identity.
 */
function itemsFromListing(
  batch: FrozenReleaseBatch,
  members: readonly FrozenReleaseMember[],
  observed: readonly SendingLeadSnapshot[],
): readonly PendingEnrollmentItem[] {
  const byEnrollment = new Map<string, SendingLeadSnapshot | null>();
  const byProviderId = new Map<string, SendingLeadSnapshot | null>();
  const sameIdentity = (
    left: SendingLeadSnapshot,
    right: SendingLeadSnapshot,
  ) =>
    left.id === right.id &&
    left.enrollmentId === right.enrollmentId &&
    left.campaignId === right.campaignId &&
    left.email?.toLowerCase() === right.email?.toLowerCase();
  // Pagination can repeat a row. Reuse it only while every identity axis
  // agrees; conflicting rows must never become a last-match-wins adoption.
  for (const lead of observed) {
    const previousId = byProviderId.get(lead.id);
    byProviderId.set(
      lead.id,
      previousId === undefined ||
        (previousId !== null && sameIdentity(previousId, lead))
        ? lead
        : null,
    );
    if (lead.enrollmentId === null) continue;
    const previousEnrollment = byEnrollment.get(lead.enrollmentId);
    byEnrollment.set(
      lead.enrollmentId,
      previousEnrollment === undefined ||
        (previousEnrollment !== null && sameIdentity(previousEnrollment, lead))
        ? lead
        : null,
    );
  }
  return members.map((member) => {
    const lead = byEnrollment.get(member.sequenceEnrollmentId);
    // Every identity axis must agree. A provider row matching the address but
    // not the mailbox is a different lead, and claiming it here would attach
    // one person's enrollment to another's provider record.
    if (
      lead === undefined ||
      lead === null ||
      byProviderId.get(lead.id) === null ||
      lead.email === null ||
      lead.email.toLowerCase() !== member.normalizedEmail ||
      lead.campaignId !== batch.providerCampaignExternalId
    ) {
      return {
        sequenceEnrollmentId: member.sequenceEnrollmentId,
        outcome: "not_observed" as const,
        providerLeadId: null,
        connectionId: null,
        providerCampaignId: null,
        sendingInboxId: null,
        normalizedEmail: null,
        refusalCode: null,
      };
    }
    return {
      sequenceEnrollmentId: member.sequenceEnrollmentId,
      outcome: "accepted" as const,
      providerLeadId: lead.id,
      connectionId: batch.providerConnectionId,
      providerCampaignId: batch.providerCampaignId,
      sendingInboxId: batch.sendingInboxId,
      normalizedEmail: member.normalizedEmail,
      refusalCode: null,
    };
  });
}

export async function runOrderedLeadsAdd(
  ports: Readonly<{
    store: SendingReleaseStore;
    provider: SendingCampaignPort | null;
  }>,
  command: OrderedLeadsAddCommand,
  clock: Readonly<{ now: () => Date }>,
): Promise<OrderedLeadsAddResult> {
  const batch = await ports.store.loadReleaseBatch(command.batchId);
  if (batch === null) return { outcome: "unavailable" };

  // Without a configured key there is no adapter. The batch was found and its
  // work is understood; nothing is claimed and nothing is called.
  if (ports.provider === null)
    return { outcome: "composition_inactive", batchId: batch.batchId };
  const provider = ports.provider;
  if (batch.providerCampaignExternalId === null)
    return {
      outcome: "not_claimed",
      batchId: batch.batchId,
      reason: "provider_campaign_absent",
    };

  const members = unsettled(batch);
  if (members.length === 0)
    return {
      outcome: "reconciled",
      batchId: batch.batchId,
      accepted: 0,
      listingComplete: true,
    };

  const enqueued = await ports.store.enqueueLeadsAddControl({
    requestId: command.controlRequestId,
    providerCampaignId: batch.providerCampaignId,
    batchId: batch.batchId,
    // The frozen set is the request. A different set under the same id is a
    // different intent and the lane refuses it.
    requestHash: batch.requestHash,
    desiredGeneration: batch.desiredGeneration,
  });
  if (
    enqueued.outcome === "fingerprint_conflict" ||
    enqueued.outcome === "not_found"
  )
    return {
      outcome: "not_claimed",
      batchId: batch.batchId,
      reason: enqueued.outcome,
    };

  await ports.store.recoverPreDispatchLeadsAddControl({
    requestId: command.controlRequestId,
  });
  const claim = await ports.store.claimLeadsAddControl({
    requestId: command.controlRequestId,
    ownerToken: command.ownerToken,
    effectToken: command.effectToken,
    leaseSeconds: command.leaseSeconds,
  });
  const completedAmbiguous =
    claim.outcome === "completed" && claim.resolution === "ambiguous";
  if (claim.outcome !== "claimed" && !completedAmbiguous)
    return {
      outcome: "not_claimed",
      batchId: batch.batchId,
      reason: claim.outcome,
    };

  const context = {
    correlationId: command.correlationId,
    deadline: new Date(clock.now().valueOf() + 30_000),
    idempotencyKey: `v1|instantly_leads_add|${batch.batchId}`,
    providerConnectionId: batch.providerConnectionId,
    reconciliationTag: batch.batchId,
  };

  let cancellationOwed = false;

  if (claim.outcome === "claimed" && claim.mode === "perform") {
    // The fresh pre-HTTP recheck. The claim established lane order, generation
    // and the effect fence and nothing else; a suppression committed since
    // release, a mailbox halted since release, or a window that closed while
    // the claim was taken are all invisible to it.
    const safety = await ports.store.checkReleaseSafety({
      batchId: batch.batchId,
    });
    if (safety.reason !== "clear") {
      const released = await ports.store.retryLeadsAddControl({
        requestId: command.controlRequestId,
        ownerToken: claim.ownerToken,
        ownerGeneration: claim.ownerGeneration,
        effectToken: claim.effectToken,
        effectGeneration: claim.effectGeneration,
      });
      if (released.outcome !== "released")
        return {
          outcome: "not_claimed",
          batchId: batch.batchId,
          reason: `pre_dispatch_release_${released.outcome}`,
        };
      return {
        outcome: "refused_before_dispatch",
        batchId: batch.batchId,
        reason: safety.reason,
      };
    }

    const admissionStartedAt = clock.now().valueOf();
    const admission = await admitSendingReleaseEffect(ports.store, {
      operation: "leads_add",
      providerConnectionId: batch.providerConnectionId,
      controlRequestId: command.controlRequestId,
      effectSubjectId: batch.batchId,
      effectKey: context.idempotencyKey,
      ownerToken: claim.ownerToken,
      ownerGeneration: claim.ownerGeneration,
      effectToken: claim.effectToken,
      effectGeneration: claim.effectGeneration,
      correlationId: command.correlationId,
    });
    if (admission.outcome === "refused") {
      const released = await ports.store.retryLeadsAddControl({
        requestId: command.controlRequestId,
        ownerToken: claim.ownerToken,
        ownerGeneration: claim.ownerGeneration,
        effectToken: claim.effectToken,
        effectGeneration: claim.effectGeneration,
      });
      return released.outcome === "released"
        ? {
            outcome: "refused_before_dispatch",
            batchId: batch.batchId,
            reason: admission.reason,
          }
        : {
            outcome: "not_claimed",
            batchId: batch.batchId,
            reason: `pre_dispatch_release_${released.outcome}`,
          };
    }

    if (admission.validUntil !== undefined)
      context.deadline = new Date(
        Math.min(context.deadline.valueOf(), admission.validUntil),
      );
    const admissionStillLive = () => {
      const now = clock.now().valueOf();
      return (
        Number.isFinite(now) &&
        now >= admissionStartedAt &&
        now < context.deadline.valueOf()
      );
    };
    let added: SendingCampaignResult<SendingLeadAddReceipt>;
    try {
      added = !admissionStillLive()
        ? {
            outcome: "not_dispatched",
            reasonCode: "release_authority_authorization_expired",
          }
        : await provider.addLeads(
            {
              campaignId: batch.providerCampaignExternalId,
              leads: leadInputs(members),
            },
            context,
            async () => {
              // Admission can wait on authority/connection locks after the earlier
              // safety read. Recheck at the adapter's transport boundary so a
              // suppression, Pause or window close during that wait prevents add.
              // A named refusal proves non-dispatch; an exception remains unknown.
              const beforeDispatch = await ports.store.checkReleaseSafety({
                batchId: batch.batchId,
              });
              if (beforeDispatch.reason !== "clear")
                return {
                  outcome: "not_started" as const,
                  reasonCode: beforeDispatch.reason,
                };
              if (!admissionStillLive())
                return {
                  outcome: "not_started" as const,
                  reasonCode: "release_authority_authorization_expired",
                };
              const marked = await ports.store.markLeadsAddDispatched({
                requestId: command.controlRequestId,
                ownerToken: claim.ownerToken,
                ownerGeneration: claim.ownerGeneration,
              });
              return marked.outcome === "marked"
                ? { outcome: "marked" as const }
                : {
                    outcome: "not_started" as const,
                    reasonCode: `dispatch_marker_${marked.outcome}`,
                  };
            },
          );
    } catch {
      // An exception carries no trustworthy evidence of a non-dispatch.
      await settleAmbiguous(ports.store, command, claim, "provider_unknown");
      return { outcome: "ambiguous", batchId: batch.batchId, dispatched: true };
    }
    if (added.outcome === "not_dispatched") {
      const terminal = await ports.store.settleNotDispatchedLeadsAdd({
        requestId: command.controlRequestId,
        ownerToken: claim.ownerToken,
        ownerGeneration: claim.ownerGeneration,
        effectToken: claim.effectToken,
        effectGeneration: claim.effectGeneration,
        releaseBatchId: batch.batchId,
      });
      if (terminal.outcome !== "settled")
        return {
          outcome: "not_claimed",
          batchId: batch.batchId,
          reason: `not_dispatched_settlement_${terminal.outcome}`,
        };
      return {
        outcome: "refused_before_dispatch",
        batchId: batch.batchId,
        reason: added.reasonCode,
      };
    }
    if (added.outcome === "ambiguous") {
      await settleAmbiguous(ports.store, command, claim, "provider_unknown");
      return {
        outcome: "ambiguous",
        batchId: batch.batchId,
        dispatched: true,
      };
    }
    if (added.outcome === "rejected") {
      const rejection = providerRejectionDecision(added.kind, added.retryable);
      if (!rejection.retryable) {
        const terminal = await ports.store.settleTerminalLeadsAddFailure({
          requestId: command.controlRequestId,
          ownerToken: claim.ownerToken,
          ownerGeneration: claim.ownerGeneration,
          effectToken: claim.effectToken,
          effectGeneration: claim.effectGeneration,
          releaseBatchId: batch.batchId,
          errorCode: added.errorCode,
          kind: rejection.terminalKind,
        });
        if (terminal.outcome !== "settled")
          return {
            outcome: "not_claimed",
            batchId: batch.batchId,
            reason: `terminal_settlement_${terminal.outcome}`,
          };
      }
      if (rejection.retryable) {
        const released = await ports.store.retryLeadsAddControl({
          requestId: command.controlRequestId,
          ownerToken: claim.ownerToken,
          ownerGeneration: claim.ownerGeneration,
          effectToken: claim.effectToken,
          effectGeneration: claim.effectGeneration,
        });
        if (released.outcome !== "released")
          return {
            outcome: "not_claimed",
            batchId: batch.batchId,
            reason: `retry_release_${released.outcome}`,
          };
      }
      return {
        outcome: "refused_by_provider",
        batchId: batch.batchId,
        errorCode: added.errorCode,
        retryable: rejection.retryable,
      };
    }

    // Suppression can have been committed while the request was in flight. It
    // is read after the call precisely because that window is the hard case.
    const after = await ports.store.checkReleaseSafety({
      batchId: batch.batchId,
    });
    cancellationOwed = after.reason === "suppression_found";
  }

  // Settle by listing. The bulk add answers with counts, which identify no
  // member, so acceptance is established by reading the leads back.
  const observed: SendingLeadSnapshot[] = [];
  let listingComplete = false;
  let cursor: string | null = null;
  const previousCursors: string[] = [];
  for (let page = 0; page < listPageLimit; page += 1) {
    try {
      const listed = await provider.listLeads(
        {
          campaignId: batch.providerCampaignExternalId,
          emails: members.map((member) => member.normalizedEmail),
          cursor,
          limit: listPageSize,
          previousCursors,
        },
        context,
      );
      if (listed.outcome !== "accepted") break;
      observed.push(...listed.value.items);
      if (listed.value.pagination === "exhausted") {
        listingComplete = true;
        break;
      }
      if (listed.value.nextCursor === null) break;
      cursor = listed.value.nextCursor;
      previousCursors.push(cursor);
    } catch {
      break;
    }
  }

  const items = itemsFromListing(
    batch,
    members,
    listingComplete ? observed : [],
  );
  const resolution =
    listingComplete && items.every((item) => item.outcome === "accepted")
      ? ("confirmed" as const)
      : ("ambiguous" as const);
  const settlement =
    claim.outcome === "completed"
      ? await ports.store.settlePendingEnrollments({
          releaseBatchId: batch.batchId,
          evidenceKind: "complete_listing",
          listingComplete,
          items,
          correlationId: command.correlationId,
        })
      : await ports.store.settleLeadsAddBatch({
          requestId: command.controlRequestId,
          ownerToken: claim.ownerToken,
          ownerGeneration: claim.ownerGeneration,
          effectToken: claim.effectToken,
          effectGeneration: claim.effectGeneration,
          resolution,
          reason: resolution === "confirmed" ? "readback" : "readback_unknown",
          externalId: null,
          releaseBatchId: batch.batchId,
          evidenceKind: "complete_listing",
          listingComplete,
          items,
          correlationId: command.correlationId,
        });
  if (settlement === null) return { outcome: "unavailable" };
  if ("outcome" in settlement && settlement.outcome !== "settled")
    return {
      outcome: "not_claimed",
      batchId: batch.batchId,
      reason: `control_settlement_${settlement.outcome}`,
    };

  const accepted = settlement.settled.filter(
    (entry) => entry.outcome === "accepted",
  );

  // Cancellation found in flight is retained, not resolved. An accepted lead
  // can be stopped, but only through the ordered lane's `lead_stop` control on
  // the enrollment subject; a stop issued from here would put a provider
  // mutation outside the lane this whole design exists to order. An unobserved
  // lead cannot be stopped at all: a stop cannot finish merely because the
  // lead is not visible yet.

  if (claim.outcome === "completed" || claim.mode === "reconcile")
    return {
      outcome: "reconciled",
      batchId: batch.batchId,
      accepted: accepted.length,
      listingComplete,
    };
  return {
    outcome: "added",
    batchId: batch.batchId,
    accepted: accepted.length,
    listingComplete,
    cancellationOwed,
  };
}

async function settleAmbiguous(
  store: SendingReleaseStore,
  command: OrderedLeadsAddCommand,
  claim: Extract<
    Awaited<ReturnType<SendingReleaseStore["claimLeadsAddControl"]>>,
    { outcome: "claimed" }
  >,
  reason: "provider_unknown",
): Promise<void> {
  await store.settleLeadsAddControl({
    requestId: command.controlRequestId,
    ownerToken: claim.ownerToken,
    ownerGeneration: claim.ownerGeneration,
    effectToken: claim.effectToken,
    effectGeneration: claim.effectGeneration,
    resolution: "ambiguous",
    reason,
    externalId: null,
  });
}
