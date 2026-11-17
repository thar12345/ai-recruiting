import { describe, expect, it, vi } from "vitest";

import {
  createSendingMailHistoryPageProcessor,
  ensureSendingWebhookSubscription,
  inspectSendingWebhookSubscription,
  type SendingHistoryResourceClaim,
  type SendingInboundHistoryReducer,
  type SendingMailHistoryProvider,
  type SendingMailHistoryStore,
  type SendingMailObservation,
  type SendingWebhookSubscriptionProvider,
  type SendingWebhookSubscriptionRecord,
  type SendingWebhookSubscriptionStore,
  type SendingWebhookRecoveryStore,
  type ProviderIdempotencyPort,
} from "../../src/index.ts";

const NOW = new Date("2026-09-09T12:00:00.000Z");
const DEADLINE = new Date("2026-09-09T12:03:20.000Z");
const CAMPAIGN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CONNECTION = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const WEBHOOK = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const MAILBOX = "sender@example.invalid";
const TARGET =
  "https://workflows.example.invalid/api/webhooks/instantly/public-id";

function claim(
  overrides: Partial<SendingHistoryResourceClaim> = {},
): SendingHistoryResourceClaim {
  return {
    cursor: null,
    cursorId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    kind: "inbound",
    mailboxEmail: MAILBOX,
    previousCursors: [],
    providerCampaignId: CAMPAIGN,
    providerConnectionId: CONNECTION,
    scanLowerBound: new Date("2026-09-09T10:45:00.000Z"),
    scanUpperBound: NOW,
    watermarkAt: new Date("2026-09-09T11:00:00.000Z"),
    ...overrides,
  };
}

function observation(
  overrides: Partial<SendingMailObservation> = {},
): SendingMailObservation {
  return {
    bodyHtml: null,
    bodyText: "Synthetic reply",
    campaignId: CAMPAIGN,
    createdAt: "2026-09-09T11:30:00.000Z",
    direction: "inbound",
    externalConversationId: "thread-1",
    externalMessageId: "message-1",
    fromEmail: "candidate@example.invalid",
    id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    leadEmail: "candidate@example.invalid",
    leadId: null,
    mailboxEmail: MAILBOX,
    occurredAt: "2026-09-09T11:29:58.000Z",
    providerStep: "1",
    rawType: 1,
    subject: "Re: Synthetic role",
    toEmails: [MAILBOX],
    ...overrides,
  };
}

function pageRequest() {
  return {
    deadlineAt: DEADLINE,
    now: NOW,
    overlapFrom: new Date("2026-09-09T10:45:00.000Z"),
    pageSize: 100,
  };
}

function mailHarness(
  result: Awaited<
    ReturnType<SendingMailHistoryProvider["fetchInboundPage"]>
  > = {
    outcome: "accepted",
    value: {
      items: [observation()],
      nextCursor: null,
      pagination: "exhausted",
    },
  },
) {
  const provider: SendingMailHistoryProvider = {
    fetchInboundPage: vi.fn(async () => result),
    fetchOutboundPage: vi.fn(async () => result),
  };
  const store: SendingMailHistoryStore = {
    commitPage: vi.fn(async () => ({ observationsPersisted: 1 })),
  };
  const inboundReducer: SendingInboundHistoryReducer = {
    reduce: vi.fn(async () => ({
      observationPersisted: true,
      outcome: "applied" as const,
    })),
  };
  return { inboundReducer, provider, store };
}

describe("Sending mail history page processor", () => {
  it("advances the history cursor past ignored private mail without persisting it", async () => {
    const h = mailHarness();
    vi.mocked(h.inboundReducer.reduce).mockResolvedValue({
      outcome: "ignored",
      observationPersisted: false,
    });
    const processor = createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
      h.inboundReducer,
    );
    const result = await processor.processPage(claim(), pageRequest());
    expect(result).toMatchObject({
      outcome: "committed",
      observationsPersisted: 0,
    });
    expect(h.store.commitPage).not.toHaveBeenCalled();
  });

  it("reads one bounded inbound page and commits before certifying its watermark", async () => {
    const h = mailHarness();
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
      h.inboundReducer,
    ).processPage(claim(), pageRequest());

    expect(h.provider.fetchInboundPage).toHaveBeenCalledWith(
      {
        campaignId: CAMPAIGN,
        createdFrom: "2026-09-09T10:45:00.000Z",
        createdThrough: "2026-09-09T12:00:00.000Z",
        cursor: null,
        limit: 100,
        mailboxEmail: MAILBOX,
        previousCursors: [],
      },
      {
        correlationId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        deadline: DEADLINE,
        idempotencyKey: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        providerConnectionId: CONNECTION,
        reconciliationTag: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      },
    );
    expect(h.inboundReducer.reduce).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: observation(),
      }),
    );
    expect(h.store.commitPage).not.toHaveBeenCalled();
    expect(result).toEqual({
      nextCursor: null,
      observationsPersisted: 1,
      outcome: "committed",
      pagination: "exhausted",
      watermarkAt: NOW,
    });
  });

  it("uses outbound capability and retains the frozen bound between pages", async () => {
    const next = "next-page";
    const outbound = observation({ direction: "outbound" });
    const h = mailHarness({
      outcome: "accepted",
      value: { items: [outbound], nextCursor: next, pagination: "more" },
    });
    const resource = claim({
      cursor: "current-page",
      kind: "outbound",
      previousCursors: ["first-page"],
    });
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "outbound",
    ).processPage(resource, pageRequest());

    expect(h.provider.fetchOutboundPage).toHaveBeenCalledWith(
      expect.objectContaining({
        cursor: "current-page",
        previousCursors: ["first-page"],
      }),
      expect.any(Object),
    );
    expect(h.provider.fetchInboundPage).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      nextCursor: next,
      pagination: "more",
      watermarkAt: null,
    });
  });

  it("stops before persistence on the shared email endpoint rate limit", async () => {
    const h = mailHarness({
      errorCode: "provider_http_429",
      kind: "rate_limited",
      outcome: "rejected",
      retryable: true,
    });
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
    ).processPage(claim(), pageRequest());

    expect(result).toEqual({
      errorCode: "email_endpoint_rate_limited",
      outcome: "rate_limited",
      retryAfterMs: null,
    });
    expect(h.store.commitPage).not.toHaveBeenCalled();
  });

  it("preserves a safe provider retry delay for post-call scheduling", async () => {
    const h = mailHarness({
      errorCode: "provider_http_429",
      kind: "rate_limited",
      outcome: "rejected",
      retryAfterMs: 30_000,
      retryable: true,
    });

    await expect(
      createSendingMailHistoryPageProcessor(
        h.provider,
        h.store,
        "inbound",
      ).processPage(claim(), pageRequest()),
    ).resolves.toEqual({
      errorCode: "email_endpoint_rate_limited",
      outcome: "rate_limited",
      retryAfterMs: 30_000,
    });
    expect(h.store.commitPage).not.toHaveBeenCalled();
  });

  it.each([
    ["wrong direction", observation({ direction: "outbound" })],
    ["wrong mailbox", observation({ mailboxEmail: "other@example.invalid" })],
    ["wrong campaign", observation({ campaignId: WEBHOOK })],
    ["outside bound", observation({ createdAt: "2026-09-09T12:00:01.000Z" })],
  ])("refuses %s evidence without advancing", async (_name, item) => {
    const h = mailHarness({
      outcome: "accepted",
      value: { items: [item], nextCursor: null, pagination: "exhausted" },
    });
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
    ).processPage(claim(), pageRequest());

    expect(result).toEqual({
      errorCode: "history_page_invalid",
      outcome: "incomplete",
    });
    expect(h.store.commitPage).not.toHaveBeenCalled();
  });

  it("keeps the exact inbound page replayable when an item is only observed", async () => {
    const h = mailHarness();
    vi.mocked(h.inboundReducer.reduce).mockResolvedValue({
      errorCode: "reply_observation_mismatch",
      outcome: "incomplete",
    });
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
      h.inboundReducer,
    ).processPage(claim(), pageRequest());
    expect(result).toEqual({
      errorCode: "reply_observation_mismatch",
      outcome: "incomplete",
    });
  });

  it("fails closed when inbound reduction is not composed", async () => {
    const h = mailHarness();
    await expect(
      createSendingMailHistoryPageProcessor(
        h.provider,
        h.store,
        "inbound",
      ).processPage(claim(), pageRequest()),
    ).resolves.toEqual({
      errorCode: "history_inbound_reducer_unavailable",
      outcome: "incomplete",
    });
    expect(h.store.commitPage).not.toHaveBeenCalled();
  });

  it("makes no provider call after the sensitive-step deadline", async () => {
    const h = mailHarness();
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
    ).processPage(claim(), { ...pageRequest(), deadlineAt: NOW });
    expect(result).toEqual({
      errorCode: "history_page_deadline_expired",
      outcome: "incomplete",
    });
    expect(h.provider.fetchInboundPage).not.toHaveBeenCalled();
  });

  it("does not let a direction-specific processor consume another resource kind", async () => {
    const h = mailHarness();
    const result = await createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
    ).processPage(claim({ kind: "attribution" }), pageRequest());
    expect(result).toEqual({
      errorCode: "history_page_scope_invalid",
      outcome: "incomplete",
    });
    expect(h.provider.fetchInboundPage).not.toHaveBeenCalled();
  });

  it("refuses a changed scan window or replayed current cursor", async () => {
    const h = mailHarness();
    const processor = createSendingMailHistoryPageProcessor(
      h.provider,
      h.store,
      "inbound",
    );
    await expect(
      processor.processPage(claim(), {
        ...pageRequest(),
        overlapFrom: new Date("2026-09-09T10:46:00.000Z"),
      }),
    ).resolves.toEqual({
      errorCode: "history_page_scope_invalid",
      outcome: "incomplete",
    });
    await expect(
      processor.processPage(
        claim({ cursor: "page-2", previousCursors: ["page-2"] }),
        pageRequest(),
      ),
    ).resolves.toEqual({
      errorCode: "history_page_scope_invalid",
      outcome: "incomplete",
    });
    expect(h.provider.fetchInboundPage).not.toHaveBeenCalled();
  });
});

function subscription(
  overrides: Partial<SendingWebhookSubscriptionRecord> = {},
): SendingWebhookSubscriptionRecord {
  return {
    eventType: "all_events",
    lifecycle: "active",
    providerWebhookId: WEBHOOK,
    schemaVersion: 1,
    targetUrl: TARGET,
    ...overrides,
  };
}

function webhook(
  overrides: Partial<{
    campaignId: string | null;
    eventType: "all_events" | "unknown";
    id: string;
    lifecycle: "active" | "disabled" | "unknown";
    rawStatus: number | null;
    targetUrl: string;
  }> = {},
) {
  return {
    campaignId: null,
    eventType: "all_events" as const,
    id: WEBHOOK,
    lifecycle: "active" as const,
    rawStatus: 1,
    targetUrl: TARGET,
    ...overrides,
  };
}

function subscriptionHarness(
  stored: SendingWebhookSubscriptionRecord | null = null,
) {
  const provider: SendingWebhookSubscriptionProvider = {
    listWebhooks: vi.fn(async () => ({
      outcome: "accepted" as const,
      value: {
        items: [webhook()],
        nextCursor: null,
        pagination: "exhausted" as const,
      },
    })),
    readWebhook: vi.fn(async () => ({
      outcome: "accepted" as const,
      value: webhook(),
    })),
  };
  const store: SendingWebhookSubscriptionStore = {
    adopt: vi.fn(async () => "adopted" as const),
    load: vi.fn(async () => stored),
    refreshLifecycle: vi.fn(async () => "refreshed" as const),
  };
  const request = {
    context: {
      correlationId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      deadline: DEADLINE,
      idempotencyKey: CONNECTION,
      providerConnectionId: CONNECTION,
      reconciliationTag: CONNECTION,
    },
    maxPages: 3,
    now: () => NOW,
    pageSize: 100,
    providerConnectionId: CONNECTION,
    targetUrl: TARGET,
  };
  return { provider, request, store };
}

describe("Sending webhook subscription inspection", () => {
  it("fails closed without a provider", async () => {
    const h = subscriptionHarness();
    await expect(
      inspectSendingWebhookSubscription(
        { provider: null, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      errorCode: "provider_not_configured",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.store.load).not.toHaveBeenCalled();
  });

  it("adopts one exact workspace hook only after exhausting every page", async () => {
    const h = subscriptionHarness();
    vi.mocked(h.provider.listWebhooks)
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          items: [
            webhook({
              id: CAMPAIGN,
              targetUrl: "https://other.example.invalid/hook",
            }),
          ],
          nextCursor: "page-2",
          pagination: "more",
        },
      })
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          items: [webhook()],
          nextCursor: null,
          pagination: "exhausted",
        },
      });

    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "adopted" });
    expect(h.provider.listWebhooks).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ cursor: "page-2", previousCursors: [] }),
      h.request.context,
    );
    expect(h.store.adopt).toHaveBeenCalledWith({
      providerConnectionId: CONNECTION,
      subscription: {
        eventType: "all_events",
        lifecycle: "active",
        providerWebhookId: WEBHOOK,
        schemaVersion: 1,
        targetUrl: TARGET,
      },
    });
  });

  it.each([
    ["disabled", "resume_required"],
    ["unknown", "subscription_status_unknown"],
  ] as const)(
    "persists a discovered %s hook but reports the required action",
    async (lifecycle, reason) => {
      const h = subscriptionHarness();
      vi.mocked(h.provider.listWebhooks).mockResolvedValue({
        outcome: "accepted",
        value: {
          items: [webhook({ lifecycle })],
          nextCursor: null,
          pagination: "exhausted",
        },
      });

      await expect(
        inspectSendingWebhookSubscription(
          { provider: h.provider, store: h.store },
          h.request,
        ),
      ).resolves.toEqual({ outcome: "action_required", reason });
      expect(h.store.adopt).toHaveBeenCalledWith({
        providerConnectionId: CONNECTION,
        subscription: expect.objectContaining({ lifecycle }),
      });
    },
  );

  it("keeps duplicate exact URLs ambiguous and adopts neither", async () => {
    const h = subscriptionHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      outcome: "accepted",
      value: {
        items: [webhook(), webhook({ id: CAMPAIGN })],
        nextCursor: null,
        pagination: "exhausted",
      },
    });
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reason: "subscription_ambiguous",
    });
    expect(h.store.adopt).not.toHaveBeenCalled();
  });

  it("requests a first create but never performs one implicitly", async () => {
    const h = subscriptionHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], nextCursor: null, pagination: "exhausted" },
    });
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reason: "create_required",
    });
    expect(h.provider).not.toHaveProperty("createWebhook");
  });

  it.each(["active", "disabled", "unknown"] as const)(
    "reads an identified provider %s registration",
    async (lifecycle) => {
      const h = subscriptionHarness(subscription({ lifecycle }));
      vi.mocked(h.provider.readWebhook).mockResolvedValue({
        outcome: "accepted",
        value: webhook({ lifecycle }),
      });
      const expected =
        lifecycle === "active"
          ? { outcome: "verified" }
          : lifecycle === "disabled"
            ? { outcome: "action_required", reason: "resume_required" }
            : {
                outcome: "action_required",
                reason: "subscription_status_unknown",
              };
      await expect(
        inspectSendingWebhookSubscription(
          { provider: h.provider, store: h.store },
          h.request,
        ),
      ).resolves.toEqual(expected);
      expect(h.provider.readWebhook).toHaveBeenCalledWith(
        WEBHOOK,
        h.request.context,
      );
      expect(h.provider.listWebhooks).not.toHaveBeenCalled();
      expect(h.store.refreshLifecycle).not.toHaveBeenCalled();
    },
  );

  it("persists a fresh active-to-disabled transition before requiring resume", async () => {
    const stored = subscription({ lifecycle: "active" });
    const h = subscriptionHarness(stored);
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook({ lifecycle: "disabled", rawStatus: -1 }),
    });

    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reason: "resume_required",
    });
    expect(h.store.refreshLifecycle).toHaveBeenCalledWith({
      expected: stored,
      lifecycle: "disabled",
      providerConnectionId: CONNECTION,
    });
  });

  it("persists a fresh disabled-to-active transition before verifying", async () => {
    const stored = subscription({ lifecycle: "disabled" });
    const h = subscriptionHarness(stored);
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook({ lifecycle: "active" }),
    });

    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "verified" });
    expect(h.store.refreshLifecycle).toHaveBeenCalledWith({
      expected: stored,
      lifecycle: "active",
      providerConnectionId: CONNECTION,
    });
  });

  it("fails closed when a fresh lifecycle cannot be durably merged", async () => {
    const h = subscriptionHarness(subscription({ lifecycle: "active" }));
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook({ lifecycle: "disabled", rawStatus: -1 }),
    });
    vi.mocked(h.store.refreshLifecycle).mockResolvedValue("conflict");

    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reason: "subscription_conflict",
    });
  });

  it("raises deleted stored identity as missing rather than recreating", async () => {
    const h = subscriptionHarness(subscription());
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      errorCode: "provider_http_404",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "action_required", reason: "missing" });
    expect(h.provider.listWebhooks).not.toHaveBeenCalled();
  });

  it("stops at the configured scan-page bound without adopting", async () => {
    const h = subscriptionHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], nextCursor: "next-page", pagination: "more" },
    });
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        { ...h.request, maxPages: 1 },
      ),
    ).resolves.toEqual({
      errorCode: "subscription_scan_page_limit",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.provider.listWebhooks).toHaveBeenCalledTimes(1);
    expect(h.store.adopt).not.toHaveBeenCalled();
  });

  it("propagates subscription rate pressure without adopting partial evidence", async () => {
    const h = subscriptionHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      errorCode: "provider_http_429",
      kind: "rate_limited",
      outcome: "rejected",
      retryable: true,
    });
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        h.request,
      ),
    ).resolves.toEqual({
      errorCode: "provider_http_429",
      outcome: "incomplete",
      rateLimited: true,
    });
    expect(h.store.adopt).not.toHaveBeenCalled();
  });

  it("does no read after its deadline", async () => {
    const h = subscriptionHarness();
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        { ...h.request, context: { ...h.request.context, deadline: NOW } },
      ),
    ).resolves.toEqual({
      errorCode: "subscription_deadline_expired",
      outcome: "incomplete",
      rateLimited: false,
    });
    expect(h.provider.listWebhooks).not.toHaveBeenCalled();
  });

  it("refuses a cross-connection context before reading state or provider", async () => {
    const h = subscriptionHarness();
    await expect(
      inspectSendingWebhookSubscription(
        { provider: h.provider, store: h.store },
        {
          ...h.request,
          context: {
            ...h.request.context,
            providerConnectionId: WEBHOOK,
          },
        },
      ),
    ).rejects.toThrow("sending_subscription_invalid_scope");
    expect(h.store.load).not.toHaveBeenCalled();
    expect(h.provider.listWebhooks).not.toHaveBeenCalled();
  });
});

function recoveryHarness(
  stored: SendingWebhookSubscriptionRecord | null = null,
  resumeTransitionId: string | null = null,
) {
  const subscription = subscriptionHarness(stored);
  const provider = {
    ...subscription.provider,
    createWebhook: vi.fn(async () => ({
      outcome: "accepted" as const,
      value: webhook(),
    })),
    resumeWebhook: vi.fn(async () => ({
      outcome: "accepted" as const,
      value: webhook(),
    })),
  };
  const store: SendingWebhookRecoveryStore = {
    ...subscription.store,
    completeResume: vi.fn(async () => "completed" as const),
    listConnections: vi.fn(async () => []),
  };
  const alerts = { raise: vi.fn(async () => undefined) };
  const idempotency: ProviderIdempotencyPort = {
    claim: vi.fn(async () => ({ outcome: "claimed" as const })),
    complete: vi.fn(async () => undefined),
    fail: vi.fn(async () => undefined),
    markAmbiguous: vi.fn(async () => undefined),
    release: vi.fn(async () => undefined),
  };
  const request = {
    bearerSecret: "synthetic-webhook-secret",
    candidate: {
      providerConnectionId: CONNECTION,
      publicId: CAMPAIGN,
      resumeTransitionId,
    },
    correlationId: CAMPAIGN,
    maxPages: 3,
    now: NOW,
    pageSize: 100,
    targetUrl: TARGET,
  };
  return { alerts, idempotency, provider, request, store };
}

describe("Sending webhook subscription recovery", () => {
  it("creates initial registration once on the provider-connection effect", async () => {
    const h = recoveryHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], nextCursor: null, pagination: "exhausted" },
    });
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook(),
    });

    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "mutated", reasonCode: null });
    expect(h.idempotency.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `v1|instantly_webhook_create|${CONNECTION}`,
      }),
    );
    expect(h.provider.createWebhook).toHaveBeenCalledWith(
      {
        bearerSecret: "synthetic-webhook-secret",
        campaignId: null,
        targetUrl: TARGET,
      },
      expect.objectContaining({ providerConnectionId: CONNECTION }),
    );
    expect(h.store.adopt).toHaveBeenCalledWith({
      providerConnectionId: CONNECTION,
      subscription: expect.objectContaining({ providerWebhookId: WEBHOOK }),
    });
  });

  it("reconciles an expired create claim before any retry", async () => {
    const h = recoveryHarness();
    vi.mocked(h.idempotency.claim).mockResolvedValue({
      outcome: "expired_claim",
    });
    vi.mocked(h.provider.listWebhooks)
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      })
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: {
          items: [webhook()],
          nextCursor: null,
          pagination: "exhausted",
        },
      });
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook(),
    });

    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "mutated", reasonCode: null });
    expect(h.provider.createWebhook).not.toHaveBeenCalled();
    expect(h.idempotency.complete).toHaveBeenCalledWith(
      expect.objectContaining({ externalId: WEBHOOK }),
    );
  });

  it("never recreates a stored registration the provider deleted", async () => {
    const h = recoveryHarness(subscription());
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      errorCode: "provider_http_404",
      kind: "invalid_request",
      outcome: "rejected",
      retryable: false,
    });
    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "action_required", reasonCode: "missing" });
    expect(h.provider.createWebhook).not.toHaveBeenCalled();
    expect(h.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectId: CONNECTION,
        subjectType: "provider_connection",
      }),
    );
  });

  it("requires a completed durable transition before resuming", async () => {
    const h = recoveryHarness(subscription({ lifecycle: "disabled" }));
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook({ lifecycle: "disabled" }),
    });
    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reasonCode: "resume_required",
    });
    expect(h.provider.resumeWebhook).not.toHaveBeenCalled();
  });

  it("keys resume by the completed task and consumes it after active readback", async () => {
    const h = recoveryHarness(
      subscription({ lifecycle: "disabled" }),
      CAMPAIGN,
    );
    vi.mocked(h.provider.readWebhook)
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: webhook({ lifecycle: "disabled" }),
      })
      .mockResolvedValueOnce({ outcome: "accepted", value: webhook() });
    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "mutated", reasonCode: null });
    expect(h.idempotency.claim).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: `v1|instantly_webhook_resume|${CAMPAIGN}`,
      }),
    );
    expect(h.provider.resumeWebhook).toHaveBeenCalledWith(
      WEBHOOK,
      expect.objectContaining({ providerConnectionId: CONNECTION }),
    );
    expect(h.store.completeResume).toHaveBeenCalledWith({
      expected: subscription({ lifecycle: "disabled" }),
      providerConnectionId: CONNECTION,
      resumeTransitionId: CAMPAIGN,
    });
  });

  it("consumes a completed task when the operator already resumed externally", async () => {
    const disabled = subscription({ lifecycle: "disabled" });
    const active = subscription();
    const h = recoveryHarness(disabled, CAMPAIGN);
    vi.mocked(h.store.load)
      .mockResolvedValueOnce(disabled)
      .mockResolvedValueOnce(active);
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook(),
    });
    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "active", reasonCode: null });
    expect(h.provider.resumeWebhook).not.toHaveBeenCalled();
    expect(h.store.completeResume).toHaveBeenCalledWith({
      expected: active,
      providerConnectionId: CONNECTION,
      resumeTransitionId: CAMPAIGN,
    });
  });

  it("consumes an offered transition after a crash left the stored subscription active", async () => {
    const active = subscription();
    const h = recoveryHarness(active, CAMPAIGN);
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook(),
    });

    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({ outcome: "active", reasonCode: null });
    expect(h.provider.resumeWebhook).not.toHaveBeenCalled();
    expect(h.store.completeResume).toHaveBeenCalledWith({
      expected: active,
      providerConnectionId: CONNECTION,
      resumeTransitionId: CAMPAIGN,
    });
  });

  it("raises durable work when initial create is confirmed but adoption conflicts", async () => {
    const h = recoveryHarness();
    vi.mocked(h.provider.listWebhooks).mockResolvedValue({
      outcome: "accepted",
      value: { items: [], nextCursor: null, pagination: "exhausted" },
    });
    vi.mocked(h.provider.readWebhook).mockResolvedValue({
      outcome: "accepted",
      value: webhook(),
    });
    vi.mocked(h.store.adopt).mockResolvedValue("conflict");

    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reasonCode: "subscription_conflict",
    });
    expect(h.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: CONNECTION }),
    );
  });

  it("raises durable work when resume is confirmed but transition consumption conflicts", async () => {
    const h = recoveryHarness(
      subscription({ lifecycle: "disabled" }),
      CAMPAIGN,
    );
    vi.mocked(h.provider.readWebhook)
      .mockResolvedValueOnce({
        outcome: "accepted",
        value: webhook({ lifecycle: "disabled" }),
      })
      .mockResolvedValueOnce({ outcome: "accepted", value: webhook() });
    vi.mocked(h.store.completeResume).mockResolvedValue("conflict");

    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: h.provider,
          store: h.store,
        },
        h.request,
      ),
    ).resolves.toEqual({
      outcome: "action_required",
      reasonCode: "subscription_conflict",
    });
    expect(h.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: CONNECTION }),
    );
  });

  it("fails closed when callback-origin drift conflicts with durable create intent", async () => {
    const original = recoveryHarness();
    const drifted = recoveryHarness();
    for (const h of [original, drifted]) {
      vi.mocked(h.provider.listWebhooks).mockResolvedValue({
        outcome: "accepted",
        value: { items: [], nextCursor: null, pagination: "exhausted" },
      });
      vi.mocked(h.idempotency.claim).mockResolvedValue({
        outcome: "fingerprint_conflict",
      });
    }

    const originalResult = await ensureSendingWebhookSubscription(
      {
        alerts: original.alerts,
        idempotency: original.idempotency,
        provider: original.provider,
        store: original.store,
      },
      original.request,
    );
    const driftedResult = await ensureSendingWebhookSubscription(
      {
        alerts: drifted.alerts,
        idempotency: drifted.idempotency,
        provider: drifted.provider,
        store: drifted.store,
      },
      {
        ...drifted.request,
        targetUrl:
          "https://replacement.example.invalid/api/webhooks/instantly/public-id",
      },
    );

    expect(originalResult).toEqual({
      outcome: "action_required",
      reasonCode: "fingerprint_conflict",
    });
    expect(driftedResult).toEqual(originalResult);
    const originalClaim = vi.mocked(original.idempotency.claim).mock
      .calls[0]?.[0];
    const driftedClaim = vi.mocked(drifted.idempotency.claim).mock
      .calls[0]?.[0];
    expect(originalClaim?.idempotencyKey).toBe(
      `v1|instantly_webhook_create|${CONNECTION}`,
    );
    expect(driftedClaim?.idempotencyKey).toBe(originalClaim?.idempotencyKey);
    expect(driftedClaim?.requestFingerprint).not.toBe(
      originalClaim?.requestFingerprint,
    );
    expect(original.provider.createWebhook).not.toHaveBeenCalled();
    expect(drifted.provider.createWebhook).not.toHaveBeenCalled();
    expect(drifted.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({ subjectId: CONNECTION }),
    );
  });

  it("composes no provider call when credentials are unavailable", async () => {
    const h = recoveryHarness();
    await expect(
      ensureSendingWebhookSubscription(
        {
          alerts: h.alerts,
          idempotency: h.idempotency,
          provider: null,
          store: h.store,
        },
        { ...h.request, bearerSecret: null },
      ),
    ).resolves.toEqual({
      outcome: "incomplete",
      reasonCode: "provider_not_configured",
    });
    expect(h.store.load).not.toHaveBeenCalled();
  });
});
