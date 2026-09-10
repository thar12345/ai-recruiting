import type {
  SendingCampaignResult,
  SendingMailObservation,
  SendingMailPageRequest,
  SendingPage,
  SendingWebhookSnapshot,
} from "../sending-campaign-port.ts";
import type { ProviderCallContext } from "../outreach-ports.ts";

import type {
  SendingHistoryPageProcessor,
  SendingHistoryPageResult,
  SendingHistoryResourceClaim,
} from "./reconcile-history.ts";

type MailDirection = "inbound" | "outbound";

export interface SendingMailHistoryProvider {
  readonly fetchInboundPage: (
    request: SendingMailPageRequest,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingPage<SendingMailObservation>>>;
  readonly fetchOutboundPage: (
    request: SendingMailPageRequest,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingPage<SendingMailObservation>>>;
}

export interface SendingMailHistoryStore {
  /** Persist and deduplicate the complete page atomically before returning. */
  readonly commitPage: (
    request: Readonly<{
      claim: SendingHistoryResourceClaim;
      direction: MailDirection;
      observations: readonly SendingMailObservation[];
      observedAt: Date;
    }>,
  ) => Promise<Readonly<{ observationsPersisted: number }>>;
}

export interface SendingInboundHistoryReducer {
  readonly reduce: (
    request: Readonly<{
      claim: SendingHistoryResourceClaim;
      observation: SendingMailObservation;
      observedAt: Date;
    }>,
  ) => Promise<
    | Readonly<{
        observationPersisted: boolean;
        outcome: "applied" | "durably_unresolved";
      }>
    | Readonly<{ errorCode: string; outcome: "incomplete" | "rejected" }>
  >;
}

function incomplete(errorCode: string): SendingHistoryPageResult {
  return Object.freeze({ errorCode, outcome: "incomplete" });
}

function providerFailure<T>(
  result: Exclude<SendingCampaignResult<T>, { outcome: "accepted" }>,
): SendingHistoryPageResult {
  if (result.outcome === "rejected" && result.kind === "rate_limited") {
    const retryAfterMs = result.retryAfterMs;
    return Object.freeze({
      errorCode: "email_endpoint_rate_limited",
      outcome: "rate_limited",
      retryAfterMs:
        typeof retryAfterMs === "number" &&
        Number.isSafeInteger(retryAfterMs) &&
        retryAfterMs > 0 &&
        retryAfterMs <= 86_400_000
          ? retryAfterMs
          : null,
    });
  }
  return incomplete(
    result.outcome === "rejected" ? result.errorCode : result.reasonCode,
  );
}

function validObservation(
  item: SendingMailObservation,
  claim: SendingHistoryResourceClaim,
  direction: MailDirection,
  overlapFrom: Date,
): boolean {
  const createdAt = Date.parse(item.createdAt);
  return (
    item.direction === direction &&
    item.mailboxEmail.trim().toLowerCase() ===
      claim.mailboxEmail.trim().toLowerCase() &&
    (item.campaignId === null ||
      item.campaignId === claim.providerCampaignId) &&
    Number.isFinite(createdAt) &&
    createdAt >= overlapFrom.valueOf() &&
    createdAt <= claim.scanUpperBound.valueOf()
  );
}

/**
 * Adapt one reviewed Instantly email-page capability to the fair reconciliation
 * contract. Outbound pages advance only after atomic observation persistence.
 * Inbound pages advance only after every item is applied or durably classified
 * unresolved; recording an observation by itself is deliberately insufficient.
 */
export function createSendingMailHistoryPageProcessor(
  provider: SendingMailHistoryProvider,
  store: SendingMailHistoryStore,
  direction: MailDirection,
  inboundReducer: SendingInboundHistoryReducer | null = null,
): SendingHistoryPageProcessor {
  const fetch =
    direction === "inbound"
      ? provider.fetchInboundPage
      : provider.fetchOutboundPage;
  return Object.freeze({
    async processPage(
      claim: SendingHistoryResourceClaim,
      request: Parameters<SendingHistoryPageProcessor["processPage"]>[1],
    ) {
      if (
        claim.kind !== direction ||
        !Number.isFinite(claim.scanLowerBound.valueOf()) ||
        !Number.isFinite(claim.scanUpperBound.valueOf()) ||
        claim.scanLowerBound.valueOf() > claim.scanUpperBound.valueOf() ||
        request.overlapFrom.valueOf() !== claim.scanLowerBound.valueOf() ||
        (claim.cursor !== null && claim.previousCursors.includes(claim.cursor))
      ) {
        return incomplete("history_page_scope_invalid");
      }
      if (request.deadlineAt.valueOf() <= request.now.valueOf()) {
        return incomplete("history_page_deadline_expired");
      }
      const context: ProviderCallContext = Object.freeze({
        correlationId: claim.cursorId,
        deadline: request.deadlineAt,
        idempotencyKey: claim.cursorId,
        providerConnectionId: claim.providerConnectionId,
        reconciliationTag: claim.cursorId,
      });
      const result = await fetch(
        {
          campaignId: claim.providerCampaignId,
          createdFrom: request.overlapFrom.toISOString(),
          createdThrough: claim.scanUpperBound.toISOString(),
          cursor: claim.cursor,
          limit: request.pageSize,
          mailboxEmail: claim.mailboxEmail,
          previousCursors: claim.previousCursors,
        },
        context,
      );
      if (result.outcome !== "accepted") {
        return providerFailure(result);
      }
      const page = result.value;
      if (
        page.items.length > request.pageSize ||
        new Set(page.items.map(({ id }) => id)).size !== page.items.length ||
        page.items.some(
          (item) =>
            !validObservation(item, claim, direction, request.overlapFrom),
        ) ||
        (page.pagination === "more" &&
          (page.nextCursor === null ||
            page.nextCursor === claim.cursor ||
            claim.previousCursors.includes(page.nextCursor))) ||
        (page.pagination === "exhausted" && page.nextCursor !== null)
      ) {
        return incomplete("history_page_invalid");
      }
      try {
        if (direction === "inbound") {
          if (inboundReducer === null) {
            return incomplete("history_inbound_reducer_unavailable");
          }
          let observationsPersisted = 0;
          for (const observation of page.items) {
            const reduced = await inboundReducer.reduce({
              claim,
              observation,
              observedAt: request.now,
            });
            if ("errorCode" in reduced) {
              return incomplete(reduced.errorCode);
            }
            if (reduced.observationPersisted) observationsPersisted += 1;
          }
          return Object.freeze({
            nextCursor: page.nextCursor,
            observationsPersisted,
            outcome: "committed" as const,
            pagination: page.pagination,
            watermarkAt:
              page.pagination === "exhausted" ? claim.scanUpperBound : null,
          });
        }
        const committed = await store.commitPage({
          claim,
          direction,
          observations: page.items,
          observedAt: request.now,
        });
        if (
          !Number.isSafeInteger(committed.observationsPersisted) ||
          committed.observationsPersisted < 0 ||
          committed.observationsPersisted > page.items.length
        ) {
          return incomplete("history_page_persist_result_invalid");
        }
        return Object.freeze({
          nextCursor: page.nextCursor,
          observationsPersisted: committed.observationsPersisted,
          outcome: "committed",
          pagination: page.pagination,
          watermarkAt:
            page.pagination === "exhausted" ? claim.scanUpperBound : null,
        });
      } catch {
        return incomplete("history_page_persist_failed");
      }
    },
  });
}

export type SendingWebhookSubscriptionRecord = Readonly<{
  eventType: "all_events";
  lifecycle: "active" | "disabled" | "unknown";
  providerWebhookId: string;
  schemaVersion: 1;
  targetUrl: string;
}>;

export interface SendingWebhookSubscriptionStore {
  readonly adopt: (
    request: Readonly<{
      providerConnectionId: string;
      subscription: SendingWebhookSubscriptionRecord;
    }>,
  ) => Promise<"adopted" | "conflict">;
  readonly load: (
    providerConnectionId: string,
  ) => Promise<SendingWebhookSubscriptionRecord | null>;
  /** Compare the stored identity and path-merge only its freshly read lifecycle. */
  readonly refreshLifecycle: (
    request: Readonly<{
      expected: SendingWebhookSubscriptionRecord;
      lifecycle: SendingWebhookSubscriptionRecord["lifecycle"];
      providerConnectionId: string;
    }>,
  ) => Promise<"conflict" | "refreshed">;
}

export interface SendingWebhookSubscriptionProvider {
  readonly listWebhooks: (
    request: Readonly<{
      campaignId: string | null;
      cursor: string | null;
      limit: number;
      previousCursors: readonly string[];
    }>,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingPage<SendingWebhookSnapshot>>>;
  readonly readWebhook: (
    id: string,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
}

export type SendingWebhookSubscriptionInspection =
  | Readonly<{ outcome: "adopted" | "verified" }>
  | Readonly<{
      outcome: "action_required";
      reason:
        | "create_required"
        | "missing"
        | "resume_required"
        | "subscription_ambiguous"
        | "subscription_conflict"
        | "subscription_status_unknown";
    }>
  | Readonly<{
      errorCode: string;
      outcome: "incomplete";
      rateLimited: boolean;
    }>;

function validWebhookTargetUrl(value: string): boolean {
  if (value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.username === "" &&
      url.password === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

export async function inspectSendingWebhookSubscription(
  ports: Readonly<{
    provider: SendingWebhookSubscriptionProvider | null;
    store: SendingWebhookSubscriptionStore;
  }>,
  request: Readonly<{
    context: ProviderCallContext;
    maxPages: number;
    now: () => Date;
    pageSize: number;
    providerConnectionId: string;
    targetUrl: string;
  }>,
): Promise<SendingWebhookSubscriptionInspection> {
  if (ports.provider === null) {
    return Object.freeze({
      errorCode: "provider_not_configured",
      outcome: "incomplete",
      rateLimited: false,
    });
  }
  if (
    !Number.isInteger(request.maxPages) ||
    request.maxPages < 1 ||
    !Number.isInteger(request.pageSize) ||
    request.pageSize < 1 ||
    request.pageSize > 100
  ) {
    throw new Error("sending_subscription_invalid_bounds");
  }
  if (
    request.context.providerConnectionId !== request.providerConnectionId ||
    !Number.isFinite(request.context.deadline.valueOf()) ||
    !validWebhookTargetUrl(request.targetUrl)
  ) {
    throw new Error("sending_subscription_invalid_scope");
  }
  const failed = <T>(
    result: Exclude<SendingCampaignResult<T>, { outcome: "accepted" }>,
  ): SendingWebhookSubscriptionInspection =>
    Object.freeze({
      errorCode:
        result.outcome === "rejected" ? result.errorCode : result.reasonCode,
      outcome: "incomplete",
      rateLimited:
        result.outcome === "rejected" && result.kind === "rate_limited",
    });
  if (request.context.deadline.valueOf() <= request.now().valueOf()) {
    return Object.freeze({
      errorCode: "subscription_deadline_expired",
      outcome: "incomplete",
      rateLimited: false,
    });
  }
  const stored = await ports.store.load(request.providerConnectionId);
  if (stored !== null) {
    if (stored.targetUrl !== request.targetUrl) {
      return Object.freeze({
        outcome: "action_required",
        reason: "subscription_conflict",
      });
    }
    const result = await ports.provider.readWebhook(
      stored.providerWebhookId,
      request.context,
    );
    if (result.outcome !== "accepted") {
      if (
        result.outcome === "rejected" &&
        result.errorCode === "provider_http_404"
      ) {
        return Object.freeze({ outcome: "action_required", reason: "missing" });
      }
      return failed(result);
    }
    if (
      result.value.id !== stored.providerWebhookId ||
      result.value.targetUrl !== request.targetUrl ||
      result.value.campaignId !== null ||
      result.value.eventType !== "all_events"
    ) {
      return Object.freeze({
        outcome: "action_required",
        reason: "subscription_conflict",
      });
    }
    const lifecycle = result.value.lifecycle;
    if (lifecycle !== stored.lifecycle) {
      let refreshed: "conflict" | "refreshed";
      try {
        refreshed = await ports.store.refreshLifecycle({
          expected: stored,
          lifecycle,
          providerConnectionId: request.providerConnectionId,
        });
      } catch {
        return Object.freeze({
          errorCode: "subscription_lifecycle_persist_failed",
          outcome: "incomplete",
          rateLimited: false,
        });
      }
      if (refreshed === "conflict") {
        return Object.freeze({
          outcome: "action_required",
          reason: "subscription_conflict",
        });
      }
    }
    return lifecycle === "active"
      ? Object.freeze({ outcome: "verified" })
      : Object.freeze({
          outcome: "action_required",
          reason:
            lifecycle === "disabled"
              ? "resume_required"
              : "subscription_status_unknown",
        });
  }

  let cursor: string | null = null;
  const previousCursors: string[] = [];
  const matching: SendingWebhookSnapshot[] = [];
  for (let pageNumber = 0; pageNumber < request.maxPages; pageNumber += 1) {
    if (request.context.deadline.valueOf() <= request.now().valueOf()) {
      return Object.freeze({
        errorCode: "subscription_deadline_expired",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    const result = await ports.provider.listWebhooks(
      {
        campaignId: null,
        cursor,
        limit: request.pageSize,
        previousCursors,
      },
      request.context,
    );
    if (result.outcome !== "accepted") return failed(result);
    if (
      result.value.items.length > request.pageSize ||
      new Set(result.value.items.map(({ id }) => id)).size !==
        result.value.items.length ||
      (result.value.pagination === "more" &&
        (result.value.nextCursor === null ||
          result.value.nextCursor === cursor ||
          previousCursors.includes(result.value.nextCursor))) ||
      (result.value.pagination === "exhausted" &&
        result.value.nextCursor !== null)
    ) {
      return Object.freeze({
        errorCode: "subscription_pagination_invalid",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    matching.push(
      ...result.value.items.filter(
        ({ targetUrl }) => targetUrl === request.targetUrl,
      ),
    );
    if (matching.length > 1) {
      return Object.freeze({
        outcome: "action_required",
        reason: "subscription_ambiguous",
      });
    }
    if (result.value.pagination === "exhausted") {
      if (matching.length === 0) {
        return Object.freeze({
          outcome: "action_required",
          reason: "create_required",
        });
      }
      const candidate = matching[0]!;
      if (
        candidate.campaignId !== null ||
        candidate.eventType !== "all_events"
      ) {
        return Object.freeze({
          outcome: "action_required",
          reason: "subscription_conflict",
        });
      }
      const adopted = await ports.store.adopt({
        providerConnectionId: request.providerConnectionId,
        subscription: Object.freeze({
          eventType: "all_events",
          lifecycle: candidate.lifecycle,
          providerWebhookId: candidate.id,
          schemaVersion: 1,
          targetUrl: candidate.targetUrl,
        }),
      });
      if (adopted !== "adopted") {
        return Object.freeze({
          outcome: "action_required",
          reason: "subscription_conflict",
        });
      }
      return candidate.lifecycle === "active"
        ? Object.freeze({ outcome: "adopted" })
        : Object.freeze({
            outcome: "action_required",
            reason:
              candidate.lifecycle === "disabled"
                ? "resume_required"
                : "subscription_status_unknown",
          });
    }
    if (cursor !== null) previousCursors.push(cursor);
    cursor = result.value.nextCursor!;
  }
  return Object.freeze({
    errorCode: "subscription_scan_page_limit",
    outcome: "incomplete",
    rateLimited: false,
  });
}
