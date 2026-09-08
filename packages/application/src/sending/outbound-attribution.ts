import {
  outboundHistoryPageBound,
  planOutboundAttribution,
  type OutboundEvidenceRecord,
} from "@provena/domain";

import type { SendingFactStore } from "./send-observation.ts";

/**
 * Recovering the message identity a send webhook never carried.
 *
 * The observed `email_sent` payload has `event_type`, `timestamp`, `campaign_id`,
 * `campaign_name`, `lead_email` and `step` and nothing else, so every
 * webhook-sourced send is provisional at the moment it lands: unattributed to a
 * step or a copy version, with its content explicitly unavailable. This is the
 * other half — the provider's own outbound history supplies the message id, and
 * that is what settles the attribution.
 *
 * Two rules the caller cannot opt out of.
 *
 * ALL outbound messages are read, not just the ones a known row is missing an id
 * for. A lead's `lastStep` detects that a gap exists; it cannot reconstruct
 * several missed timestamps, messages or versions, so a scan driven by known
 * gaps recovers exactly the sends it already knew about.
 *
 * A page is bounded by resource CREATION chronology, never occurrence. A cursor
 * advanced by occurrence walks past rows whose occurrence was corrected after
 * they were created, and the gap it leaves is invisible until a backfill.
 */

export type ProvisionalSendObservation = Readonly<{
  boundExternalMessageId: string | null;
  campaignVersionId: string | null;
  mailboxAddress: string | null;
  observationId: string;
  occurredAt: Date;
  providerCampaignId: string | null;
  recipientAddress: string | null;
  sequenceStepExecutionId: string | null;
}>;

export interface OutboundHistoryPort {
  /**
   * One page of the provider's outbound messages, bounded by creation time.
   * `createdAfter` is null on a first run.
   */
  readonly listOutbound: (
    request: Readonly<{
      createdAfter: Date | null;
      limit: number;
      providerConnectionId: string;
    }>,
  ) => Promise<readonly OutboundEvidenceRecord[]>;
}

export interface ProvisionalSendPort {
  readonly listProvisional: (
    request: Readonly<{ limit: number; providerConnectionId: string }>,
  ) => Promise<readonly ProvisionalSendObservation[]>;
}

export type OutboundAttributionSettlement = Readonly<{
  observationId: string;
  outcome:
    | "already_settled"
    | "bound"
    | "conflict"
    | "not_attributed"
    | "not_found"
    | "refused";
  reasonCode: string | null;
}>;

export type OutboundAttributionRunResult = Readonly<{
  /**
   * The creation-time bound the next page starts after, or null when this page
   * was empty. Null must not be read as "caught up": an empty page and a page
   * that failed to load are different, and only the former reaches here.
   */
  nextCreatedAfter: Date | null;
  observationsExamined: number;
  settlements: readonly OutboundAttributionSettlement[];
}>;

/**
 * How far apart a provisional send's occurrence and a history row's occurrence
 * may be and still be one message.
 *
 * Sixty seconds because the provider's webhook timestamp and its stored row
 * timestamp are written by different systems, and because the observed minimum
 * gap between two sends from one campaign is nine minutes — an order of
 * magnitude wider than this window, so two genuinely distinct sends cannot both
 * fall inside it by pacing alone. Where they do anyway, the plan refuses as
 * ambiguous rather than picking one.
 */
export const outboundOccurrenceToleranceMs = 60_000;

/**
 * Settle every provisional send this page of outbound history can support.
 *
 * Failure is per observation. One refusal leaves the rest of the page settled,
 * because a provisional send that stays provisional is a preserved unknown, not
 * an error — and stopping the run on it would let one unmatchable send hold up
 * the recovery of every other.
 */
export async function settleOutboundAttribution(
  ports: Readonly<{
    history: OutboundHistoryPort;
    provisional: ProvisionalSendPort;
    store: SendingFactStore;
  }>,
  request: Readonly<{
    createdAfter: Date | null;
    pageSize: number;
    providerConnectionId: string;
  }>,
): Promise<OutboundAttributionRunResult> {
  const page = await ports.history.listOutbound({
    createdAfter: request.createdAfter,
    limit: request.pageSize,
    providerConnectionId: request.providerConnectionId,
  });

  const provisional = await ports.provisional.listProvisional({
    limit: request.pageSize,
    providerConnectionId: request.providerConnectionId,
  });

  const settlements: OutboundAttributionSettlement[] = [];
  for (const observation of provisional) {
    const plan = planOutboundAttribution({
      boundExternalMessageId: observation.boundExternalMessageId,
      candidates: page,
      occurrenceToleranceMs: outboundOccurrenceToleranceMs,
      provisional: {
        mailboxAddress: observation.mailboxAddress,
        occurredAt: observation.occurredAt,
        providerCampaignId: observation.providerCampaignId,
        recipientAddress: observation.recipientAddress,
      },
    });

    if (plan.decision === "refuse") {
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode: plan.reasonCode,
        }),
      );
      continue;
    }

    // A message id alone does not settle an attribution: the version and step
    // must already be established. Binding an id onto an observation with no
    // execution would be an attribution with nothing to attribute to, and the
    // execution-link constraint refuses it anyway.
    if (
      observation.campaignVersionId === null ||
      observation.sequenceStepExecutionId === null
    ) {
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode: "execution_attribution_unresolved",
        }),
      );
      continue;
    }

    const result = await ports.store.settleAttribution({
      campaignVersionId: observation.campaignVersionId,
      externalMessageId: plan.externalMessageId,
      observationId: observation.observationId,
      sequenceStepExecutionId: observation.sequenceStepExecutionId,
    });
    settlements.push(
      Object.freeze({
        observationId: observation.observationId,
        outcome: result.outcome === "settled" ? "bound" : result.outcome,
        reasonCode: result.outcome === "settled" ? null : result.outcome,
      }),
    );
  }

  return Object.freeze({
    nextCreatedAfter: outboundHistoryPageBound(page),
    observationsExamined: provisional.length,
    settlements: Object.freeze(settlements),
  });
}
