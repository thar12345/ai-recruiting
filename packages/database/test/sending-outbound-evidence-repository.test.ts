import { describe, expect, it, vi } from "vitest";

import {
  createSendingOutboundEvidenceRepository,
  SendingOutboundEvidenceRepositoryError,
  type SendingOutboundEvidenceQueryExecutor,
} from "../src/sending-outbound-evidence-repository.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const observationId = "22222222-2222-4222-8222-222222222222";
const acknowledgedAt = new Date("2026-09-10T12:05:00.000Z");
const evidence = Object.freeze({
  bodyText: "Exact body",
  createdAt: new Date("2026-09-10T12:00:05.000Z"),
  externalMessageId: "message-1",
  mailboxAddress: "Sender@Example.test",
  occurredAt: new Date("2026-09-10T12:00:00.000Z"),
  providerCampaignId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
  providerResourceId: "resource-1",
  providerStep: "1",
  recipientAddress: "Lead@Example.test",
  subject: "Exact subject",
});

describe("sending outbound evidence repository", () => {
  it("persists attributed evidence with canonical scope", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValue([{ outcome: "acknowledged" }]);
    const repository = createSendingOutboundEvidenceRepository(execute);

    await expect(
      repository.acknowledgeEvidence({
        acknowledgedAt,
        disposition: "attributed",
        evidence,
        observationIds: [observationId],
        providerConnectionId: connectionId,
        reasonCode: null,
      }),
    ).resolves.toEqual({ outcome: "acknowledged" });
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      connectionId,
      "resource-1",
      "message-1",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      "sender@example.test",
      "lead@example.test",
      "1",
      "Exact subject",
      "Exact body",
      evidence.occurredAt,
      evidence.createdAt,
      "attributed",
      [observationId],
      null,
      acknowledgedAt,
    ]);
  });

  it("persists unresolved unobserved evidence and preserves nullable content", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValue([{ outcome: "already_acknowledged" }]);
    const repository = createSendingOutboundEvidenceRepository(execute);

    await expect(
      repository.acknowledgeEvidence({
        acknowledgedAt,
        disposition: "unresolved",
        evidence: { ...evidence, bodyText: null, providerCampaignId: null },
        observationIds: [],
        providerConnectionId: connectionId,
        reasonCode: "send_callback_unobserved",
      }),
    ).resolves.toEqual({ outcome: "already_acknowledged" });
    expect(execute.mock.calls[0]?.slice(1)[3]).toBeNull();
    expect(execute.mock.calls[0]?.slice(1)[8]).toBeNull();
  });

  it("fails closed on invalid attribution and malformed database outcomes", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValue([{ outcome: "invented" }]);
    const repository = createSendingOutboundEvidenceRepository(execute);

    await expect(
      repository.acknowledgeEvidence({
        acknowledgedAt,
        disposition: "attributed",
        evidence,
        observationIds: [],
        providerConnectionId: connectionId,
        reasonCode: null,
      }),
    ).rejects.toBeInstanceOf(SendingOutboundEvidenceRepositoryError);
    expect(execute).not.toHaveBeenCalled();

    await expect(
      repository.acknowledgeEvidence({
        acknowledgedAt,
        disposition: "unresolved",
        evidence: {
          ...evidence,
          createdAt: new Date("2026-09-10T12:06:00.000Z"),
        },
        observationIds: [],
        providerConnectionId: connectionId,
        reasonCode: "send_callback_unobserved",
      }),
    ).rejects.toBeInstanceOf(SendingOutboundEvidenceRepositoryError);
    expect(execute).not.toHaveBeenCalled();

    await expect(
      repository.acknowledgeEvidence({
        acknowledgedAt,
        disposition: "unresolved",
        evidence,
        observationIds: [observationId],
        providerConnectionId: connectionId,
        reasonCode: "evidence_not_found",
      }),
    ).rejects.toBeInstanceOf(SendingOutboundEvidenceRepositoryError);
  });

  it("redacts expired private content through a bounded count-only command", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValue([{ redacted: 17 }]);
    const repository = createSendingOutboundEvidenceRepository(execute);

    await expect(
      repository.redactExpiredSendingOutboundEvidence({
        batchSize: 250,
        now: acknowledgedAt,
      }),
    ).resolves.toBe(17);
    expect(execute.mock.calls[0]?.slice(1)).toEqual([250, acknowledgedAt]);

    await expect(
      repository.redactExpiredSendingOutboundEvidence({
        batchSize: 501,
        now: acknowledgedAt,
      }),
    ).rejects.toBeInstanceOf(SendingOutboundEvidenceRepositoryError);
  });

  it("rejects any private content projected beside a closed outcome", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValue([
        { bodyText: "must not cross the boundary", outcome: "acknowledged" },
      ]);

    await expect(
      createSendingOutboundEvidenceRepository(execute).acknowledgeEvidence({
        acknowledgedAt,
        disposition: "unresolved",
        evidence,
        observationIds: [],
        providerConnectionId: connectionId,
        reasonCode: "send_callback_unobserved",
      }),
    ).rejects.toBeInstanceOf(SendingOutboundEvidenceRepositoryError);
  });
});

describe("retained attribution repository", () => {
  it("returns identifiers and closed outcomes only", async () => {
    const execute = vi
      .fn<SendingOutboundEvidenceQueryExecutor>()
      .mockResolvedValueOnce([{ evidenceId: observationId }])
      .mockResolvedValueOnce([{ outcome: "attributed" }]);
    const store = createSendingOutboundEvidenceRepository(execute);
    await expect(
      store.listRetryableSendingAttribution({ limit: 50, now: acknowledgedAt }),
    ).resolves.toEqual([observationId]);
    await expect(
      store.retryRetainedSendingAttribution({
        evidenceId: observationId,
        now: acknowledgedAt,
      }),
    ).resolves.toBe("attributed");
    expect(execute.mock.calls.map((call) => call.slice(1))).toEqual([
      [50, acknowledgedAt],
      [observationId, acknowledgedAt],
    ]);
  });
  it.each(
    [
      [],
      [{ outcome: "sent" }],
      [{ outcome: "attributed", body: "private" }],
      [{ outcome: "attributed" }, { outcome: "attributed" }],
    ].map((rows) => ({ rows })),
  )("rejects an invalid repair result: %j", async ({ rows }) => {
    const store = createSendingOutboundEvidenceRepository(
      vi.fn().mockResolvedValue(rows),
    );
    await expect(
      store.retryRetainedSendingAttribution({
        evidenceId: observationId,
        now: acknowledgedAt,
      }),
    ).rejects.toThrow(SendingOutboundEvidenceRepositoryError);
  });
  it.each(
    [
      [{ evidenceId: "invalid" }],
      [{ evidenceId: observationId, body: "private" }],
      [{ evidenceId: observationId }, { evidenceId: observationId }],
    ].map((rows) => ({ rows })),
  )("rejects unsafe or duplicate due rows: %j", async ({ rows }) => {
    const store = createSendingOutboundEvidenceRepository(
      vi.fn().mockResolvedValue(rows),
    );
    await expect(
      store.listRetryableSendingAttribution({ limit: 50, now: acknowledgedAt }),
    ).rejects.toThrow(SendingOutboundEvidenceRepositoryError);
  });
  it("validates bounds and hides driver errors", async () => {
    const execute = vi
      .fn()
      .mockRejectedValue(new Error("private provider content"));
    const store = createSendingOutboundEvidenceRepository(execute);
    await expect(
      store.listRetryableSendingAttribution({
        limit: 101,
        now: acknowledgedAt,
      }),
    ).rejects.toThrow(SendingOutboundEvidenceRepositoryError);
    expect(execute).not.toHaveBeenCalled();
    await expect(
      store.retryRetainedSendingAttribution({
        evidenceId: observationId,
        now: acknowledgedAt,
      }),
    ).rejects.toThrow("Sending outbound evidence repository failure.");
  });
});
