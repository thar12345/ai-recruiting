import {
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
  attributionCandidates: readonly Readonly<{
    bodyText: string;
    campaignVersionId: string;
    messageId: string;
    providerStep: string;
    sequenceStepExecutionId: string;
    subject: string;
  }>[];
  boundExternalMessageId: string | null;
  mailboxAddress: string | null;
  observationId: string;
  occurredAt: Date;
  providerCampaignId: string | null;
  recipientAddress: string | null;
}>;

export interface OutboundHistoryPort {
  /**
   * One page of the provider's outbound messages under a caller-frozen creation
   * window. The cursor is provider-opaque: deriving it from a timestamp loses
   * rows when multiple resources share that timestamp.
   */
  readonly listOutbound: (
    request: Readonly<{
      createdFrom: Date;
      createdThrough: Date;
      cursor: string | null;
      limit: number;
      previousCursors: readonly string[];
      providerConnectionId: string;
    }>,
  ) => Promise<
    Readonly<{
      items: readonly OutboundEvidenceRecord[];
      nextCursor: string | null;
      pagination: "exhausted" | "more";
    }>
  >;
}

export type OutboundEvidenceIdentity = Readonly<
  Pick<
    OutboundEvidenceRecord,
    | "externalMessageId"
    | "mailboxAddress"
    | "occurredAt"
    | "providerCampaignId"
    | "recipientAddress"
  >
>;

export interface ProvisionalSendPort {
  /**
   * Return every durable send observation that could match this bounded provider
   * page. The evidence page, not an unrelated connection-wide limit, bounds the
   * query. Implementations must use its campaign/mailbox/recipient/occurrence
   * identities and must not truncate matching observations.
   */
  readonly listRelevant: (
    request: Readonly<{
      evidence: readonly OutboundEvidenceIdentity[];
      occurrenceToleranceMs: number;
      providerConnectionId: string;
    }>,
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
    | "failed"
    | "refused";
  reasonCode: string | null;
}>;

export type OutboundAttributionRunResult = Readonly<{
  nextCursor: string | null;
  observationsExamined: number;
  /** False means the durable cursor owner must replay this exact page. */
  pageReadyToCommit: boolean;
  pagination: "exhausted" | "more";
  settlements: readonly OutboundAttributionSettlement[];
  /**
   * Provider rows not durably consumed by attribution. This includes fully lost
   * callbacks and exact evidence for every unresolved/refused settlement.
   * SND-15 persists or repairs them before committing this page's cursor.
   */
  unobservedEvidence: readonly OutboundEvidenceRecord[];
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
    createdFrom: Date;
    createdThrough: Date;
    cursor: string | null;
    pageSize: number;
    previousCursors: readonly string[];
    providerConnectionId: string;
    settledAt: Date;
  }>,
): Promise<OutboundAttributionRunResult> {
  const page = await ports.history.listOutbound({
    createdFrom: request.createdFrom,
    createdThrough: request.createdThrough,
    cursor: request.cursor,
    limit: request.pageSize,
    previousCursors: request.previousCursors,
    providerConnectionId: request.providerConnectionId,
  });

  const evidenceIdentities = page.items.map((evidence) =>
    Object.freeze({
      externalMessageId: evidence.externalMessageId,
      mailboxAddress: evidence.mailboxAddress,
      occurredAt: evidence.occurredAt,
      providerCampaignId: evidence.providerCampaignId,
      recipientAddress: evidence.recipientAddress,
    }),
  );
  const provisional = await ports.provisional.listRelevant({
    evidence: evidenceIdentities,
    occurrenceToleranceMs: outboundOccurrenceToleranceMs,
    providerConnectionId: request.providerConnectionId,
  });

  const settlements: OutboundAttributionSettlement[] = [];
  const durablyConsumedExternalMessageIds = new Set<string>();
  const blockedExternalMessageIds = new Set<string>();
  let unresolvedSettlement = false;
  for (const observation of provisional) {
    const plan = planOutboundAttribution({
      boundExternalMessageId: observation.boundExternalMessageId,
      candidates: page.items,
      occurrenceToleranceMs: outboundOccurrenceToleranceMs,
      provisional: {
        mailboxAddress: observation.mailboxAddress,
        occurredAt: observation.occurredAt,
        providerCampaignId: observation.providerCampaignId,
        recipientAddress: observation.recipientAddress,
      },
    });

    if (plan.decision === "refuse") {
      unresolvedSettlement = true;
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode: plan.reasonCode,
        }),
      );
      continue;
    }

    // Resolve from the outbound evidence, never from fields already attached to
    // the provisional observation. Requiring the provider step, subject and
    // body to agree with one immutable serialization candidate breaks the old
    // circular contract without guessing across an in-flight copy update.
    const evidence = plan.evidence;
    if (evidence.providerStep === null || evidence.bodyText === null) {
      unresolvedSettlement = true;
      blockedExternalMessageIds.add(evidence.externalMessageId);
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode: "execution_evidence_not_found",
        }),
      );
      continue;
    }
    const attributionCandidates = observation.attributionCandidates.filter(
      (candidate) =>
        candidate.providerStep === evidence.providerStep &&
        candidate.subject === evidence.subject &&
        candidate.bodyText === evidence.bodyText,
    );
    if (attributionCandidates.length !== 1) {
      unresolvedSettlement = true;
      blockedExternalMessageIds.add(evidence.externalMessageId);
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode:
            attributionCandidates.length === 0
              ? "execution_evidence_not_found"
              : "execution_evidence_ambiguous",
        }),
      );
      continue;
    }
    const attribution = attributionCandidates[0]!;

    try {
      const result = await ports.store.settleAttribution({
        campaignVersionId: attribution.campaignVersionId,
        externalMessageId: evidence.externalMessageId,
        messageId: attribution.messageId,
        now: request.settledAt,
        observationId: observation.observationId,
        sentBodyText: evidence.bodyText,
        sequenceStepExecutionId: attribution.sequenceStepExecutionId,
        subject: evidence.subject,
      });
      if (
        result.outcome === "settled" ||
        result.outcome === "already_settled"
      ) {
        durablyConsumedExternalMessageIds.add(evidence.externalMessageId);
      } else {
        unresolvedSettlement = true;
        blockedExternalMessageIds.add(evidence.externalMessageId);
      }
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: result.outcome === "settled" ? "bound" : result.outcome,
          reasonCode: result.outcome === "settled" ? null : result.outcome,
        }),
      );
    } catch {
      unresolvedSettlement = true;
      blockedExternalMessageIds.add(evidence.externalMessageId);
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "failed",
          reasonCode: "settlement_store_unavailable",
        }),
      );
    }
  }

  const unobservedEvidence = page.items.filter(
    (evidence) =>
      blockedExternalMessageIds.has(evidence.externalMessageId) ||
      !durablyConsumedExternalMessageIds.has(evidence.externalMessageId),
  );

  return Object.freeze({
    nextCursor: page.nextCursor,
    observationsExamined: provisional.length,
    pageReadyToCommit: !unresolvedSettlement && unobservedEvidence.length === 0,
    pagination: page.pagination,
    settlements: Object.freeze(settlements),
    unobservedEvidence: Object.freeze(unobservedEvidence),
  });
}
