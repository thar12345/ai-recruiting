import type {
  SendingCampaignResult,
  SendingPage,
  SendingWebhookDelivery,
} from "../sending-campaign-port.ts";
import type { ProviderCallContext } from "../outreach-ports.ts";

import type { SendingWebhookSubscriptionRecord } from "./provider-history.ts";

export const sendingWebhookLagThresholdMs = 60 * 60_000;

export interface SendingWebhookDeliveryProvider {
  readonly listWebhookDeliveries: (
    request: Readonly<{
      cursor: string | null;
      fromDay: string;
      limit: number;
      previousCursors: readonly string[];
      targetUrl: string;
      throughDay: string;
    }>,
    context: ProviderCallContext,
  ) => Promise<SendingCampaignResult<SendingPage<SendingWebhookDelivery>>>;
}

export interface SendingWebhookDeliveryHealthStore {
  /** Path-merge lag keys only; this operation must not write connection status. */
  readonly mergeDeliveryLag: (
    request: Readonly<{
      checkedAt: Date;
      deliveryCount: number;
      expectedSubscription: SendingWebhookSubscriptionRecord;
      lagging: boolean;
      oldestUnresolvedFailureAt: Date | null;
      providerConnectionId: string;
    }>,
  ) => Promise<"conflict" | "merged">;
}

export type SendingWebhookDeliveryLagInspection =
  | Readonly<{
      deliveryCount: number;
      lagging: boolean;
      oldestUnresolvedFailureAt: Date | null;
      outcome: "inspected";
    }>
  | Readonly<{
      errorCode: string;
      outcome: "incomplete";
      rateLimited: boolean;
    }>;

const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;

function dayStart(value: string): number | null {
  if (!dayPattern.test(value)) return null;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) &&
    new Date(parsed).toISOString().slice(0, 10) === value
    ? parsed
    : null;
}

function validTargetUrl(value: string): boolean {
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

function failed<T>(
  result: Exclude<SendingCampaignResult<T>, { outcome: "accepted" }>,
): SendingWebhookDeliveryLagInspection {
  return Object.freeze({
    errorCode:
      result.outcome === "rejected" ? result.errorCode : result.reasonCode,
    outcome: "incomplete",
    rateLimited:
      result.outcome === "rejected" && result.kind === "rate_limited",
  });
}

function validDelivery(
  delivery: SendingWebhookDelivery,
  bounds: Readonly<{ from: number; throughExclusive: number }>,
  now: Date,
): boolean {
  const createdAt = Date.parse(delivery.createdAt);
  const nextRetryAt =
    delivery.nextRetryAt === null ? null : Date.parse(delivery.nextRetryAt);
  return (
    delivery.id.length > 0 &&
    delivery.id.length <= 998 &&
    Number.isFinite(createdAt) &&
    createdAt >= bounds.from &&
    createdAt < bounds.throughExclusive &&
    createdAt <= now.valueOf() &&
    (nextRetryAt === null || Number.isFinite(nextRetryAt)) &&
    Number.isSafeInteger(delivery.retryCount) &&
    delivery.retryCount >= 0 &&
    (!delivery.success ||
      (!delivery.willRetry && delivery.nextRetryAt === null))
  );
}

function oldestOpenFailure(
  deliveries: readonly SendingWebhookDelivery[],
): Date | null {
  const groups = new Map<string, SendingWebhookDelivery[]>();
  for (const delivery of deliveries) {
    const key = delivery.retryGroupId ?? `delivery:${delivery.id}`;
    const group = groups.get(key) ?? [];
    group.push(delivery);
    groups.set(key, group);
  }

  let oldest: Date | null = null;
  for (const group of groups.values()) {
    group.sort(
      (left, right) =>
        Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
        left.id.localeCompare(right.id),
    );
    let openFailure: Date | null = null;
    for (const delivery of group) {
      if (delivery.success) {
        openFailure = null;
      } else if (openFailure === null) {
        openFailure = new Date(delivery.createdAt);
      }
    }
    if (
      openFailure !== null &&
      (oldest === null || openFailure.valueOf() < oldest.valueOf())
    ) {
      oldest = openFailure;
    }
  }
  return oldest;
}

/**
 * Inspect transport lag only. Delivery metadata cannot recreate webhook content,
 * prove complete recovery, or change the provider connection's probe-owned status.
 */
export async function inspectSendingWebhookDeliveryLag(
  ports: Readonly<{
    provider: SendingWebhookDeliveryProvider | null;
    store: SendingWebhookDeliveryHealthStore;
  }>,
  request: Readonly<{
    context: ProviderCallContext;
    expectedSubscription: SendingWebhookSubscriptionRecord;
    fromDay: string;
    maxPages: number;
    now: () => Date;
    pageSize: number;
    providerConnectionId: string;
    throughDay: string;
  }>,
): Promise<SendingWebhookDeliveryLagInspection> {
  if (ports.provider === null) {
    return Object.freeze({
      errorCode: "provider_not_configured",
      outcome: "incomplete",
      rateLimited: false,
    });
  }
  const fromDay = dayStart(request.fromDay);
  const throughDay = dayStart(request.throughDay);
  if (
    !Number.isInteger(request.maxPages) ||
    request.maxPages < 1 ||
    !Number.isInteger(request.pageSize) ||
    request.pageSize < 1 ||
    request.pageSize > 200 ||
    fromDay === null ||
    throughDay === null ||
    fromDay > throughDay ||
    request.context.providerConnectionId !== request.providerConnectionId ||
    !validTargetUrl(request.expectedSubscription.targetUrl) ||
    request.expectedSubscription.providerWebhookId.length < 1
  ) {
    throw new Error("sending_webhook_delivery_lag_invalid_request");
  }
  const deliveryBounds = Object.freeze({
    from: fromDay,
    throughExclusive: throughDay + 24 * 60 * 60_000,
  });

  let cursor: string | null = null;
  const previousCursors: string[] = [];
  const deliveries: SendingWebhookDelivery[] = [];
  const deliveryIds = new Set<string>();
  for (let pageNumber = 0; pageNumber < request.maxPages; pageNumber += 1) {
    const checkedAt = request.now();
    if (request.context.deadline.valueOf() <= checkedAt.valueOf()) {
      return Object.freeze({
        errorCode: "webhook_delivery_lag_deadline_expired",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    const result = await ports.provider.listWebhookDeliveries(
      {
        cursor,
        fromDay: request.fromDay,
        limit: request.pageSize,
        previousCursors,
        targetUrl: request.expectedSubscription.targetUrl,
        throughDay: request.throughDay,
      },
      request.context,
    );
    if (result.outcome !== "accepted") return failed(result);
    const pageObservedAt = request.now();
    const pageIds = result.value.items.map(({ id }) => id);
    if (request.context.deadline.valueOf() <= pageObservedAt.valueOf()) {
      return Object.freeze({
        errorCode: "webhook_delivery_lag_deadline_expired",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    if (
      result.value.items.length > request.pageSize ||
      new Set(pageIds).size !== pageIds.length ||
      result.value.items.some(
        (delivery) =>
          !validDelivery(delivery, deliveryBounds, pageObservedAt) ||
          deliveryIds.has(delivery.id),
      ) ||
      (result.value.pagination === "more" &&
        (result.value.nextCursor === null ||
          result.value.nextCursor === cursor ||
          previousCursors.includes(result.value.nextCursor))) ||
      (result.value.pagination === "exhausted" &&
        result.value.nextCursor !== null)
    ) {
      return Object.freeze({
        errorCode: "webhook_delivery_lag_page_invalid",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    for (const delivery of result.value.items) {
      deliveryIds.add(delivery.id);
      deliveries.push(delivery);
    }
    if (result.value.pagination === "more") {
      if (cursor !== null) previousCursors.push(cursor);
      cursor = result.value.nextCursor;
      continue;
    }

    const settledAt = request.now();
    const oldestUnresolvedFailureAt = oldestOpenFailure(deliveries);
    const lagging =
      oldestUnresolvedFailureAt !== null &&
      settledAt.valueOf() - oldestUnresolvedFailureAt.valueOf() >=
        sendingWebhookLagThresholdMs;
    const merged = await ports.store.mergeDeliveryLag({
      checkedAt: settledAt,
      deliveryCount: deliveries.length,
      expectedSubscription: request.expectedSubscription,
      lagging,
      oldestUnresolvedFailureAt,
      providerConnectionId: request.providerConnectionId,
    });
    if (merged === "conflict") {
      return Object.freeze({
        errorCode: "webhook_delivery_lag_merge_conflict",
        outcome: "incomplete",
        rateLimited: false,
      });
    }
    return Object.freeze({
      deliveryCount: deliveries.length,
      lagging,
      oldestUnresolvedFailureAt,
      outcome: "inspected",
    });
  }
  return Object.freeze({
    errorCode: "webhook_delivery_lag_page_limit",
    outcome: "incomplete",
    rateLimited: false,
  });
}
