import { describe, expect, it, vi } from "vitest";

import { createSendingWebhookStateRepository } from "../src/sending-webhook-state-repository.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const publicId = "22222222-2222-4222-8222-222222222222";
const transitionId = "33333333-3333-4333-8333-333333333333";
const checkedAt = new Date("2026-09-10T12:00:00.000Z");
const subscription = Object.freeze({
  eventType: "all_events" as const,
  lifecycle: "active" as const,
  providerWebhookId: "webhook-1",
  schemaVersion: 1 as const,
  targetUrl: "https://workflows.example.test/api/webhooks/instantly/public-id",
});

describe("sending webhook state repository", () => {
  it("loads routing identity and consumes only an exact resume transition", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([
        {
          providerConnectionId: connectionId,
          publicId,
          resumeTransitionId: transitionId,
        },
      ])
      .mockResolvedValueOnce([{ outcome: "completed" }]);
    const repository = createSendingWebhookStateRepository(
      execute,
      undefined,
      () => checkedAt,
    );
    await expect(repository.listConnections(100)).resolves.toEqual([
      {
        providerConnectionId: connectionId,
        publicId,
        resumeTransitionId: transitionId,
      },
    ]);
    await expect(
      repository.completeResume({
        expected: { ...subscription, lifecycle: "disabled" },
        providerConnectionId: connectionId,
        resumeTransitionId: transitionId,
      }),
    ).resolves.toBe("completed");
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      connectionId,
      transitionId,
      "webhook-1",
      subscription.targetUrl,
      checkedAt,
    ]);
  });

  it("loads and adopts the exact subscription contract", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([{ outcome: "adopted" }])
      .mockResolvedValueOnce([{ result: { outcome: "loaded", subscription } }]);
    const repository = createSendingWebhookStateRepository(
      execute,
      undefined,
      () => checkedAt,
    );

    await expect(
      repository.adopt({ providerConnectionId: connectionId, subscription }),
    ).resolves.toBe("adopted");
    await expect(repository.load(connectionId)).resolves.toEqual(subscription);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      connectionId,
      "webhook-1",
      subscription.targetUrl,
      "active",
      checkedAt,
    ]);
  });

  it("maps a missing connection to fail-closed adoption conflict", async () => {
    const execute = vi.fn().mockResolvedValue([{ outcome: "not_found" }]);
    await expect(
      createSendingWebhookStateRepository(execute).adopt({
        providerConnectionId: connectionId,
        subscription,
      }),
    ).resolves.toBe("conflict");
  });

  it("compare-and-merges lifecycle and lag against the same identity", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([{ outcome: "refreshed" }])
      .mockResolvedValueOnce([{ outcome: "merged" }])
      .mockResolvedValueOnce([{ outcome: "merged" }]);
    const repository = createSendingWebhookStateRepository(
      execute,
      undefined,
      () => checkedAt,
    );
    await expect(
      repository.refreshLifecycle({
        expected: subscription,
        lifecycle: "disabled",
        providerConnectionId: connectionId,
      }),
    ).resolves.toBe("refreshed");
    await expect(
      repository.mergeDeliveryLag({
        checkedAt,
        deliveryCount: 3,
        expectedSubscription: subscription,
        lagging: true,
        oldestUnresolvedFailureAt: new Date("2026-09-10T10:00:00.000Z"),
        providerConnectionId: connectionId,
      }),
    ).resolves.toBe("merged");
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      connectionId,
      "webhook-1",
      subscription.targetUrl,
      "active",
      true,
      3,
      new Date("2026-09-10T10:00:00.000Z"),
      checkedAt,
    ]);
    await expect(
      repository.mergeDeliveryLag({
        checkedAt: new Date("2026-09-10T12:05:00.000Z"),
        deliveryCount: 0,
        expectedSubscription: subscription,
        lagging: false,
        oldestUnresolvedFailureAt: null,
        providerConnectionId: connectionId,
      }),
    ).resolves.toBe("merged");
    expect(execute.mock.calls[2]?.slice(1)).toEqual([
      connectionId,
      "webhook-1",
      subscription.targetUrl,
      "active",
      false,
      0,
      null,
      new Date("2026-09-10T12:05:00.000Z"),
    ]);
  });

  it("rejects malformed database state and stale writes", async () => {
    const malformed = vi.fn().mockResolvedValue([
      {
        result: {
          outcome: "loaded",
          subscription: { ...subscription, lifecycle: "invented" },
        },
      },
    ]);
    await expect(
      createSendingWebhookStateRepository(malformed).load(connectionId),
    ).rejects.toThrow("Sending webhook state repository failure.");

    const stale = vi.fn().mockResolvedValue([{ outcome: "conflict" }]);
    await expect(
      createSendingWebhookStateRepository(stale).mergeDeliveryLag({
        checkedAt,
        deliveryCount: 0,
        expectedSubscription: subscription,
        lagging: false,
        oldestUnresolvedFailureAt: null,
        providerConnectionId: connectionId,
      }),
    ).resolves.toBe("conflict");

    await expect(
      createSendingWebhookStateRepository(stale).mergeDeliveryLag({
        checkedAt,
        deliveryCount: 0,
        expectedSubscription: subscription,
        lagging: true,
        oldestUnresolvedFailureAt: new Date("2026-09-10T10:00:00.000Z"),
        providerConnectionId: connectionId,
      }),
    ).rejects.toThrow("Sending webhook state repository failure.");
  });
});
