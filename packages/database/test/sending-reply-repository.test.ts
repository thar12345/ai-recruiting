import { describe, expect, it, vi } from "vitest";

import { createSendingReplyRepository } from "../src/sending-reply-repository.ts";

const enrollmentId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const deliveryId = "33333333-3333-4333-8333-333333333333";
const correlationId = "44444444-4444-4444-8444-444444444444";
const messageId = "55555555-5555-4555-8555-555555555555";
const companyId = "66666666-6666-4666-8666-666666666666";
const roleId = "77777777-7777-4777-8777-777777777777";
const candidacyId = "88888888-8888-4888-8888-888888888888";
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
      correlationId,
      deliveryId,
      externalMessageId: null,
      observationId,
      occurredAt: now,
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
        correlationId,
        deliveryId,
        externalMessageId: null,
        observationId,
        occurredAt: now,
        sequenceEnrollmentId: enrollmentId,
        subject: null,
      }),
    ).resolves.toEqual({ outcome: "observation_mismatch" });
  });

  it("maps claimed owner IDs and settles the exact generation", async () => {
    const execute = vi.fn(async (strings: TemplateStringsArray) => {
      const sql = strings.join("?");
      return sql.includes("claim_reply_classification_handoffs")
        ? [
            {
              candidacyId,
              companyId,
              correlationId,
              dispatchAttempt: 1,
              dispatchGeneration: 2,
              messageId,
              roleId,
            },
          ]
        : [{ outcome: "published" }];
    });
    const repository = createSendingReplyRepository(execute);
    await expect(repository.claimDue({ batchSize: 50, now })).resolves.toEqual([
      {
        candidacyId,
        companyId,
        correlationId,
        dispatchAttempt: 1,
        dispatchGeneration: 2,
        messageId,
        roleId,
      },
    ]);
    await repository.settle({
      dispatchGeneration: 2,
      messageId,
      now,
      outcome: "announced",
    });
    expect(execute.mock.calls[1]?.slice(1)).toContain(2);
  });
});
