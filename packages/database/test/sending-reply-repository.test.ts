import { describe, expect, it, vi } from "vitest";

import { createSendingReplyRepository } from "../src/sending-reply-repository.ts";

const enrollmentId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const deliveryId = "33333333-3333-4333-8333-333333333333";
const correlationId = "44444444-4444-4444-8444-444444444444";
const messageId = "55555555-5555-4555-8555-555555555555";
const providerCampaignId = "66666666-6666-4666-8666-666666666666";
const providerConnectionId = "77777777-7777-4777-8777-777777777777";
const now = new Date("2026-09-09T12:00:00Z");

describe("sending reply repository", () => {
  it("preserves a nullable provider message id for record_reply", async () => {
    const execute = vi.fn(async () => [
      {
        handoffState: "pending",
        heldWithoutControlCount: 0,
        messageId,
        outboxEventId: observationId,
        outcome: "recorded",
        queuedControlCount: 1,
      },
    ]);
    const repository = createSendingReplyRepository(execute);
    await repository.recordReply({
      addressDiffers: false,
      bodyText: "",
      contentUnavailable: true,
      correlationId,
      deliveryId,
      externalMessageId: null,
      externalThreadId: null,
      leadEmail: "candidate@example.test",
      mailboxAddress: "sender@sending.example.test",
      observationId,
      occurredAt: now,
      providerCampaignInternalId: providerCampaignId,
      providerConnectionId,
      provenaEnrollmentId: null,
      replySenderAddress: "candidate@example.test",
      sequenceEnrollmentId: enrollmentId,
      subject: null,
    });
    expect(execute.mock.calls[0]?.slice(1)).toContain(null);
  });

  it("returns observation mismatch without manufacturing message identity", async () => {
    const repository = createSendingReplyRepository(
      vi.fn(async () => [{ outcome: "observation_mismatch" }]),
    );
    await expect(
      repository.recordReply({
        addressDiffers: false,
        bodyText: "",
        contentUnavailable: true,
        correlationId,
        deliveryId,
        externalMessageId: null,
        externalThreadId: null,
        leadEmail: "candidate@example.test",
        mailboxAddress: "sender@sending.example.test",
        observationId,
        occurredAt: now,
        providerCampaignInternalId: providerCampaignId,
        providerConnectionId,
        provenaEnrollmentId: enrollmentId,
        replySenderAddress: "candidate@example.test",
        sequenceEnrollmentId: enrollmentId,
        subject: null,
      }),
    ).resolves.toEqual({ outcome: "observation_mismatch" });
  });

  it("maps durable recovery generations without requiring owner ids", async () => {
    const outboxEventId = "99999999-9999-4999-8999-999999999999";
    const repository = createSendingReplyRepository(
      vi.fn(async () => [
        {
          dispatchGeneration: 3,
          messageId,
          outcome: "queued",
          outboxEventId,
        },
      ]),
    );
    await expect(
      repository.recoverDue({ batchSize: 10, now }),
    ).resolves.toEqual([
      {
        dispatchGeneration: 3,
        messageId,
        outcome: "queued",
        outboxEventId,
      },
    ]);
  });

  it("exposes explicit bounded backfill outcomes", async () => {
    const repository = createSendingReplyRepository(
      vi.fn(async () => [
        {
          dispatchGeneration: 9,
          outcome: "backfill_budget_exhausted",
          outboxEventId: null,
        },
      ]),
    );
    await expect(
      repository.backfill({ correlationId, messageId, now }),
    ).resolves.toEqual({
      dispatchGeneration: 9,
      outcome: "backfill_budget_exhausted",
      outboxEventId: null,
    });
  });
});
