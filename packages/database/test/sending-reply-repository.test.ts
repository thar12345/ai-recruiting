import { describe, expect, it, vi } from "vitest";

import {
  createSendingReplyRepository,
  type SendingReplyQueryExecutor,
} from "../src/sending-reply-repository.ts";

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

  describe("record_reply_content", () => {
    const request = {
      addressDiffers: false,
      bodyText: "Yes, happy to talk.",
      correlationId,
      externalMessageId: "provider-email-1",
      externalThreadId: "provider-thread-1",
      mailboxAddress: "sender@sending.example.test",
      observationId,
      occurredAt: now,
      providerConnectionId,
      replySenderAddress: "candidate@example.test",
      subject: "Re: Role",
    };

    it.each([
      "already_available",
      "attached",
      "content_conflict",
      "not_found",
      "observation_mismatch",
      "owner_conflict",
    ] as const)("passes the %s outcome through", async (outcome) => {
      const execute = vi.fn<SendingReplyQueryExecutor>(async () => [
        { outcome },
      ]);
      await expect(
        createSendingReplyRepository(execute).recordReplyContent(request),
      ).resolves.toBe(outcome);
      expect(String(execute.mock.calls[0]?.[0]?.join("?"))).toContain(
        "private.record_reply_content(",
      );
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        observationId,
        providerConnectionId,
        "provider-email-1",
        "provider-thread-1",
        "Yes, happy to talk.",
        "Re: Role",
        "candidate@example.test",
        "sender@sending.example.test",
        now,
        false,
        correlationId,
      ]);
    });

    it.each([
      ["a blank body", { bodyText: " \n " }],
      ["a missing provider email id", { externalMessageId: " " }],
      ["an invalid observation id", { observationId: "not-a-uuid" }],
      ["an invalid time", { occurredAt: new Date(Number.NaN) }],
    ])("refuses %s before querying", async (_name, override) => {
      const execute = vi.fn();
      await expect(
        createSendingReplyRepository(execute).recordReplyContent({
          ...request,
          ...override,
        }),
      ).rejects.toThrow("sending_reply_invalid_input");
      expect(execute).not.toHaveBeenCalled();
    });

    it("refuses an unknown outcome", async () => {
      await expect(
        createSendingReplyRepository(
          vi.fn(async () => [{ outcome: "overwritten" }]),
        ).recordReplyContent(request),
      ).rejects.toThrow("sending_reply_invalid_result");
    });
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
