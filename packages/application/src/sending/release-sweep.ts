import { planSendingReleaseOpening } from "@provena/domain";

import type { SendingCampaignPort } from "../sending-campaign-port.ts";
import {
  runOrderedLeadsAdd,
  type OrderedLeadsAddResult,
} from "./ordered-leads-add.ts";
import type { ReleaseScanCursor, SendingReleaseStore } from "./release-port.ts";

/**
 * One release sweep: recover every unfinished batch, then consider fresh demand.
 *
 * The ordering is the acceptance criterion, not a convenience. Recovery runs
 * before any admission because a batch nobody settled is an outstanding
 * liability, and admitting new work while one is open would spend allowance on
 * top of an obligation nobody has accounted for. Within a mailbox, day renewal
 * is considered before the empty-queue and capacity exits, so a campaign that
 * owes only follow-ups still gets its day.
 *
 * Every counter here is a count. Identifiers pass through, and nothing from a
 * lead, an address or a provider response is returned to the caller, because a
 * workflow persists whatever a step returns.
 */

export type SendingReleaseSummary = Readonly<{
  batchesRecovered: number;
  batchesReleased: number;
  campaignsConsidered: number;
  daysRenewed: number;
  added: number;
  ambiguous: number;
  refused: number;
  retryableFailures: number;
  compositionInactive: number;
  cancellationsOwed: number;
  unavailable: number;
}>;

export type SendingReleaseTokens = Readonly<{
  ownerToken: () => string;
  effectToken: () => string;
  runId: () => string;
}>;

export type SendingReleaseOptions = Readonly<{
  correlationId: string;
  /** Wall-clock budget. The sweep stops between units of work, never inside
   * one, so a batch is either fully attempted or not attempted at all. */
  deadlineMs: number;
  batchLimit: number;
  campaignLimit: number;
  memberLimit: number;
  leaseSeconds: number;
}>;

const empty: SendingReleaseSummary = Object.freeze({
  batchesRecovered: 0,
  batchesReleased: 0,
  campaignsConsidered: 0,
  daysRenewed: 0,
  added: 0,
  ambiguous: 0,
  refused: 0,
  retryableFailures: 0,
  compositionInactive: 0,
  cancellationsOwed: 0,
  unavailable: 0,
});

function tally(
  summary: SendingReleaseSummary,
  result: OrderedLeadsAddResult,
): SendingReleaseSummary {
  switch (result.outcome) {
    case "added":
      return {
        ...summary,
        added: summary.added + 1,
        cancellationsOwed:
          summary.cancellationsOwed + (result.cancellationOwed ? 1 : 0),
      };
    case "reconciled":
      return summary;
    case "ambiguous":
      return { ...summary, ambiguous: summary.ambiguous + 1 };
    case "refused_before_dispatch":
      return { ...summary, refused: summary.refused + 1 };
    case "refused_by_provider":
      return {
        ...summary,
        refused: summary.refused + 1,
        retryableFailures:
          summary.retryableFailures + (result.retryable ? 1 : 0),
      };
    case "not_claimed":
      return { ...summary, refused: summary.refused + 1 };
    case "composition_inactive":
      return {
        ...summary,
        compositionInactive: summary.compositionInactive + 1,
      };
    case "unavailable":
      return { ...summary, unavailable: summary.unavailable + 1 };
  }
}

export async function runSendingReleaseSweep(
  ports: Readonly<{
    store: SendingReleaseStore;
    provider: SendingCampaignPort | null;
  }>,
  options: SendingReleaseOptions,
  tokens: SendingReleaseTokens,
  clock: Readonly<{ now: () => Date }>,
): Promise<SendingReleaseSummary> {
  const startedAt = clock.now().valueOf();
  const expired = () => clock.now().valueOf() - startedAt >= options.deadlineMs;
  let summary = empty;

  // Recovery first, and for every mailbox, before any fresh demand anywhere.
  // The generation each control is minted against travels on the batch payload,
  // read live from its provider campaign, so recovery needs no campaign scan.
  let batchCursor: ReleaseScanCursor | null = null;
  for (;;) {
    const open = await ports.store.listOpenReleaseBatches(
      options.batchLimit,
      batchCursor,
    );
    if (open === null)
      return { ...summary, unavailable: summary.unavailable + 1 };
    for (const candidate of open) {
      if (expired()) return summary;
      const result = await runOrderedLeadsAdd(
        ports,
        {
          batchId: candidate.batchId,
          // One immutable add intent exists per frozen batch. Reusing the
          // batch UUID lets an expired owner reclaim the same lane position
          // after a crash instead of enqueueing behind its own predecessor.
          controlRequestId: candidate.batchId,
          ownerToken: tokens.ownerToken(),
          effectToken: tokens.effectToken(),
          correlationId: options.correlationId,
          leaseSeconds: options.leaseSeconds,
        },
        clock,
      );
      summary = tally(
        { ...summary, batchesRecovered: summary.batchesRecovered + 1 },
        result,
      );
      if (result.outcome === "refused_by_provider") return summary;
    }
    if (open.length < options.batchLimit) break;
    const nextCursor = open.at(-1)?.scanCursor;
    if (nextCursor === undefined)
      return { ...summary, unavailable: summary.unavailable + 1 };
    batchCursor = nextCursor;
  }

  // Recovery discovery remains useful while release is disabled, but without
  // a provider port no fresh batch may be admitted and no day transition may
  // be requested. Both are new liabilities whose consumer is unavailable.
  if (ports.provider === null) return summary;

  // Only day renewal needs a campaign's generation without a batch in hand.
  let campaignCursor: ReleaseScanCursor | null = null;
  for (;;) {
    const campaigns = await ports.store.listReleaseCampaigns(
      options.campaignLimit,
      campaignCursor,
    );
    if (campaigns === null)
      return { ...summary, unavailable: summary.unavailable + 1 };

    for (const campaign of campaigns) {
      if (expired()) return summary;
      const opening = await ports.store.loadReleaseOpening(
        campaign.providerCampaignId,
      );
      if (opening === null) {
        summary = { ...summary, unavailable: summary.unavailable + 1 };
        continue;
      }
      summary = {
        ...summary,
        campaignsConsidered: summary.campaignsConsidered + 1,
      };
      const plan = planSendingReleaseOpening({
        providerCampaignId: opening.providerCampaignId,
        sendingInboxId: opening.sendingInboxId,
        desiredGeneration: campaign.desiredGeneration,
        // Recovery already ran above; this opening plans fresh demand only.
        openBatchIds: [],
        outstandingFollowUps: opening.outstandingFollowUps,
        queuedEligible: opening.queuedEligible,
        remainingCapacity: opening.remainingCapacity,
        currentLedgerDay: opening.currentLedgerDay,
        dayAuthorized: opening.dayAuthorized,
        openingState: opening.openingState,
      });

      for (const step of plan.steps) {
        if (step.action === "renew_day") {
          const renewal = await ports.store.requestDayAuthorization({
            providerCampaignId: opening.providerCampaignId,
            ledgerDay: step.ledgerDay,
            desiredGeneration: campaign.desiredGeneration,
          });
          if (renewal.outcome === "requested" || renewal.outcome === "replayed")
            summary = { ...summary, daysRenewed: summary.daysRenewed + 1 };
          // Renewal only requests the transition. The day becomes authorized when
          // the ordered owner configures it and reads it back, so this sweep does
          // not go on to release under a day it has merely asked for.
          continue;
        }
        if (step.action !== "release") continue;

        const released = await ports.store.releaseMembers({
          sendingInboxId: opening.sendingInboxId,
          providerCampaignId: opening.providerCampaignId,
          candidateMemberIds: opening.candidateMemberIds.slice(
            0,
            Math.min(step.capacity, options.memberLimit),
          ),
          runId: tokens.runId(),
          // The mailbox, run and slot are the replay key: a repeat of this
          // opening is the same release and spends no new capacity.
          slotKey: `${opening.currentLedgerDay ?? "unmeasured"}|${step.capacity}`,
          correlationId: options.correlationId,
        });
        if (released.batchId === null) continue;
        summary = { ...summary, batchesReleased: summary.batchesReleased + 1 };

        const result = await runOrderedLeadsAdd(
          ports,
          {
            batchId: released.batchId,
            controlRequestId: released.batchId,
            ownerToken: tokens.ownerToken(),
            effectToken: tokens.effectToken(),
            correlationId: options.correlationId,
            leaseSeconds: options.leaseSeconds,
          },
          clock,
        );
        summary = tally(summary, result);
        if (result.outcome === "refused_by_provider") return summary;
      }
    }
    if (campaigns.length < options.campaignLimit) break;
    const nextCursor = campaigns.at(-1)?.scanCursor;
    if (nextCursor === undefined)
      return { ...summary, unavailable: summary.unavailable + 1 };
    campaignCursor = nextCursor;
  }
  return summary;
}
