import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createSendingMailHistoryPageProcessor,
  reconcileSendingHistory,
  type InboundObservationReducerPorts,
  type OutboundEvidenceAcknowledgementPort,
  type ProvisionalSendPort,
  type SendingFactStore,
  type SendingHistoryCursorStore,
  type SendingHistoryResourceClaim,
  type SendingMailHistoryStore,
  type SendingMailObservation,
} from "@provena/application";

import {
  createSendingHistoryReadRuntime,
  createSendingInboundHistoryReducer,
  createSendingProviderStateReadRuntime,
  createSendingWebhookRecoveryRuntime,
} from "./sending-history";

const connectionId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const enrollmentId = "33333333-3333-4333-8333-333333333333";

const store: SendingMailHistoryStore = {
  commitPage: vi.fn(),
};
const compositionDependencies = {
  evidence: {} as OutboundEvidenceAcknowledgementPort,
  facts: {} as SendingFactStore,
  fetchApi: vi.fn(),
  inboundPorts: {} as InboundObservationReducerPorts,
  mailStore: store,
  provisional: {} as ProvisionalSendPort,
};

describe("SND-15 provider history composition", () => {
  it.each([
    "http://localhost:3001",
    "http://127.0.0.1:3001",
    "http://[::1]:3001",
    "http://workflows.example.invalid",
    "ftp://workflows.example.invalid",
    "not-a-url",
    "https://user:secret@workflows.example.invalid",
    "https://workflows.example.invalid?token=secret",
    "https://workflows.example.invalid#fragment",
    "https://workflows.example.invalid/path",
    "https://workflows.example.invalid/",
    "https://workflows.example.invalid.",
  ])(
    "leaves webhook management unavailable for an unusable callback origin: %s",
    (workflowsOrigin) => {
      const fetchApi = vi.fn();
      const config = {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
        instantlyWebhookSecret: "synthetic-secret",
        workflowsOrigin,
      };
      expect(createSendingWebhookRecoveryRuntime(config, fetchApi)).toBeNull();
      expect(
        createSendingProviderStateReadRuntime(config, fetchApi),
      ).not.toBeNull();
      expect(
        createSendingHistoryReadRuntime(config, {
          ...compositionDependencies,
          fetchApi,
        }),
      ).not.toBeNull();
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it("keeps provider reads and webhook management unavailable with a retained key while the global gate is off", () => {
    const fetchApi = vi.fn();
    const config = {
      instantlyApiKey: "synthetic-key",
      instantlyProviderExecutionEnabled: false,
      instantlyWebhookSecret: "synthetic-secret",
      workflowsOrigin: "https://workflows.example.invalid",
    } as const;

    expect(createSendingProviderStateReadRuntime(config, fetchApi)).toBeNull();
    expect(createSendingWebhookRecoveryRuntime(config, fetchApi)).toBeNull();
    expect(
      createSendingHistoryReadRuntime(config, {
        ...compositionDependencies,
        fetchApi,
      }),
    ).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("keeps campaign and lead readback unavailable without the API key", () => {
    const fetchApi = vi.fn();
    expect(
      createSendingProviderStateReadRuntime(
        { instantlyProviderExecutionEnabled: false },
        fetchApi,
      ),
    ).toBeNull();
    expect(
      Object.keys(
        createSendingProviderStateReadRuntime(
          {
            instantlyApiKey: "synthetic-key",
            instantlyProviderExecutionEnabled: true,
          },
          fetchApi,
        ) ?? {},
      ).sort(),
    ).toEqual(["listLeads", "readCampaign"]);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("composes webhook mutations only with API key, secret, and worker origin", () => {
    const fetchApi = vi.fn();
    expect(
      createSendingWebhookRecoveryRuntime(
        { instantlyProviderExecutionEnabled: false },
        fetchApi,
      ),
    ).toBeNull();
    expect(
      createSendingWebhookRecoveryRuntime(
        {
          instantlyApiKey: "synthetic-key",
          instantlyProviderExecutionEnabled: true,
          instantlyWebhookSecret: "synthetic-secret",
        },
        fetchApi,
      ),
    ).toBeNull();
    const runtime = createSendingWebhookRecoveryRuntime(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
        instantlyWebhookSecret: "synthetic-secret",
        workflowsOrigin: "https://workflows.example.invalid",
      },
      fetchApi,
    );
    expect(Object.keys(runtime?.provider ?? {}).sort()).toEqual([
      "createWebhook",
      "listWebhooks",
      "readWebhook",
      "resumeWebhook",
    ]);
    expect(runtime).toMatchObject({
      bearerSecret: "synthetic-secret",
      workflowsOrigin: "https://workflows.example.invalid",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it.each([
    [{ instantlyProviderExecutionEnabled: false }, null],
    [{ instantlyProviderExecutionEnabled: false }, compositionDependencies],
    [
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
      },
      null,
    ],
  ] as const)(
    "stays unavailable without both provider and persistence boundaries",
    (config, dependencies) => {
      expect(createSendingHistoryReadRuntime(config, dependencies)).toBeNull();
    },
  );

  it("projects the real adapter to read-only mail, delivery, and subscription capabilities", () => {
    const fetchApi = vi.fn();
    const runtime = createSendingHistoryReadRuntime(
      {
        instantlyApiKey: "synthetic-key",
        instantlyProviderExecutionEnabled: true,
      },
      { ...compositionDependencies, fetchApi },
    );

    expect(runtime).not.toBeNull();
    expect(Object.keys(runtime?.processors ?? {}).sort()).toEqual([
      "attribution",
      "inbound",
      "outbound",
    ]);
    expect(Object.keys(runtime?.deliveryProvider ?? {})).toEqual([
      "listWebhookDeliveries",
    ]);
    expect(Object.keys(runtime?.subscriptionProvider ?? {}).sort()).toEqual([
      "listWebhooks",
      "readWebhook",
    ]);
    expect(runtime?.subscriptionProvider).not.toHaveProperty("createWebhook");
    expect(runtime?.subscriptionProvider).not.toHaveProperty("resumeWebhook");
    expect(runtime?.subscriptionProvider).not.toHaveProperty("updateWebhook");
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime?.processors)).toBe(true);
    expect(Object.isFrozen(runtime?.deliveryProvider)).toBe(true);
    expect(Object.isFrozen(runtime?.subscriptionProvider)).toBe(true);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("maps history replies into the source-neutral reducer without webhook provenance", async () => {
    const recordReply = vi.fn(async () => ({
      handoffState: "pending",
      messageId: "44444444-4444-4444-8444-444444444444",
      outboxEventId: "55555555-5555-4555-8555-555555555555",
      outcome: "recorded" as const,
      stop: { heldWithoutControlCount: 0, queuedControlCount: 1 },
    }));
    const ports: InboundObservationReducerPorts = {
      alerts: { raise: vi.fn(async () => undefined) },
      identity: {
        findEnrollment: vi.fn(async () => ({
          match: {
            campaignMembershipId: "66666666-6666-4666-8666-666666666666",
            channel: "email",
            companyId: "77777777-7777-4777-8777-777777777777",
            leadEmail: "candidate@example.invalid",
            mailboxAddress: "sender@example.invalid",
            personId: "88888888-8888-4888-8888-888888888888",
            providerCampaignId: campaignId,
            providerCampaignInternalId: "99999999-9999-4999-8999-999999999999",
            providerConnectionId: connectionId,
            providerLeadId: "lead-1",
            sendingInboxId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            sequenceEnrollmentId: enrollmentId,
          },
          state: "matched" as const,
        })),
      },
      replies: {
        bindConversationThread: vi.fn(async () => "bound" as const),
        ensureConversation: vi.fn(async () => ({
          conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          outcome: "created" as const,
        })),
        markObservationApplied: vi.fn(async () => "applied" as const),
        recordReply,
      },
      store: {
        recordInboundObservation: vi.fn(async () => ({
          applicationState: "pending" as const,
          kind: "reply" as const,
          observationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          outcome: "recorded" as const,
          sequenceEnrollmentId: enrollmentId,
        })),
        recordReplyContent: vi.fn(async () => "attached" as const),
        recordUnattributedInbound: vi.fn(async () => "recorded" as const),
      },
    };
    const claim: SendingHistoryResourceClaim = {
      cursor: null,
      cursorId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      kind: "inbound",
      mailboxEmail: "sender@example.invalid",
      previousCursors: [],
      providerCampaignId: campaignId,
      providerConnectionId: connectionId,
      scanLowerBound: new Date("2026-09-10T10:00:00.000Z"),
      scanUpperBound: new Date("2026-09-10T12:00:00.000Z"),
      watermarkAt: null,
    };
    const observation: SendingMailObservation = {
      bodyHtml: null,
      bodyText: "Interested",
      campaignId,
      createdAt: "2026-09-10T11:59:01.000Z",
      direction: "inbound",
      externalConversationId: "thread-1",
      externalMessageId: "message-1",
      fromEmail: "candidate@example.invalid",
      id: "provider-resource-1",
      leadEmail: "candidate@example.invalid",
      leadId: "lead-1",
      mailboxEmail: "sender@example.invalid",
      occurredAt: "2026-09-10T11:59:00.000Z",
      providerStep: "1",
      rawType: 1,
      subject: "Re: Role",
      toEmails: ["sender@example.invalid"],
    };

    await expect(
      createSendingInboundHistoryReducer(ports).reduce({
        claim,
        observation,
        observedAt: new Date("2026-09-10T12:00:00.000Z"),
      }),
    ).resolves.toMatchObject({ outcome: "applied" });
    expect(recordReply).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryId: null,
        externalMessageId: "provider-resource-1",
        sequenceEnrollmentId: enrollmentId,
      }),
    );
    expect(ports.store.recordInboundObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        providerResourceId: "provider-resource-1",
        source: "reconcile",
      }),
    );
  });
});

describe("webhook-then-poll replies on the inbound history cursor", () => {
  const cursorId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const scanUpperBound = new Date("2026-09-10T12:00:00.000Z");
  const pollObservation: SendingMailObservation = {
    bodyHtml: null,
    bodyText: "Yes, happy to talk.",
    campaignId,
    createdAt: "2026-09-10T11:58:30.000Z",
    direction: "inbound",
    externalConversationId: "thread-1",
    externalMessageId: "message-1",
    fromEmail: "candidate@example.invalid",
    id: "provider-email-1",
    leadEmail: "candidate@example.invalid",
    leadId: "lead-1",
    mailboxEmail: "sender@example.invalid",
    // The email's own Date header, earlier than the webhook's timestamp, and
    // a step string rather than the webhook's lead step: a different key.
    occurredAt: "2026-09-10T11:58:05.000Z",
    providerStep: "0_1_0",
    rawType: 2,
    subject: "Re: Role",
    toEmails: ["sender@example.invalid"],
  };

  function compose(
    recordReplyAnswer: "duplicate" | "observation_mismatch" | "owner_conflict",
    recoveryOutcome:
      | "recorded"
      | "duplicate"
      | "observation_mismatch" = "observation_mismatch",
  ) {
    const recordReply = vi.fn(async () =>
      recordReplyAnswer === "duplicate"
        ? {
            handoffState: "pending",
            messageId: "44444444-4444-4444-8444-444444444444",
            outcome: "duplicate" as const,
          }
        : { outcome: recordReplyAnswer },
    );
    const markObservationApplied = vi.fn(
      async () => "already_applied" as const,
    );
    const raise = vi.fn(async () => undefined);
    const recordUnattributedInbound = vi.fn(async () => recoveryOutcome);
    const ports: InboundObservationReducerPorts = {
      alerts: { raise },
      identity: {
        findEnrollment: vi.fn(async () => ({
          match: {
            campaignMembershipId: "66666666-6666-4666-8666-666666666666",
            channel: "email",
            companyId: "77777777-7777-4777-8777-777777777777",
            leadEmail: "candidate@example.invalid",
            mailboxAddress: "sender@example.invalid",
            personId: "88888888-8888-4888-8888-888888888888",
            providerCampaignId: campaignId,
            providerCampaignInternalId: "99999999-9999-4999-8999-999999999999",
            providerConnectionId: connectionId,
            providerLeadId: "lead-1",
            sendingInboxId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            sequenceEnrollmentId: enrollmentId,
          },
          state: "matched" as const,
        })),
      },
      replies: {
        bindConversationThread: vi.fn(async () => "already_bound" as const),
        ensureConversation: vi.fn(async () => ({
          conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          outcome: "existing" as const,
        })),
        markObservationApplied,
        recordReply,
      },
      store: {
        // The poll's key differs from the webhook's, so this is a new, pending
        // observation of an email the webhook already recorded.
        recordInboundObservation: vi.fn(async () => ({
          applicationState: "pending" as const,
          kind: "reply" as const,
          observationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          outcome: "recorded" as const,
          sequenceEnrollmentId: enrollmentId,
        })),
        recordReplyContent: vi.fn(async () => "attached" as const),
        recordUnattributedInbound,
      },
    };
    const processor = createSendingMailHistoryPageProcessor(
      {
        fetchInboundPage: vi.fn(async () => ({
          outcome: "accepted" as const,
          value: {
            items: [pollObservation],
            nextCursor: null,
            pagination: "exhausted" as const,
          },
        })),
        fetchOutboundPage: vi.fn(),
      },
      store,
      "inbound",
      createSendingInboundHistoryReducer(ports),
    );
    const claim: SendingHistoryResourceClaim = {
      cursor: null,
      cursorId,
      kind: "inbound",
      mailboxEmail: "sender@example.invalid",
      previousCursors: [],
      providerCampaignId: campaignId,
      providerConnectionId: connectionId,
      scanLowerBound: new Date("2026-09-10T10:00:00.000Z"),
      scanUpperBound,
      watermarkAt: new Date("2026-09-10T10:00:00.000Z"),
    };
    let claimed = false;
    const cursors: SendingHistoryCursorStore = {
      admitEmailRead: vi.fn(async () => ({ outcome: "admitted" as const })),
      claimNext: vi.fn(async () => {
        if (claimed) return null;
        claimed = true;
        return claim;
      }),
      settle: vi.fn(async () => "settled" as const),
    };
    const run = () =>
      reconcileSendingHistory(
        {
          processors: {
            attribution: processor,
            inbound: processor,
            outbound: processor,
          },
          store: cursors,
        },
        {
          deadlineMs: 200_000,
          emailEndpointBudget: 20,
          leaseSeconds: 120,
          now: () => scanUpperBound,
          overlapMs: 15 * 60_000,
          pageSize: 100,
          token: () => "token-1",
          workerId: "reconcile-sending-v1",
        },
      );
    return {
      cursors,
      markObservationApplied,
      raise,
      recordReply,
      recordUnattributedInbound,
      run,
    };
  }

  it("commits the page and advances the watermark when the poll re-reads a webhook reply", async () => {
    const target = compose("duplicate");

    await expect(target.run()).resolves.toMatchObject({
      pagesCommitted: 1,
      pagesIncomplete: 0,
    });
    expect(target.recordReply).toHaveBeenCalledWith(
      expect.objectContaining({
        bodyText: "Yes, happy to talk.",
        contentUnavailable: false,
        deliveryId: null,
        externalMessageId: "provider-email-1",
      }),
    );
    expect(target.markObservationApplied).toHaveBeenCalledOnce();
    expect(target.raise).not.toHaveBeenCalled();
    expect(target.cursors.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        cursorId,
        errorCode: null,
        progress: {
          cursor: null,
          scanLowerBound: null,
          scanUpperBound: null,
          watermarkAt: scanUpperBound,
        },
      }),
    );
  });

  it("still commits the page, and raises a task, when the email belongs to another owner", async () => {
    const target = compose("owner_conflict");

    await expect(target.run()).resolves.toMatchObject({
      pagesCommitted: 1,
      pagesIncomplete: 0,
    });
    expect(target.raise).toHaveBeenCalledOnce();
    expect(target.raise).toHaveBeenCalledWith({
      dedupeKey: "reply_owner_conflict:cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      reasonCode: "reply_owner_conflict",
      subjectId: connectionId,
      subjectType: "provider_connection",
      type: "manual_triage",
    });
    expect(target.cursors.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: null,
        progress: expect.objectContaining({ watermarkAt: scanUpperBound }),
      }),
    );
  });

  it("leaves the cursor where it was when the poll observation's evidence mismatches", async () => {
    const target = compose("observation_mismatch");

    await expect(target.run()).resolves.toMatchObject({
      pagesCommitted: 0,
      pagesIncomplete: 1,
    });
    expect(target.cursors.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "reply_observation_mismatch",
        progress: null,
      }),
    );
    expect(target.recordUnattributedInbound).toHaveBeenCalledOnce();
  });

  it.each(["recorded", "duplicate"] as const)(
    "advances the cursor after historical ownership recovery returns %s",
    async (recoveryOutcome) => {
      const target = compose("observation_mismatch", recoveryOutcome);

      await expect(target.run()).resolves.toMatchObject({
        pagesCommitted: 1,
        pagesIncomplete: 0,
      });
      expect(target.recordUnattributedInbound).toHaveBeenCalledOnce();
      expect(target.cursors.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          errorCode: null,
          progress: expect.objectContaining({ watermarkAt: scanUpperBound }),
        }),
      );
    },
  );
});
