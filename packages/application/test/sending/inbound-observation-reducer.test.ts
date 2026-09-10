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
      recordUnattributedInbound: recordUnattributed,
    },
  };
}

describe("reduceInboundObservation", () => {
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

  it("leaves a recorded-only item incomplete when durable unmatched reduction refuses it", async () => {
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
    expect(ports.alerts.raise).not.toHaveBeenCalled();
  });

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
