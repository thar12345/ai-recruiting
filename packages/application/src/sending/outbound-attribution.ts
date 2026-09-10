import {
  planOutboundAttribution,
  type OutboundEvidenceRecord,
} from "@provena/domain";

import type { SendingFactStore } from "./send-observation.ts";
import type {
  SendingHistoryPageProcessor,
  SendingHistoryPageResult,
  SendingHistoryResourceClaim,
} from "./reconcile-history.ts";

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

/** A typed provider refusal that lets the cursor owner defer the exact page. */
export class OutboundHistoryRateLimitError extends Error {
  readonly retryAfterMs: number | null;

  constructor(retryAfterMs: number | null) {
    super("outbound_history_rate_limited");
    this.name = "OutboundHistoryRateLimitError";
    this.retryAfterMs = retryAfterMs;
  }
}

export type OutboundAttributionHistoryFactory = (
  claim: SendingHistoryResourceClaim,
  request: Readonly<{ deadlineAt: Date }>,
) => OutboundHistoryPort;

export type OutboundEvidenceIdentity = Readonly<
  Pick<
    OutboundEvidenceRecord,
    | "externalMessageId"
    | "mailboxAddress"
    | "occurredAt"
    | "providerCampaignId"
    | "providerResourceId"
    | "recipientAddress"
  >
>;

export const maxProvisionalCandidatesPerEvidence = 8;
export const maxAttributionCandidatesPerObservation = 50;

export type ProvisionalEvidenceLookup =
  | Readonly<{
      /** Exact durable provider-resource acknowledgement, not an ID inference. */
      externalMessageId: string;
      observationId: string;
      providerResourceId: string;
      state: "already_consumed";
    }>
  | Readonly<{
      observation: ProvisionalSendObservation;
      providerResourceId: string;
      state: "candidate";
    }>
  | Readonly<{
      observationIds: readonly string[];
      providerResourceId: string;
      state: "ambiguous";
    }>
  | Readonly<{
      matchedCountAtLeast: number;
      providerResourceId: string;
      state: "overflow";
    }>
  | Readonly<{
      providerResourceId: string;
      state: "unobserved";
    }>;

export interface ProvisionalSendPort {
  /**
   * Return exactly one bounded state for every provider resource in this page.
   * Implementations must classify more than `maxCandidatesPerEvidence` matches,
   * or more than `maxAttributionCandidatesPerObservation` execution candidates,
   * as overflow rather than truncating them. Exact durable consumption is
   * reported separately from a candidate that still needs settlement.
   */
  readonly listRelevant: (
    request: Readonly<{
      evidence: readonly OutboundEvidenceIdentity[];
      maxAttributionCandidatesPerObservation: number;
      maxCandidatesPerEvidence: number;
      occurrenceToleranceMs: number;
      providerConnectionId: string;
    }>,
  ) => Promise<readonly ProvisionalEvidenceLookup[]>;
}

export interface OutboundEvidenceAcknowledgementPort {
  /**
   * Persist the exact provider row and its disposition before its resource can
   * leave the current cursor page. This records the provider resource id even
   * after successful attribution. SND-15 owns the implementation and later
   * unresolved repair; SND-12 owns this fail-closed acknowledgement boundary.
   */
  readonly acknowledgeEvidence: (
    request: Readonly<{
      acknowledgedAt: Date;
      disposition: "attributed" | "unresolved";
      evidence: OutboundEvidenceRecord;
      observationIds: readonly string[];
      providerConnectionId: string;
      reasonCode: string | null;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "acknowledged" | "already_acknowledged" | "conflict" | "failed";
    }>
  >;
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
  acknowledgements: readonly Readonly<{
    disposition: "attributed" | "unresolved";
    outcome: "acknowledged" | "already_acknowledged" | "conflict" | "failed";
    providerResourceId: string;
    reasonCode: string | null;
  }>[];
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
    evidence: OutboundEvidenceAcknowledgementPort;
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

  const resourceIds = new Set(
    page.items.map((item) => item.providerResourceId),
  );
  if (resourceIds.size !== page.items.length) {
    throw new Error("outbound_history_duplicate_resource_id");
  }

  const evidenceIdentities = page.items.map((evidence) =>
    Object.freeze({
      externalMessageId: evidence.externalMessageId,
      mailboxAddress: evidence.mailboxAddress,
      occurredAt: evidence.occurredAt,
      providerCampaignId: evidence.providerCampaignId,
      providerResourceId: evidence.providerResourceId,
      recipientAddress: evidence.recipientAddress,
    }),
  );
  const lookups = await ports.provisional.listRelevant({
    evidence: evidenceIdentities,
    maxAttributionCandidatesPerObservation,
    maxCandidatesPerEvidence: maxProvisionalCandidatesPerEvidence,
    occurrenceToleranceMs: outboundOccurrenceToleranceMs,
    providerConnectionId: request.providerConnectionId,
  });

  const lookupByResourceId = new Map<string, ProvisionalEvidenceLookup>();
  for (const lookup of lookups) {
    if (
      !resourceIds.has(lookup.providerResourceId) ||
      lookupByResourceId.has(lookup.providerResourceId) ||
      (lookup.state === "candidate" &&
        lookup.observation.attributionCandidates.length >
          maxAttributionCandidatesPerObservation) ||
      (lookup.state === "ambiguous" &&
        (lookup.observationIds.length < 2 ||
          lookup.observationIds.length > maxProvisionalCandidatesPerEvidence ||
          new Set(lookup.observationIds).size !==
            lookup.observationIds.length)) ||
      (lookup.state === "overflow" &&
        (!Number.isSafeInteger(lookup.matchedCountAtLeast) ||
          lookup.matchedCountAtLeast <= maxProvisionalCandidatesPerEvidence))
    ) {
      throw new Error("outbound_provisional_lookup_invalid");
    }
    lookupByResourceId.set(lookup.providerResourceId, lookup);
  }
  if (lookupByResourceId.size !== page.items.length) {
    throw new Error("outbound_provisional_lookup_incomplete");
  }

  const settlements: OutboundAttributionSettlement[] = [];
  const acknowledgements: Array<
    OutboundAttributionRunResult["acknowledgements"][number]
  > = [];
  const durablyConsumedResourceIds = new Set<string>();
  const unresolvedByResourceId = new Map<
    string,
    Readonly<{ observationIds: readonly string[]; reasonCode: string }>
  >();
  const attributedByResourceId = new Map<string, readonly string[]>();

  const duplicateMessageGroups = new Map<string, OutboundEvidenceRecord[]>();
  for (const evidence of page.items) {
    const group = duplicateMessageGroups.get(evidence.externalMessageId) ?? [];
    group.push(evidence);
    duplicateMessageGroups.set(evidence.externalMessageId, group);
  }
  const contradictoryResourceIds = new Set<string>();
  for (const group of duplicateMessageGroups.values()) {
    const first = group[0];
    if (
      first !== undefined &&
      group.some(
        (item) =>
          item.bodyText !== first.bodyText ||
          item.createdAt.getTime() !== first.createdAt.getTime() ||
          item.mailboxAddress !== first.mailboxAddress ||
          item.occurredAt.getTime() !== first.occurredAt.getTime() ||
          item.providerCampaignId !== first.providerCampaignId ||
          item.providerStep !== first.providerStep ||
          item.recipientAddress !== first.recipientAddress ||
          item.subject !== first.subject,
      )
    ) {
      for (const item of group)
        contradictoryResourceIds.add(item.providerResourceId);
    }
  }

  const candidateResourcesByObservationId = new Map<string, string[]>();
  for (const lookup of lookups) {
    if (lookup.state !== "candidate") continue;
    const resources =
      candidateResourcesByObservationId.get(lookup.observation.observationId) ??
      [];
    resources.push(lookup.providerResourceId);
    candidateResourcesByObservationId.set(
      lookup.observation.observationId,
      resources,
    );
  }
  const multiplyMatchedResourceIds = new Set(
    [...candidateResourcesByObservationId.values()]
      .filter((resources) => resources.length > 1)
      .flat(),
  );

  for (const evidence of page.items) {
    const lookup = lookupByResourceId.get(evidence.providerResourceId)!;
    if (contradictoryResourceIds.has(evidence.providerResourceId)) {
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds:
          lookup.state === "candidate"
            ? [lookup.observation.observationId]
            : lookup.state === "ambiguous"
              ? lookup.observationIds
              : [],
        reasonCode: "contradictory_external_message_id",
      });
      continue;
    }
    if (multiplyMatchedResourceIds.has(evidence.providerResourceId)) {
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds:
          lookup.state === "candidate"
            ? [lookup.observation.observationId]
            : [],
        reasonCode: "provisional_lookup_ambiguous",
      });
      continue;
    }
    if (lookup.state === "already_consumed") {
      if (lookup.externalMessageId !== evidence.externalMessageId) {
        unresolvedByResourceId.set(evidence.providerResourceId, {
          observationIds: [lookup.observationId],
          reasonCode: "consumed_evidence_conflict",
        });
      } else {
        durablyConsumedResourceIds.add(evidence.providerResourceId);
      }
      continue;
    }
    if (lookup.state !== "candidate") {
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds:
          lookup.state === "ambiguous" ? lookup.observationIds : [],
        reasonCode:
          lookup.state === "ambiguous"
            ? "provisional_lookup_ambiguous"
            : lookup.state === "overflow"
              ? "provisional_lookup_overflow"
              : "send_callback_unobserved",
      });
      continue;
    }

    const observation = lookup.observation;
    const plan = planOutboundAttribution({
      boundExternalMessageId: observation.boundExternalMessageId,
      candidates: [evidence],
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
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds: [observation.observationId],
        reasonCode: plan.reasonCode,
      });
      continue;
    }

    // Resolve from the outbound evidence, never from fields already attached to
    // the provisional observation. Requiring the provider step, subject and
    // body to agree with one immutable serialization candidate breaks the old
    // circular contract without guessing across an in-flight copy update.
    const matchedEvidence = plan.evidence;
    if (
      matchedEvidence.providerStep === null ||
      matchedEvidence.bodyText === null
    ) {
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "refused",
          reasonCode: "execution_evidence_not_found",
        }),
      );
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds: [observation.observationId],
        reasonCode: "execution_evidence_not_found",
      });
      continue;
    }
    const attributionCandidates = observation.attributionCandidates.filter(
      (candidate) =>
        candidate.providerStep === matchedEvidence.providerStep &&
        candidate.subject === matchedEvidence.subject &&
        candidate.bodyText === matchedEvidence.bodyText,
    );
    if (attributionCandidates.length !== 1) {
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
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds: [observation.observationId],
        reasonCode:
          attributionCandidates.length === 0
            ? "execution_evidence_not_found"
            : "execution_evidence_ambiguous",
      });
      continue;
    }
    const attribution = attributionCandidates[0]!;

    try {
      const result = await ports.store.settleAttribution({
        campaignVersionId: attribution.campaignVersionId,
        externalMessageId: matchedEvidence.externalMessageId,
        messageId: attribution.messageId,
        now: request.settledAt,
        observationId: observation.observationId,
        sentBodyText: matchedEvidence.bodyText,
        sequenceStepExecutionId: attribution.sequenceStepExecutionId,
        subject: matchedEvidence.subject,
      });
      if (
        result.outcome === "settled" ||
        result.outcome === "already_settled"
      ) {
        attributedByResourceId.set(evidence.providerResourceId, [
          observation.observationId,
        ]);
      } else {
        unresolvedByResourceId.set(evidence.providerResourceId, {
          observationIds: [observation.observationId],
          reasonCode: result.outcome,
        });
      }
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: result.outcome === "settled" ? "bound" : result.outcome,
          reasonCode: result.outcome === "settled" ? null : result.outcome,
        }),
      );
    } catch {
      settlements.push(
        Object.freeze({
          observationId: observation.observationId,
          outcome: "failed",
          reasonCode: "settlement_store_unavailable",
        }),
      );
      unresolvedByResourceId.set(evidence.providerResourceId, {
        observationIds: [observation.observationId],
        reasonCode: "settlement_store_unavailable",
      });
    }
  }

  for (const evidence of page.items) {
    const unresolved = unresolvedByResourceId.get(evidence.providerResourceId);
    const attributed = attributedByResourceId.get(evidence.providerResourceId);
    if (unresolved === undefined && attributed === undefined) continue;
    const disposition = unresolved === undefined ? "attributed" : "unresolved";
    const observationIds = unresolved?.observationIds ?? attributed ?? [];
    const reasonCode = unresolved?.reasonCode ?? null;
    let outcome:
      "acknowledged" | "already_acknowledged" | "conflict" | "failed";
    try {
      outcome = (
        await ports.evidence.acknowledgeEvidence({
          acknowledgedAt: request.settledAt,
          disposition,
          evidence,
          observationIds,
          providerConnectionId: request.providerConnectionId,
          reasonCode,
        })
      ).outcome;
    } catch {
      outcome = "failed";
    }
    acknowledgements.push(
      Object.freeze({
        outcome,
        disposition,
        providerResourceId: evidence.providerResourceId,
        reasonCode,
      }),
    );
    if (outcome === "acknowledged" || outcome === "already_acknowledged") {
      durablyConsumedResourceIds.add(evidence.providerResourceId);
    }
  }

  const unobservedEvidence = page.items.filter((evidence) =>
    unresolvedByResourceId.has(evidence.providerResourceId),
  );

  return Object.freeze({
    acknowledgements: Object.freeze(acknowledgements),
    nextCursor: page.nextCursor,
    observationsExamined: lookups.reduce(
      (count, lookup) =>
        count +
        (lookup.state === "candidate"
          ? 1
          : lookup.state === "ambiguous"
            ? lookup.observationIds.length
            : 0),
      0,
    ),
    pageReadyToCommit: durablyConsumedResourceIds.size === page.items.length,
    pagination: page.pagination,
    settlements: Object.freeze(settlements),
    unobservedEvidence: Object.freeze(unobservedEvidence),
  });
}

function incompleteAttribution(errorCode: string): SendingHistoryPageResult {
  return Object.freeze({ errorCode, outcome: "incomplete" });
}

/**
 * Bind exact outbound evidence under the same durable cursor and endpoint
 * allowance used by inbound/outbound capture. A partially acknowledged page is
 * deliberately replayed: settlements and acknowledgements are idempotent, but
 * a page token is not evidence that every provider row became durable.
 */
export function createOutboundAttributionHistoryPageProcessor(
  ports: Readonly<{
    evidence: OutboundEvidenceAcknowledgementPort;
    historyForClaim: OutboundAttributionHistoryFactory;
    provisional: ProvisionalSendPort;
    store: SendingFactStore;
  }>,
): SendingHistoryPageProcessor {
  return Object.freeze({
    async processPage(
      claim: SendingHistoryResourceClaim,
      request: Parameters<SendingHistoryPageProcessor["processPage"]>[1],
    ) {
      if (
        claim.kind !== "attribution" ||
        !Number.isFinite(claim.scanLowerBound.valueOf()) ||
        !Number.isFinite(claim.scanUpperBound.valueOf()) ||
        claim.scanLowerBound.valueOf() > claim.scanUpperBound.valueOf() ||
        request.overlapFrom.valueOf() !== claim.scanLowerBound.valueOf() ||
        request.deadlineAt.valueOf() <= request.now.valueOf() ||
        (claim.cursor !== null && claim.previousCursors.includes(claim.cursor))
      ) {
        return incompleteAttribution("outbound_attribution_scope_invalid");
      }

      try {
        const page = await settleOutboundAttribution(
          {
            evidence: ports.evidence,
            history: ports.historyForClaim(claim, {
              deadlineAt: request.deadlineAt,
            }),
            provisional: ports.provisional,
            store: ports.store,
          },
          {
            createdFrom: request.overlapFrom,
            createdThrough: claim.scanUpperBound,
            cursor: claim.cursor,
            pageSize: request.pageSize,
            previousCursors: claim.previousCursors,
            providerConnectionId: claim.providerConnectionId,
            settledAt: request.now,
          },
        );

        if (
          (page.pagination === "more" &&
            (page.nextCursor === null ||
              page.nextCursor === claim.cursor ||
              claim.previousCursors.includes(page.nextCursor))) ||
          (page.pagination === "exhausted" && page.nextCursor !== null)
        ) {
          return incompleteAttribution("outbound_attribution_page_invalid");
        }
        if (!page.pageReadyToCommit) {
          return incompleteAttribution(
            "outbound_attribution_evidence_not_durable",
          );
        }
        return Object.freeze({
          nextCursor: page.nextCursor,
          observationsPersisted: 0,
          outcome: "committed",
          pagination: page.pagination,
          watermarkAt:
            page.pagination === "exhausted" ? claim.scanUpperBound : null,
        });
      } catch (error) {
        if (error instanceof OutboundHistoryRateLimitError) {
          const retryAfterMs = error.retryAfterMs;
          return Object.freeze({
            errorCode: "email_endpoint_rate_limited",
            outcome: "rate_limited",
            retryAfterMs:
              retryAfterMs !== null &&
              Number.isSafeInteger(retryAfterMs) &&
              retryAfterMs > 0 &&
              retryAfterMs <= 86_400_000
                ? retryAfterMs
                : null,
          });
        }
        return incompleteAttribution("outbound_attribution_page_failed");
      }
    },
  });
}
