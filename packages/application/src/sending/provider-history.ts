import type {
  SendingCampaignResult,
  SendingMailObservation,
  SendingMailPageRequest,
  SendingPage,
  SendingWebhookSnapshot,
} from "../sending-campaign-port.ts";
import type { ProviderCallContext } from "../outreach-ports.ts";
import type { ProviderCallOutcome } from "../outreach-ports.ts";
import type { OperatorAlertPort } from "../operator-alerts.ts";
import {
  executeProviderEffect,
  type ProviderIdempotencyPort,
} from "../provider-effects.ts";
import {
  deriveEffectSubject,
  provenaEffectSubjectNamespace,
  type ProviderEffectIdentity,
  type ProviderReconciliationOutcome,
} from "@provena/domain";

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
  /**
   * Persist and deduplicate the complete page atomically before returning.
   * Outbound pages also reduce matched stable-ID sends through the send fact
   * writer. Uncertain webhook associations stay pending for full-copy attribution.
   */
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
 * contract. Outbound pages advance only after atomic observation reduction or
 * durable unresolved staging; observation persistence alone is insufficient.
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

export interface SendingWebhookMutationProvider extends SendingWebhookSubscriptionProvider {
  readonly createWebhook: (
    input: Readonly<{
      bearerSecret: string;
      campaignId: null;
      targetUrl: string;
    }>,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
  readonly resumeWebhook: (
    id: string,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingWebhookSnapshot>>;
}

export type SendingWebhookConnectionCandidate = Readonly<{
  providerConnectionId: string;
  publicId: string;
  /** Present only after a human completed the exact open resume task. */
  resumeTransitionId: string | null;
}>;

export interface SendingWebhookRecoveryStore extends SendingWebhookSubscriptionStore {
  readonly listConnections: (
    limit: number,
  ) => Promise<readonly SendingWebhookConnectionCandidate[]>;
  readonly completeResume: (
    request: Readonly<{
      expected: SendingWebhookSubscriptionRecord;
      providerConnectionId: string;
      resumeTransitionId: string;
    }>,
  ) => Promise<"completed" | "conflict">;
}

export type EnsureSendingWebhookSubscriptionResult = Readonly<{
  outcome: "active" | "action_required" | "incomplete" | "mutated" | "retry";
  reasonCode: string | null;
}>;

export const instantlyWebhookCreateEffectName = "instantly_webhook_create";
export const instantlyWebhookResumeEffectName = "instantly_webhook_resume";
const webhookEffectLeaseSeconds = 300;
const webhookProviderDeadlineMs = 30_000;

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

function webhookContext(
  request: Readonly<{
    correlationId: string;
    now: Date;
    providerConnectionId: string;
  }>,
  identity: ProviderEffectIdentity,
): ProviderCallContext {
  return Object.freeze({
    correlationId: request.correlationId,
    deadline: new Date(request.now.valueOf() + webhookProviderDeadlineMs),
    idempotencyKey: identity.idempotencyKey,
    providerConnectionId: request.providerConnectionId,
    reconciliationTag: identity.reconciliationTag,
  });
}

function mutationOutcome(
  result: SendingCampaignResult<SendingWebhookSnapshot>,
  expected: Readonly<{
    id?: string;
    lifecycle?: "active";
    targetUrl: string;
  }>,
): ProviderCallOutcome {
  if (result.outcome === "rejected" || result.outcome === "ambiguous") {
    return result;
  }
  if (result.outcome === "not_dispatched") {
    return Object.freeze({
      errorCode: controlledReason(result.reasonCode),
      kind: "transient",
      outcome: "rejected",
      retryable: true,
    });
  }
  const value = result.value;
  if (
    (expected.id !== undefined && value.id !== expected.id) ||
    value.targetUrl !== expected.targetUrl ||
    value.campaignId !== null ||
    value.eventType !== "all_events" ||
    (expected.lifecycle !== undefined && value.lifecycle !== expected.lifecycle)
  ) {
    return Object.freeze({
      errorCode: "subscription_response_mismatch",
      kind: "permanent",
      outcome: "rejected",
      retryable: false,
    });
  }
  return Object.freeze({ externalId: value.id, outcome: "accepted" });
}

async function reconcileExactWebhook(
  provider: SendingWebhookSubscriptionProvider,
  request: Readonly<{
    context: ProviderCallContext;
    maxPages: number;
    pageSize: number;
    observedAt: Date;
    targetUrl: string;
  }>,
): Promise<ProviderReconciliationOutcome> {
  let cursor: string | null = null;
  const previousCursors: string[] = [];
  const matches: SendingWebhookSnapshot[] = [];
  for (let page = 0; page < request.maxPages; page += 1) {
    const result = await provider.listWebhooks(
      {
        campaignId: null,
        cursor,
        limit: request.pageSize,
        previousCursors,
      },
      request.context,
    );
    if (result.outcome !== "accepted") {
      return Object.freeze({
        reasonCode:
          result.outcome === "rejected" ? result.errorCode : result.reasonCode,
        state: "indeterminate",
      });
    }
    const pageValue = result.value;
    if (
      pageValue.items.length > request.pageSize ||
      (pageValue.pagination === "more" &&
        (pageValue.nextCursor === null ||
          pageValue.nextCursor === cursor ||
          previousCursors.includes(pageValue.nextCursor))) ||
      (pageValue.pagination === "exhausted" && pageValue.nextCursor !== null)
    ) {
      return Object.freeze({
        reasonCode: "subscription_pagination_invalid",
        state: "indeterminate",
      });
    }
    matches.push(
      ...pageValue.items.filter((item) => item.targetUrl === request.targetUrl),
    );
    if (matches.length > 1) {
      return Object.freeze({
        reasonCode: "subscription_ambiguous",
        state: "indeterminate",
      });
    }
    if (pageValue.pagination === "exhausted") {
      const match = matches[0];
      return match !== undefined &&
        match.campaignId === null &&
        match.eventType === "all_events"
        ? Object.freeze({
            externalId: match.id,
            observedAt: request.observedAt,
            state: "confirmed",
          })
        : match === undefined
          ? Object.freeze({ observedAt: request.observedAt, state: "absent" })
          : Object.freeze({
              reasonCode: "subscription_conflict",
              state: "indeterminate",
            });
    }
    if (cursor !== null) previousCursors.push(cursor);
    cursor = pageValue.nextCursor;
  }
  return Object.freeze({
    reasonCode: "subscription_scan_page_limit",
    state: "indeterminate",
  });
}

function controlledReason(value: string): string {
  return /^[a-z0-9][a-z0-9_]{0,63}$/u.test(value)
    ? value
    : "subscription_provider_failure";
}

async function raiseSubscriptionTask(
  alerts: OperatorAlertPort,
  request: Readonly<{
    providerConnectionId: string;
    reasonCode: string;
  }>,
): Promise<void> {
  await alerts.raise({
    dedupeKey: `sending_webhook:${request.reasonCode}:${request.providerConnectionId}`,
    reasonCode: controlledReason(request.reasonCode),
    subjectId: request.providerConnectionId,
    subjectType: "provider_connection",
    type: "provider_failure",
  });
}

/**
 * Ensure one workspace webhook without turning absence after adoption into a
 * second create. Initial create is keyed by the connection. Resume is keyed by
 * the completed operator task, so merely observing `disabled` can never call
 * the provider. Generic effect takeover always reconciles before another call.
 */
export async function ensureSendingWebhookSubscription(
  ports: Readonly<{
    alerts: OperatorAlertPort;
    idempotency: ProviderIdempotencyPort;
    provider: SendingWebhookMutationProvider | null;
    store: SendingWebhookRecoveryStore;
  }>,
  request: Readonly<{
    bearerSecret: string | null;
    candidate: SendingWebhookConnectionCandidate;
    correlationId: string;
    maxPages: number;
    now: Date;
    pageSize: number;
    targetUrl: string;
  }>,
): Promise<EnsureSendingWebhookSubscriptionResult> {
  if (ports.provider === null || request.bearerSecret === null) {
    return Object.freeze({
      outcome: "incomplete",
      reasonCode: "provider_not_configured",
    });
  }
  const baseContext: ProviderCallContext = Object.freeze({
    correlationId: request.correlationId,
    deadline: new Date(request.now.valueOf() + webhookProviderDeadlineMs),
    idempotencyKey: request.correlationId,
    providerConnectionId: request.candidate.providerConnectionId,
    reconciliationTag: request.correlationId,
  });
  const inspection = await inspectSendingWebhookSubscription(
    { provider: ports.provider, store: ports.store },
    {
      context: baseContext,
      maxPages: request.maxPages,
      now: () => request.now,
      pageSize: request.pageSize,
      providerConnectionId: request.candidate.providerConnectionId,
      targetUrl: request.targetUrl,
    },
  );
  if (inspection.outcome === "verified" || inspection.outcome === "adopted") {
    if (
      inspection.outcome === "verified" &&
      request.candidate.resumeTransitionId !== null
    ) {
      const current = await ports.store.load(
        request.candidate.providerConnectionId,
      );
      if (
        current === null ||
        current.lifecycle !== "active" ||
        (await ports.store.completeResume({
          expected: current,
          providerConnectionId: request.candidate.providerConnectionId,
          resumeTransitionId: request.candidate.resumeTransitionId,
        })) !== "completed"
      ) {
        await raiseSubscriptionTask(ports.alerts, {
          providerConnectionId: request.candidate.providerConnectionId,
          reasonCode: "subscription_conflict",
        });
        return Object.freeze({
          outcome: "action_required",
          reasonCode: "subscription_conflict",
        });
      }
    }
    return Object.freeze({ outcome: "active", reasonCode: null });
  }
  if (inspection.outcome === "incomplete") {
    return Object.freeze({
      outcome: "incomplete",
      reasonCode: controlledReason(inspection.errorCode),
    });
  }
  if (inspection.outcome !== "action_required") {
    return Object.freeze({ outcome: "active", reasonCode: null });
  }
  const reason = inspection.reason;
  if (
    reason === "missing" ||
    reason === "subscription_ambiguous" ||
    reason === "subscription_conflict" ||
    reason === "subscription_status_unknown"
  ) {
    await raiseSubscriptionTask(ports.alerts, {
      providerConnectionId: request.candidate.providerConnectionId,
      reasonCode: reason,
    });
    return Object.freeze({ outcome: "action_required", reasonCode: reason });
  }

  const isCreate = reason === "create_required";
  const subjectId = isCreate
    ? request.candidate.providerConnectionId
    : request.candidate.resumeTransitionId;
  if (subjectId === null) {
    await raiseSubscriptionTask(ports.alerts, {
      providerConnectionId: request.candidate.providerConnectionId,
      reasonCode: "resume_required",
    });
    return Object.freeze({
      outcome: "action_required",
      reasonCode: "resume_required",
    });
  }
  const effectName = isCreate
    ? instantlyWebhookCreateEffectName
    : instantlyWebhookResumeEffectName;
  const resumeSubscription = isCreate
    ? null
    : await ports.store.load(request.candidate.providerConnectionId);
  if (!isCreate && resumeSubscription === null) {
    return Object.freeze({
      outcome: "action_required",
      reasonCode: "subscription_conflict",
    });
  }
  const effect = await executeProviderEffect(
    { idempotency: ports.idempotency },
    {
      fingerprint: { effectName, provider: "instantly", subjectId },
      requestFingerprintToken: deriveEffectSubject(
        provenaEffectSubjectNamespace,
        ["instantly_webhook_target_v1", request.targetUrl],
      ),
      perform: async (identity) => {
        const context = webhookContext(
          {
            correlationId: request.correlationId,
            now: request.now,
            providerConnectionId: request.candidate.providerConnectionId,
          },
          identity,
        );
        return isCreate
          ? mutationOutcome(
              await ports.provider!.createWebhook(
                {
                  bearerSecret: request.bearerSecret!,
                  campaignId: null,
                  targetUrl: request.targetUrl,
                },
                context,
              ),
              { targetUrl: request.targetUrl },
            )
          : mutationOutcome(
              await ports.provider!.resumeWebhook(
                resumeSubscription!.providerWebhookId,
                context,
              ),
              {
                id: resumeSubscription!.providerWebhookId,
                lifecycle: "active",
                targetUrl: request.targetUrl,
              },
            );
      },
      reconcile: async (identity) =>
        isCreate
          ? reconcileExactWebhook(ports.provider!, {
              context: webhookContext(
                {
                  correlationId: request.correlationId,
                  now: request.now,
                  providerConnectionId: request.candidate.providerConnectionId,
                },
                identity,
              ),
              maxPages: request.maxPages,
              observedAt: request.now,
              pageSize: request.pageSize,
              targetUrl: request.targetUrl,
            })
          : (async (): Promise<ProviderReconciliationOutcome> => {
              const observed = await ports.provider!.readWebhook(
                resumeSubscription!.providerWebhookId,
                webhookContext(
                  {
                    correlationId: request.correlationId,
                    now: request.now,
                    providerConnectionId:
                      request.candidate.providerConnectionId,
                  },
                  identity,
                ),
              );
              if (observed.outcome !== "accepted") {
                return Object.freeze({
                  reasonCode: controlledReason(
                    observed.outcome === "rejected"
                      ? observed.errorCode
                      : observed.reasonCode,
                  ),
                  state: "indeterminate",
                });
              }
              if (
                observed.value.id !== resumeSubscription!.providerWebhookId ||
                observed.value.targetUrl !== request.targetUrl ||
                observed.value.campaignId !== null ||
                observed.value.eventType !== "all_events"
              ) {
                return Object.freeze({
                  reasonCode: "subscription_conflict",
                  state: "indeterminate",
                });
              }
              return observed.value.lifecycle === "active"
                ? Object.freeze({
                    externalId: observed.value.id,
                    observedAt: request.now,
                    state: "confirmed",
                  })
                : observed.value.lifecycle === "disabled"
                  ? Object.freeze({ observedAt: request.now, state: "absent" })
                  : Object.freeze({
                      reasonCode: "subscription_status_unknown",
                      state: "indeterminate",
                    });
            })(),
      resourceType: "webhook",
    },
    { leaseSeconds: webhookEffectLeaseSeconds, now: request.now },
  );
  if (effect.outcome !== "accepted" && effect.outcome !== "confirmed") {
    const reasonCode =
      effect.outcome === "failed"
        ? controlledReason(effect.errorCode)
        : effect.outcome === "ambiguous"
          ? controlledReason(effect.reasonCode)
          : effect.outcome === "blocked"
            ? effect.reason
            : effect.outcome;
    if (
      effect.outcome === "ambiguous" ||
      effect.outcome === "blocked" ||
      (effect.outcome === "failed" && !effect.retryable)
    ) {
      await raiseSubscriptionTask(ports.alerts, {
        providerConnectionId: request.candidate.providerConnectionId,
        reasonCode,
      });
      return Object.freeze({ outcome: "action_required", reasonCode });
    }
    return Object.freeze({ outcome: "retry", reasonCode });
  }
  const providerWebhookId = effect.externalId;
  if (providerWebhookId === null) {
    return Object.freeze({
      outcome: "incomplete",
      reasonCode: "subscription_identity_missing",
    });
  }
  const read = await ports.provider.readWebhook(providerWebhookId, baseContext);
  if (read.outcome !== "accepted") {
    return Object.freeze({
      outcome: "retry",
      reasonCode: controlledReason(
        read.outcome === "rejected" ? read.errorCode : read.reasonCode,
      ),
    });
  }
  const snapshot = read.value;
  if (
    snapshot.id !== providerWebhookId ||
    snapshot.targetUrl !== request.targetUrl ||
    snapshot.campaignId !== null ||
    snapshot.eventType !== "all_events" ||
    (!isCreate && snapshot.lifecycle !== "active")
  ) {
    await raiseSubscriptionTask(ports.alerts, {
      providerConnectionId: request.candidate.providerConnectionId,
      reasonCode: "subscription_conflict",
    });
    return Object.freeze({
      outcome: "action_required",
      reasonCode: "subscription_conflict",
    });
  }
  const stored = await ports.store.load(request.candidate.providerConnectionId);
  const persisted =
    stored === null
      ? await ports.store.adopt({
          providerConnectionId: request.candidate.providerConnectionId,
          subscription: {
            eventType: "all_events",
            lifecycle: snapshot.lifecycle,
            providerWebhookId,
            schemaVersion: 1,
            targetUrl: request.targetUrl,
          },
        })
      : request.candidate.resumeTransitionId === null
        ? "conflict"
        : await ports.store.completeResume({
            expected: stored,
            providerConnectionId: request.candidate.providerConnectionId,
            resumeTransitionId: request.candidate.resumeTransitionId,
          });
  if (persisted === "conflict") {
    await raiseSubscriptionTask(ports.alerts, {
      providerConnectionId: request.candidate.providerConnectionId,
      reasonCode: "subscription_conflict",
    });
    return Object.freeze({
      outcome: "action_required",
      reasonCode: "subscription_conflict",
    });
  }
  if (snapshot.lifecycle !== "active") {
    const reasonCode =
      snapshot.lifecycle === "disabled"
        ? "resume_required"
        : "subscription_status_unknown";
    await raiseSubscriptionTask(ports.alerts, {
      providerConnectionId: request.candidate.providerConnectionId,
      reasonCode,
    });
    return Object.freeze({ outcome: "action_required", reasonCode });
  }
  return Object.freeze({ outcome: "mutated", reasonCode: null });
}
