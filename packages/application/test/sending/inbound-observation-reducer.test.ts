import { describe, expect, it, vi } from "vitest";

import {
  reduceInboundObservation,
  type InboundObservationReducerPorts,
  type InboundObservationReductionInput,
} from "../../src/index.ts";

const CONNECTION = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
const ENROLLMENT = "33333333-3333-4333-8333-333333333333";
const OBSERVATION = "44444444-4444-4444-8444-444444444444";
const CONVERSATION = "55555555-5555-4555-8555-555555555555";
const MESSAGE = "66666666-6666-4666-8666-666666666666";
const NOW = new Date("2026-09-10T12:00:00.000Z");

function input(
  overrides: Partial<InboundObservationReductionInput> = {},
): InboundObservationReductionInput {
  return {
    correlationId: "77777777-7777-4777-8777-777777777777",
    deliveryId: null,
    envelope: {
      eventType: "reply_received",
      leadEmail: "candidate@example.invalid",
      mailboxAddress: "sender@example.invalid",
      occurredAt: new Date("2026-09-10T11:59:00.000Z"),
      providerCampaignId: CAMPAIGN,
      providerEmailId: "provider-message",
      providerThreadId: "provider-thread",
      provenaEnrollmentId: ENROLLMENT,
      replyHtml: null,
      replySenderEmail: "candidate@example.invalid",
      replySubject: "Re: Role",
      replyText: "Interested",
      stepOrdinal: 1,
      workspaceId: null,
    },
    evidenceSha256: "a".repeat(64),
    now: NOW,
    providerConnectionId: CONNECTION,
    providerLeadId: "lead-1",
    providerResourceId: "provider-resource",
    providerResourceType: "email",
    providerWorkspaceId: null,
    resourceCreatedAt: new Date("2026-09-10T11:59:01.000Z"),
    reply: {
      bodyText: "Interested",
      contentUnavailable: false,
      externalMessageId: "provider-message",
      externalThreadId: "provider-thread",
      subject: "Re: Role",
    },
    source: "reconcile",
    ...overrides,
  };
}

function harness(): InboundObservationReducerPorts & {
  recordReply: ReturnType<typeof vi.fn>;
  recordReplyContent: ReturnType<typeof vi.fn>;
  recordUnattributed: ReturnType<typeof vi.fn>;
} {
  const recordReply = vi.fn(async () => ({
    handoffState: "pending",
    messageId: MESSAGE,
    outboxEventId: "88888888-8888-4888-8888-888888888888",
    outcome: "recorded" as const,
    stop: { heldWithoutControlCount: 0, queuedControlCount: 1 },
  }));
  const recordUnattributed = vi.fn(async () => "recorded" as const);
  const recordReplyContent = vi.fn(async () => "attached" as const);
  return {
    alerts: { raise: vi.fn(async () => undefined) },
    identity: {
      findEnrollment: vi.fn(async () => ({
        match: {
          campaignMembershipId: "99999999-9999-4999-8999-999999999999",
          channel: "email",
          companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          leadEmail: "candidate@example.invalid",
          mailboxAddress: "sender@example.invalid",
          personId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          providerCampaignId: CAMPAIGN,
          providerCampaignInternalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          providerConnectionId: CONNECTION,
          providerLeadId: "lead-1",
          sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          sequenceEnrollmentId: ENROLLMENT,
        },
        state: "matched" as const,
      })),
    },
    recordReply,
    recordReplyContent,
    recordUnattributed,
    replies: {
      bindConversationThread: vi.fn(async () => "bound" as const),
      ensureConversation: vi.fn(async () => ({
        conversationId: CONVERSATION,
        outcome: "created" as const,
      })),
      markObservationApplied: vi.fn(async () => "applied" as const),
      recordReply,
    },
    store: {
      recordInboundObservation: vi.fn(async () => ({
        applicationState: "pending" as const,
        kind: "reply" as const,
        observationId: OBSERVATION,
        outcome: "recorded" as const,
        sequenceEnrollmentId: ENROLLMENT,
      })),
      recordReplyContent,
      recordUnattributedInbound: recordUnattributed,
    },
  };
}

describe("reduceInboundObservation", () => {
  it.each(["reconcile", "webhook"] as const)(
    "drops privacy-rejected %s mail before messages, handoffs or classification",
    async (source) => {
      const ports = harness();
      vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
        outcome: "ignored",
      });
      await expect(
        reduceInboundObservation(ports, input({ source })),
      ).resolves.toEqual({
        observationPersisted: false,
        outcome: "ignored",
        reasonCode: null,
      });
      expect(ports.replies.ensureConversation).not.toHaveBeenCalled();
      expect(ports.recordReply).not.toHaveBeenCalled();
      expect(ports.recordReplyContent).not.toHaveBeenCalled();
      expect(ports.recordUnattributed).not.toHaveBeenCalled();
      expect(ports.alerts.raise).not.toHaveBeenCalled();
    },
  );

  it("reduces reconciliation evidence through reply, handoff, and stop ownership with null delivery provenance", async () => {
    const ports = harness();

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: true,
      outcome: "applied",
      reasonCode: null,
    });
    expect(ports.recordReply).toHaveBeenCalledWith(
      expect.objectContaining({
        deliveryId: null,
        observationId: OBSERVATION,
        sequenceEnrollmentId: ENROLLMENT,
      }),
    );
  });

  it.each(["reconcile", "webhook"] as const)(
    "retains ambiguous historical ownership for review through %s",
    async (source) => {
      const ports = harness();
      vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
        state: "conflict",
        reasonCode: "database_identity_conflict",
      });
      await expect(
        reduceInboundObservation(ports, input({ source })),
      ).resolves.toEqual({
        observationPersisted: true,
        outcome: "durably_unresolved",
        reasonCode: "sending_identity_conflict",
      });
      expect(ports.identity.findEnrollment).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "reply",
          providerCampaignId: CAMPAIGN,
          provenaEnrollmentId: ENROLLMENT,
        }),
      );
      expect(ports.store.recordInboundObservation).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "unattributed_inbound",
          sequenceEnrollmentId: null,
          conflictReason: "sending_identity_conflict",
        }),
      );
      expect(ports.recordUnattributed).toHaveBeenCalledWith(
        expect.objectContaining({
          externalMessageId: "provider-message",
          externalThreadId: "provider-thread",
        }),
      );
      expect(ports.replies.ensureConversation).not.toHaveBeenCalled();
      expect(ports.replies.bindConversationThread).not.toHaveBeenCalled();
      expect(ports.recordReply).not.toHaveBeenCalled();
    },
  );

  it("durably classifies unmatched history evidence instead of treating observation storage as reduction", async () => {
    const ports = harness();
    vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
      state: "unmatched",
    });

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: true,
      outcome: "durably_unresolved",
      reasonCode: "sending_identity_unmatched",
    });
    expect(ports.recordUnattributed).toHaveBeenCalledWith(
      expect.objectContaining({
        bodyText: "Interested",
        observationId: OBSERVATION,
      }),
    );
    expect(ports.recordReply).not.toHaveBeenCalled();
  });

  it("settles an unmatched poll observation owned elsewhere visibly instead of stalling its page", async () => {
    const ports = harness();
    vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
      state: "unmatched",
    });
    vi.mocked(ports.recordUnattributed).mockResolvedValue("owner_conflict");

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: true,
      outcome: "durably_unresolved",
      reasonCode: "reply_owner_conflict",
    });
    expect(ports.alerts.raise).toHaveBeenCalledWith({
      dedupeKey: `reply_owner_conflict:${OBSERVATION}`,
      reasonCode: "reply_owner_conflict",
      subjectId: CONNECTION,
      subjectType: "provider_connection",
      type: "manual_triage",
    });
  });

  it("keeps an unmatched poll observation whose evidence mismatches incomplete, so it retries", async () => {
    const ports = harness();
    vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
      state: "unmatched",
    });
    vi.mocked(ports.recordUnattributed).mockResolvedValue(
      "observation_mismatch",
    );

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      errorCode: "reply_observation_mismatch",
      observationPersisted: true,
      outcome: "incomplete",
    });
    expect(ports.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({
        reasonCode: "reply_observation_mismatch",
        subjectType: "provider_connection",
      }),
    );
  });

  it("keeps a refused unmatched webhook delivery retryable and names the delivery", async () => {
    const ports = harness();
    const deliveryId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
    vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
      state: "unmatched",
    });
    vi.mocked(ports.recordUnattributed).mockResolvedValue(
      "observation_mismatch",
    );

    await expect(
      reduceInboundObservation(ports, input({ deliveryId, source: "webhook" })),
    ).resolves.toEqual({
      errorCode: "reply_observation_mismatch",
      observationPersisted: true,
      outcome: "incomplete",
    });
    expect(ports.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectId: deliveryId,
        subjectType: "webhook_inbox",
      }),
    );
  });

  it("leaves an unmatched poll observation the writer cannot find incomplete", async () => {
    const ports = harness();
    vi.mocked(ports.identity.findEnrollment).mockResolvedValue({
      state: "unmatched",
    });
    vi.mocked(ports.recordUnattributed).mockResolvedValue("not_found");

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      errorCode: "reply_observation_mismatch",
      observationPersisted: true,
      outcome: "incomplete",
    });
  });

  it("settles a matched poll observation refused for another owner's message", async () => {
    const ports = harness();
    vi.mocked(ports.recordReply).mockResolvedValue({
      outcome: "owner_conflict",
    });

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: true,
      outcome: "durably_unresolved",
      reasonCode: "reply_owner_conflict",
    });
    expect(ports.alerts.raise).toHaveBeenCalledOnce();
    expect(ports.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectId: CONNECTION,
        subjectType: "provider_connection",
      }),
    );
  });

  it("keeps a matched poll observation whose evidence or identity mismatches incomplete", async () => {
    const ports = harness();
    vi.mocked(ports.recordReply).mockResolvedValue({
      outcome: "observation_mismatch",
    });
    vi.mocked(ports.recordUnattributed).mockResolvedValue(
      "observation_mismatch",
    );

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      errorCode: "reply_observation_mismatch",
      observationPersisted: true,
      outcome: "incomplete",
    });
    expect(ports.alerts.raise).toHaveBeenCalledWith(
      expect.objectContaining({ reasonCode: "reply_observation_mismatch" }),
    );
  });

  it.each(["conflict", "unmatched"] as const)(
    "recovers a persisted matched observation when the current route is %s",
    async (state) => {
      const ports = harness();
      vi.mocked(ports.identity.findEnrollment).mockResolvedValue(
        state === "conflict"
          ? { state, reasonCode: "sending_identity_conflict" }
          : { state },
      );
      vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
        applicationState: "pending",
        kind: "reply",
        observationId: OBSERVATION,
        outcome: "duplicate",
        sequenceEnrollmentId: ENROLLMENT,
      });
      await expect(
        reduceInboundObservation(ports, input()),
      ).resolves.toMatchObject({
        outcome: "durably_unresolved",
        observationPersisted: false,
      });
      expect(ports.recordUnattributed).toHaveBeenCalledOnce();
      expect(ports.recordReply).not.toHaveBeenCalled();
      expect(ports.replies.ensureConversation).not.toHaveBeenCalled();
      expect(ports.replies.bindConversationThread).not.toHaveBeenCalled();
    },
  );

  it("recovers an ownership race refused by the locked writer without binding the wrong thread", async () => {
    const ports = harness();
    vi.mocked(ports.recordReply).mockResolvedValue({
      outcome: "observation_mismatch",
    });
    await expect(
      reduceInboundObservation(ports, input()),
    ).resolves.toMatchObject({
      outcome: "durably_unresolved",
      observationPersisted: true,
    });
    expect(ports.recordUnattributed).toHaveBeenCalledOnce();
    expect(ports.replies.ensureConversation).not.toHaveBeenCalled();
    expect(ports.replies.bindConversationThread).not.toHaveBeenCalled();
  });

  it("keeps a matched webhook delivery refused for another owner's message retryable", async () => {
    const ports = harness();
    vi.mocked(ports.recordReply).mockResolvedValue({
      outcome: "owner_conflict",
    });

    await expect(
      reduceInboundObservation(
        ports,
        input({
          deliveryId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          source: "webhook",
        }),
      ),
    ).resolves.toEqual({
      errorCode: "reply_owner_conflict",
      observationPersisted: true,
      outcome: "incomplete",
    });
  });

  it("applies a second observation of an email the writer already recorded for this enrollment", async () => {
    const ports = harness();
    vi.mocked(ports.recordReply).mockResolvedValue({
      handoffState: "pending",
      messageId: MESSAGE,
      outcome: "duplicate",
    });

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: true,
      outcome: "applied",
      reasonCode: null,
    });
    expect(ports.replies.markObservationApplied).toHaveBeenCalledWith(
      OBSERVATION,
      NOW,
    );
    expect(ports.alerts.raise).not.toHaveBeenCalled();
    expect(ports.recordReplyContent).not.toHaveBeenCalled();
  });

  it("attaches the body of an already-applied duplicate before settling it", async () => {
    const ports = harness();
    vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
      applicationState: "applied",
      kind: "reply",
      observationId: OBSERVATION,
      outcome: "duplicate",
      sequenceEnrollmentId: ENROLLMENT,
    });

    await expect(reduceInboundObservation(ports, input())).resolves.toEqual({
      observationPersisted: false,
      outcome: "applied",
      reasonCode: null,
    });
    expect(ports.recordReplyContent).toHaveBeenCalledWith({
      addressDiffers: false,
      bodyText: "Interested",
      correlationId: "77777777-7777-4777-8777-777777777777",
      externalMessageId: "provider-message",
      externalThreadId: "provider-thread",
      mailboxAddress: "sender@example.invalid",
      observationId: OBSERVATION,
      occurredAt: new Date("2026-09-10T11:59:00.000Z"),
      providerConnectionId: CONNECTION,
      replySenderAddress: "candidate@example.invalid",
      subject: "Re: Role",
    });
    expect(ports.recordReply).not.toHaveBeenCalled();
  });

  it.each([
    "already_available",
    "content_conflict",
    "not_found",
    "observation_mismatch",
    "owner_conflict",
  ] as const)(
    "settles an already-applied duplicate whatever attaching its body answers: %s",
    async (answer) => {
      const ports = harness();
      vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
        applicationState: "applied",
        kind: "reply",
        observationId: OBSERVATION,
        outcome: "duplicate",
        sequenceEnrollmentId: ENROLLMENT,
      });
      vi.mocked(ports.recordReplyContent).mockResolvedValue(answer);

      await expect(
        reduceInboundObservation(ports, input()),
      ).resolves.toMatchObject({ outcome: "applied" });
      expect(ports.recordReply).not.toHaveBeenCalled();
    },
  );

  it("reproduces an unattributed observation's recorded address comparison when attaching", async () => {
    const ports = harness();
    vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
      applicationState: "applied",
      kind: "unattributed_inbound",
      observationId: OBSERVATION,
      outcome: "duplicate",
      sequenceEnrollmentId: null,
    });

    await reduceInboundObservation(
      ports,
      input({
        envelope: {
          ...input().envelope,
          replySenderEmail: "personal@gmail.example",
        },
      }),
    );

    expect(ports.recordReplyContent).toHaveBeenCalledWith(
      expect.objectContaining({
        addressDiffers: false,
        replySenderAddress: "personal@gmail.example",
      }),
    );
  });

  it.each([
    ["no body", { bodyText: null, contentUnavailable: true }],
    ["a blank body", { bodyText: " \n\t", contentUnavailable: false }],
    ["no provider email id", { externalMessageId: null }],
  ])(
    "does not try to attach %s to an already-applied duplicate",
    async (_name, reply) => {
      const ports = harness();
      vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
        applicationState: "applied",
        kind: "reply",
        observationId: OBSERVATION,
        outcome: "duplicate",
        sequenceEnrollmentId: ENROLLMENT,
      });

      await expect(
        reduceInboundObservation(
          ports,
          input({ reply: { ...input().reply, ...reply } }),
        ),
      ).resolves.toMatchObject({ outcome: "applied" });
      expect(ports.recordReplyContent).not.toHaveBeenCalled();
    },
  );

  it("durably routes a provider lead identity conflict to unmatched Triage", async () => {
    const ports = harness();

    await expect(
      reduceInboundObservation(ports, input({ providerLeadId: "other-lead" })),
    ).resolves.toMatchObject({
      outcome: "durably_unresolved",
      reasonCode: "sending_identity_conflict",
    });
    expect(ports.recordReply).not.toHaveBeenCalled();
    expect(ports.store.recordInboundObservation).toHaveBeenCalledWith(
      expect.objectContaining({
        conflictReason: "sending_identity_conflict",
        kind: "unattributed_inbound",
        sequenceEnrollmentId: null,
      }),
    );
    expect(ports.recordUnattributed).toHaveBeenCalledOnce();
  });

  it("pins a duplicate retry to its persisted enrollment when the first resolution changes", async () => {
    const ports = harness();
    vi.mocked(ports.identity.findEnrollment)
      .mockResolvedValueOnce({ state: "unmatched" })
      .mockResolvedValueOnce({
        match: {
          campaignMembershipId: "99999999-9999-4999-8999-999999999999",
          channel: "email",
          companyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          leadEmail: "candidate@example.invalid",
          mailboxAddress: "sender@example.invalid",
          personId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
          providerCampaignId: CAMPAIGN,
          providerCampaignInternalId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          providerConnectionId: CONNECTION,
          providerLeadId: "lead-1",
          sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          sequenceEnrollmentId: ENROLLMENT,
        },
        state: "matched",
      });
    vi.mocked(ports.store.recordInboundObservation).mockResolvedValue({
      applicationState: "pending",
      kind: "reply",
      observationId: OBSERVATION,
      outcome: "duplicate",
      sequenceEnrollmentId: ENROLLMENT,
    });

    await expect(
      reduceInboundObservation(ports, input()),
    ).resolves.toMatchObject({ outcome: "applied" });
    expect(ports.identity.findEnrollment).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ provenaEnrollmentId: ENROLLMENT }),
    );
    expect(ports.recordUnattributed).not.toHaveBeenCalled();
    expect(ports.recordReply).toHaveBeenCalledOnce();
  });
});
