import { describe, expect, it, vi } from "vitest";

import {
  inspectSendingWebhookDeliveryLag,
  type SendingWebhookDelivery,
  type SendingWebhookDeliveryHealthStore,
  type SendingWebhookDeliveryProvider,
  type SendingWebhookSubscriptionRecord,
} from "../../src/index.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const targetUrl = "https://workflows.example.test/api/webhooks/instantly/hook";
const now = new Date("2026-09-10T12:00:00.000Z");
const subscription: SendingWebhookSubscriptionRecord = Object.freeze({
  eventType: "all_events",
  lifecycle: "active",
  providerWebhookId: "22222222-2222-4222-8222-222222222222",
  schemaVersion: 1,
  targetUrl,
});

function delivery(
  overrides: Partial<SendingWebhookDelivery> & Readonly<{ id: string }>,
): SendingWebhookDelivery {
  return Object.freeze({
    createdAt: "2026-09-10T10:00:00.000Z",
    nextRetryAt: null,
    retryCount: 1,
    retryGroupId: null,
    statusCode: 503,
    success: false,
    willRetry: true,
    ...overrides,
  });
}

function harness(
  pages: readonly Awaited<
    ReturnType<SendingWebhookDeliveryProvider["listWebhookDeliveries"]>
  >[],
) {
  const provider: SendingWebhookDeliveryProvider = {
    listWebhookDeliveries: vi.fn(),
  };
  for (const page of pages) {
    vi.mocked(provider.listWebhookDeliveries).mockResolvedValueOnce(page);
  }
  const store: SendingWebhookDeliveryHealthStore = {
    mergeDeliveryLag: vi.fn(async () => "merged" as const),
  };
  const request = {
    context: {
      correlationId: "33333333-3333-4333-8333-333333333333",
      deadline: new Date("2026-09-10T12:03:20.000Z"),
      idempotencyKey: connectionId,
      providerConnectionId: connectionId,
      reconciliationTag: connectionId,
    },
    expectedSubscription: subscription,
    fromDay: "2026-09-09",
    maxPages: 3,
    now: () => now,
    pageSize: 2,
    providerConnectionId: connectionId,
    throughDay: "2026-09-10",
  };
  return { provider, request, store };
}

describe("inspectSendingWebhookDeliveryLag", () => {
  it("marks a continuously failed retry group lagging after sixty minutes", async () => {
    const first = delivery({
      id: "44444444-4444-4444-8444-444444444444",
      retryGroupId: "55555555-5555-4555-8555-555555555555",
    });
    const retry = delivery({
      createdAt: "2026-09-10T11:30:00.000Z",
      id: "66666666-6666-4666-8666-666666666666",
      retryCount: 2,
      retryGroupId: first.retryGroupId,
    });
    const h = harness([
      {
        outcome: "accepted",
        value: { items: [first], nextCursor: "page-2", pagination: "more" },
      },
      {
        outcome: "accepted",
        value: { items: [retry], nextCursor: null, pagination: "exhausted" },
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      deliveryCount: 2,
      lagging: true,
      oldestUnresolvedFailureAt: new Date(first.createdAt),
      outcome: "inspected",
    });
    expect(h.provider.listWebhookDeliveries).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: "page-2", previousCursors: [] }),
      h.request.context,
    );
    expect(h.store.mergeDeliveryLag).toHaveBeenCalledWith({
      checkedAt: now,
      deliveryCount: 2,
      expectedSubscription: subscription,
      lagging: true,
      oldestUnresolvedFailureAt: new Date(first.createdAt),
      providerConnectionId: connectionId,
    });
  });

  it("clears a retry group's open failure only from a later success", async () => {
    const groupId = "55555555-5555-4555-8555-555555555555";
    const h = harness([
      {
        outcome: "accepted",
        value: {
          items: [
            delivery({
              id: "44444444-4444-4444-8444-444444444444",
              retryGroupId: groupId,
            }),
            delivery({
              createdAt: "2026-09-10T11:10:00.000Z",
              id: "66666666-6666-4666-8666-666666666666",
              retryCount: 2,
              retryGroupId: groupId,
              statusCode: 200,
              success: true,
              willRetry: false,
            }),
          ],
          nextCursor: null,
          pagination: "exhausted",
        },
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toMatchObject({
      lagging: false,
      oldestUnresolvedFailureAt: null,
      outcome: "inspected",
    });
  });

  it("does not call a zero-row complete scan healthy or recover content", async () => {
    const h = harness([
      {
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      deliveryCount: 0,
      lagging: false,
      oldestUnresolvedFailureAt: null,
      outcome: "inspected",
    });
    expect(h.store.mergeDeliveryLag).toHaveBeenCalledWith(
      expect.objectContaining({ deliveryCount: 0, lagging: false }),
    );
  });

  it("persists no health result from an incomplete page scan", async () => {
    const h = harness([
      {
        outcome: "accepted",
        value: {
          items: [delivery({ id: "44444444-4444-4444-8444-444444444444" })],
          nextCursor: "page-2",
          pagination: "more",
        },
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        { ...h.request, maxPages: 1 },
      ),
    ).resolves.toEqual({
      errorCode: "webhook_delivery_lag_page_limit",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.store.mergeDeliveryLag).not.toHaveBeenCalled();
  });

  it("rejects duplicate delivery resources without merging health", async () => {
    const duplicate = delivery({
      id: "44444444-4444-4444-8444-444444444444",
    });
    const h = harness([
      {
        outcome: "accepted",
        value: {
          items: [duplicate, duplicate],
          nextCursor: null,
          pagination: "exhausted",
        },
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      errorCode: "webhook_delivery_lag_page_invalid",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.store.mergeDeliveryLag).not.toHaveBeenCalled();
  });

  it("propagates provider rate pressure without merging health", async () => {
    const h = harness([
      {
        errorCode: "provider_http_429",
        kind: "rate_limited",
        outcome: "rejected",
        retryAfterMs: 30_000,
        retryable: true,
      },
    ]);

    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      errorCode: "provider_http_429",
      outcome: "incomplete",
      rateLimited: true,
    });
    expect(h.store.mergeDeliveryLag).not.toHaveBeenCalled();
  });

  it("fails closed without a provider", async () => {
    const h = harness([]);
    await expect(
      inspectSendingWebhookDeliveryLag(
        { provider: null, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      errorCode: "provider_not_configured",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.store.mergeDeliveryLag).not.toHaveBeenCalled();
  });
});
