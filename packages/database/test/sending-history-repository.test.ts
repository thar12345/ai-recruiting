import type {
  SendingHistoryResourceClaim,
  SendingMailObservation,
} from "@provena/application";
import { createSendingMailHistoryPageProcessor } from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createSendingHistoryCandidateSource,
  createSendingHistoryRepository,
  SendingHistoryRepositoryError,
  type SendingHistoryQueryExecutor,
  type SendingHistoryResourceCandidate,
} from "../src/sending-history-repository.ts";

const connectionId = "11111111-1111-4111-8111-111111111111";
const campaignId = "22222222-2222-4222-8222-222222222222";
const cursorId = "33333333-3333-4333-8333-333333333333";
const claimToken = "44444444-4444-4444-8444-444444444444";
const now = new Date("2026-09-09T12:00:00.000Z");
const inception = new Date("2026-08-01T00:00:00.000Z");

const candidate: SendingHistoryResourceCandidate = Object.freeze({
  kind: "inbound",
  mailboxEmail: "Sender@Example.com",
  providerCampaignId: campaignId,
  providerConnectionId: connectionId,
  resourceInceptionAt: inception,
});

function claimRequest() {
  return {
    claimToken,
    kinds: ["inbound", "outbound", "attribution"] as const,
    leaseSeconds: 300,
    now,
    overlapMs: 15 * 60 * 1_000,
    workerId: "reconcile-sending-v1",
  };
}

function cursorState(overrides: Record<string, unknown> = {}) {
  return {
    cursor: "page-2",
    kind: "inbound",
    mailboxEmail: "sender@example.com",
    previousCursors: ["page-1"],
    providerCampaignId: campaignId,
    retryAt: null,
    scanLowerBound: "2026-09-08T11:45:00.000Z",
    scanUpperBound: "2026-09-09T11:00:00.000Z",
    schemaVersion: 2,
    ...overrides,
  };
}

function claimed(cursorJson: unknown, watermarkAt: Date | null = null) {
  return [{ cursorId, cursorJson, outcome: "claimed", watermarkAt }];
}

function sqlText(call: readonly unknown[] | undefined): string {
  const strings = call?.[0];
  return Array.isArray(strings) ? strings.join("$") : "";
}

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(SendingHistoryRepositoryError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("sending history cursor repository", () => {
  it("returns a terminal ignored observation without a fabricated observation id", async () => {
    const execute = vi.fn<SendingHistoryQueryExecutor>().mockResolvedValue([
      {
        outcome: "ignored",
        observationId: null,
        applicationState: null,
        kind: null,
        sequenceEnrollmentId: null,
      },
    ]);
    const repository = createSendingHistoryRepository(execute, async () => []);
    await expect(
      repository.recordInboundObservation({
        conflictReason: null,
        correlationId: cursorId,
        deliveryId: null,
        evidenceSha256: "a".repeat(64),
        kind: "unattributed_inbound",
        observedLeadEmail: "personal@example.com",
        observedMailboxAddress: "sender@example.com",
        observedProviderCampaignId: campaignId,
        observedProvenaEnrollmentId: null,
        occurredAt: now,
        providerConnectionId: connectionId,
        providerResourceId: "private-email",
        providerResourceType: "email",
        resourceCreatedAt: now,
        replyContent: {
          addressDiffers: false,
          bodyText: "Synthetic private body",
          contentUnavailable: false,
          externalMessageId: "private-email",
          externalThreadId: null,
          replySenderAddress: "personal@example.com",
          subject: null,
        },
        sequenceEnrollmentId: null,
        source: "reconcile",
        stepOrdinal: null,
      }),
    ).resolves.toEqual({ outcome: "ignored" });
    expect(sqlText(execute.mock.calls[0])).toContain(
      "left join lateral private.load_sending_observation_route",
    );
  });

  it.each([
    { outcome: "admitted", retryAt: null },
    { outcome: "deferred", retryAt: new Date("2026-09-09T12:01:00.000Z") },
    { outcome: "lease_lost", retryAt: null },
  ])("loads protected email admission: $outcome", async (admission) => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(cursorState()))
      .mockResolvedValueOnce([admission]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    await repository.claimNext(claimRequest());
    await expect(
      repository.admitEmailRead({ cursorId, claimToken }),
    ).resolves.toEqual(
      admission.outcome === "deferred"
        ? admission
        : { outcome: admission.outcome },
    );
    expect(sqlText(execute.mock.calls[1])).toContain(
      "private.admit_sending_history_email_read",
    );
    expect(execute.mock.calls[1]?.slice(1)).toEqual([cursorId, claimToken]);
  });

  it.each([
    { outcome: "admitted", retryAt: new Date() },
    { outcome: "deferred", retryAt: null },
    { outcome: "deferred", retryAt: "not-a-date" },
    { outcome: "unknown", retryAt: null },
  ])("refuses malformed admission %j", async (admission) => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(cursorState()))
      .mockResolvedValueOnce([admission]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    await repository.claimNext(claimRequest());
    await expectCode(
      repository.admitEmailRead({ cursorId, claimToken }),
      "invalid_result",
    );
  });

  it("does not request admission for an unowned claim", async () => {
    const execute = vi.fn<SendingHistoryQueryExecutor>();
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    await expectCode(
      repository.admitEmailRead({ cursorId, claimToken }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });
  it("loads bounded database-authored candidates and normalizes identities", async () => {
    const execute = vi.fn<SendingHistoryQueryExecutor>().mockResolvedValue([
      {
        kind: "outbound",
        mailboxEmail: "Sender@Example.com",
        providerCampaignId: campaignId.toUpperCase(),
        providerConnectionId: connectionId.toUpperCase(),
        resourceInceptionAt: inception,
      },
    ]);

    await expect(
      createSendingHistoryCandidateSource(execute)({
        kinds: ["outbound"],
        now,
      }),
    ).resolves.toEqual([
      { ...candidate, kind: "outbound", mailboxEmail: "sender@example.com" },
    ]);
    expect(sqlText(execute.mock.calls[0])).toContain(
      "private.list_sending_history_resources",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([["outbound"], 150, now]);
  });

  it("rejects malformed database-authored candidates", async () => {
    const execute = vi.fn<SendingHistoryQueryExecutor>().mockResolvedValue([
      {
        kind: "outbound",
        mailboxEmail: "sender@example.com",
        providerCampaignId: "not-a-uuid",
        providerConnectionId: connectionId,
        resourceInceptionAt: inception,
      },
    ]);
    await expectCode(
      createSendingHistoryCandidateSource(execute)({
        kinds: ["outbound"],
        now,
      }),
      "invalid_result",
    );
  });

  it("durably freezes a first full-history scan before returning its claim", async () => {
    let frozen: unknown = null;
    let claims = 0;
    const execute = vi.fn<SendingHistoryQueryExecutor>(
      async (strings, ...values) => {
        const sql = strings.join("?");
        if (sql.includes("private.claim_sending_resource_cursor")) {
          claims += 1;
          return claimed(claims === 1 ? null : frozen);
        }
        if (sql.includes("private.settle_sending_resource_cursor")) {
          frozen = JSON.parse(String(values[2]));
          expect(values[4]).toBe("history_scan_initialized");
          return [{ outcome: "settled" }];
        }
        throw new Error("unexpected query");
      },
    );
    const source = vi.fn(async () => [candidate]);

    const result = await createSendingHistoryRepository(
      execute,
      source,
    ).claimNext(claimRequest());

    expect(result).toMatchObject({
      cursor: null,
      cursorId,
      mailboxEmail: "sender@example.com",
      scanLowerBound: inception,
      scanUpperBound: now,
      watermarkAt: null,
    });
    expect(claims).toBe(2);
    expect(frozen).toMatchObject({
      cursor: null,
      previousCursors: [],
      retryAt: null,
      scanLowerBound: inception.toISOString(),
      scanUpperBound: now.toISOString(),
    });
    expect(sqlText(execute.mock.calls[0])).toContain(
      "private.claim_sending_resource_cursor",
    );
    expect(String(execute.mock.calls[0]?.[2])).toMatch(
      /^sending_history_v1:inbound:[0-9a-f]{64}$/u,
    );
  });

  it("resumes an existing frozen page without changing its bounds", async () => {
    const watermark = new Date("2026-09-08T12:00:00.000Z");
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue(claimed(cursorState(), watermark));

    const result = await createSendingHistoryRepository(execute, async () => [
      candidate,
    ]).claimNext(claimRequest());

    expect(result).toMatchObject({
      cursor: "page-2",
      previousCursors: ["page-1"],
      scanLowerBound: new Date("2026-09-08T11:45:00.000Z"),
      scanUpperBound: new Date("2026-09-09T11:00:00.000Z"),
      watermarkAt: watermark,
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("tries the next oldest candidate when a resource lease is held", async () => {
    const second = { ...candidate, kind: "outbound" as const };
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce([
        {
          cursorId: null,
          cursorJson: null,
          outcome: "unavailable",
          watermarkAt: null,
        },
      ])
      .mockResolvedValueOnce(claimed(cursorState({ kind: "outbound" })));

    const result = await createSendingHistoryRepository(execute, async () => [
      candidate,
      second,
    ]).claimNext(claimRequest());

    expect(result?.kind).toBe("outbound");
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("checkpoints the next token while retaining the frozen scan", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(cursorState()))
      .mockResolvedValueOnce([{ outcome: "settled" }]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    const claim = await repository.claimNext(claimRequest());

    await expect(
      repository.settle({
        claimToken,
        cursorId,
        errorCode: null,
        now,
        progress: {
          cursor: "page-3",
          scanLowerBound: claim!.scanLowerBound,
          scanUpperBound: claim!.scanUpperBound,
          watermarkAt: null,
        },
        retryAt: null,
      }),
    ).resolves.toBe("settled");

    const settlement = execute.mock.calls[1]!;
    expect(sqlText(settlement)).toContain(
      "private.settle_sending_resource_cursor",
    );
    expect(JSON.parse(String(settlement[3]))).toMatchObject({
      cursor: "page-3",
      previousCursors: ["page-1", "page-2"],
      retryAt: null,
      scanLowerBound: "2026-09-08T11:45:00.000Z",
      scanUpperBound: "2026-09-09T11:00:00.000Z",
    });
  });

  it("advances a watermark only when the scan is exhausted", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(cursorState()))
      .mockResolvedValueOnce([{ outcome: "settled" }]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    const claim = await repository.claimNext(claimRequest());

    await repository.settle({
      claimToken,
      cursorId,
      errorCode: null,
      now,
      progress: {
        cursor: null,
        scanLowerBound: null,
        scanUpperBound: null,
        watermarkAt: claim!.scanUpperBound,
      },
      retryAt: null,
    });

    const settlement = execute.mock.calls[1]!;
    expect(JSON.parse(String(settlement[3]))).toMatchObject({
      cursor: null,
      previousCursors: [],
      scanLowerBound: null,
      scanUpperBound: null,
    });
    expect(settlement[4]).toEqual(claim!.scanUpperBound);
  });

  it("fails closed on malformed durable state", async () => {
    const malformed = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue(claimed({ cursor: "page-2" }));
    await expectCode(
      createSendingHistoryRepository(malformed, async () => [
        candidate,
      ]).claimNext(claimRequest()),
      "invalid_result",
    );
  });

  it("preserves the exact frozen page and schedules a future retry", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(cursorState()))
      .mockResolvedValueOnce([{ outcome: "settled" }]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    await repository.claimNext(claimRequest());
    const retryAt = new Date(now.valueOf() + 60_000);
    await expect(
      repository.settle({
        claimToken,
        cursorId,
        errorCode: "email_endpoint_rate_limited",
        now,
        progress: null,
        retryAt,
      }),
    ).resolves.toBe("settled");

    expect(JSON.parse(String(execute.mock.calls[1]?.[3]))).toEqual({
      ...cursorState(),
      retryAt: retryAt.toISOString(),
    });
  });

  it("releases a not-yet-due retry without returning provider work", async () => {
    const retryAt = new Date(now.valueOf() + 60_000);
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(
        claimed(cursorState({ retryAt: retryAt.toISOString() })),
      )
      .mockResolvedValueOnce([{ outcome: "settled" }]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);

    await expect(repository.claimNext(claimRequest())).resolves.toBeNull();
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.[5]).toBe("history_retry_pending");
    expect(JSON.parse(String(execute.mock.calls[1]?.[3]))).toMatchObject({
      cursor: "page-2",
      retryAt: retryAt.toISOString(),
      scanUpperBound: "2026-09-09T11:00:00.000Z",
    });
  });

  it("returns an expired retry with its original frozen bounds", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue(
        claimed(
          cursorState({ retryAt: new Date(now.valueOf() - 1).toISOString() }),
        ),
      );
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);

    await expect(repository.claimNext(claimRequest())).resolves.toMatchObject({
      cursor: "page-2",
      scanLowerBound: new Date("2026-09-08T11:45:00.000Z"),
      scanUpperBound: new Date("2026-09-09T11:00:00.000Z"),
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("accepts legacy cursor state and upgrades it on settlement", async () => {
    const legacy: Record<string, unknown> = cursorState();
    delete legacy.retryAt;
    legacy.schemaVersion = 1;
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValueOnce(claimed(legacy))
      .mockResolvedValueOnce([{ outcome: "settled" }]);
    const repository = createSendingHistoryRepository(execute, async () => [
      candidate,
    ]);
    await repository.claimNext(claimRequest());
    await repository.settle({
      claimToken,
      cursorId,
      errorCode: "history_page_failed",
      now,
      progress: null,
      retryAt: null,
    });

    expect(JSON.parse(String(execute.mock.calls[1]?.[3]))).toMatchObject({
      retryAt: null,
      schemaVersion: 2,
    });
  });
});

const claim: SendingHistoryResourceClaim = Object.freeze({
  cursor: null,
  cursorId,
  kind: "inbound",
  mailboxEmail: "sender@example.com",
  previousCursors: Object.freeze([]),
  providerCampaignId: campaignId,
  providerConnectionId: connectionId,
  scanLowerBound: inception,
  scanUpperBound: now,
  watermarkAt: null,
});

function mail(
  overrides: Partial<SendingMailObservation> = {},
): SendingMailObservation {
  return Object.freeze({
    bodyHtml: null,
    bodyText: "A synthetic reply.",
    campaignId,
    createdAt: "2026-09-09T10:00:00.000Z",
    direction: "inbound",
    externalConversationId: "thread-1",
    externalMessageId: "message-id-1",
    fromEmail: "candidate@example.com",
    id: "55555555-5555-4555-8555-555555555555",
    leadEmail: "candidate@example.com",
    leadId: "66666666-6666-4666-8666-666666666666",
    mailboxEmail: "sender@example.com",
    occurredAt: "2026-09-09T09:59:00.000Z",
    providerStep: "2",
    rawType: 2,
    subject: "Re: Synthetic role",
    toEmails: Object.freeze(["sender@example.com"]),
    ...overrides,
  });
}

describe("sending history page repository", () => {
  it("reduces missed outbound sends atomically instead of only staging observations", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue([{ observationsPersisted: 1, outcomeGuard: 1 }]);
    const repository = createSendingHistoryRepository(execute, async () => []);
    await expect(
      repository.commitPage({
        claim: { ...claim, kind: "outbound" },
        direction: "outbound",
        observations: [mail({ direction: "outbound", providerStep: "0_0_0" })],
        observedAt: now,
      }),
    ).resolves.toEqual({ observationsPersisted: 1 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(sqlText(execute.mock.calls[0])).toContain(
      "private.recover_outbound_history_send",
    );
    expect(sqlText(execute.mock.calls[0])).not.toContain(
      "private.record_sending_observation",
    );
    expect(JSON.parse(String(execute.mock.calls[0]?.[1]))[0]).toMatchObject({
      id: mail().id,
      providerStep: "0_0_0",
      evidenceSha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
    });
  });

  it("records a complete page through one atomic source-neutral statement", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue([{ observationsPersisted: 2, outcomeGuard: 1 }]);
    const repository = createSendingHistoryRepository(execute, async () => []);

    await expect(
      repository.commitPage({
        claim,
        direction: "inbound",
        observations: [
          mail(),
          mail({ id: "77777777-7777-4777-8777-777777777777" }),
        ],
        observedAt: now,
      }),
    ).resolves.toEqual({ observationsPersisted: 2 });

    expect(execute).toHaveBeenCalledTimes(1);
    const call = execute.mock.calls[0]!;
    expect(sqlText(call)).toContain("pg_catalog.jsonb_array_elements");
    expect(sqlText(call)).toContain("private.record_sending_observation");
    expect(sqlText(call)).toContain("'reconcile'");
    expect(sqlText(call)).toContain("= pg_catalog.count(*)");
    expect(sqlText(call)).toContain("then 1 else 0");
    const payload = JSON.parse(String(call[1]));
    expect(payload).toHaveLength(2);
    expect(payload[0]).toMatchObject({
      contentUnavailable: false,
      evidenceSha256: expect.stringMatching(/^[0-9a-f]{64}$/u),
      stepOrdinal: 2,
    });
  });

  it("reports only newly inserted facts and fails closed on invalid scope", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue([{ observationsPersisted: 0, outcomeGuard: 1 }]);
    const repository = createSendingHistoryRepository(execute, async () => []);

    await expect(
      repository.commitPage({
        claim,
        direction: "inbound",
        observations: [mail()],
        observedAt: now,
      }),
    ).resolves.toEqual({ observationsPersisted: 0 });
    await expectCode(
      repository.commitPage({
        claim,
        direction: "inbound",
        observations: [mail({ mailboxEmail: "other@example.com" })],
        observedAt: now,
      }),
      "invalid_input",
    );
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("does not accept an impossible aggregate from the database", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue([{ observationsPersisted: 2, outcomeGuard: 1 }]);
    await expectCode(
      createSendingHistoryRepository(execute, async () => []).commitPage({
        claim,
        direction: "inbound",
        observations: [mail()],
        observedAt: now,
      }),
      "invalid_result",
    );
  });

  it("fails a not-found page atomically without reporting advancement", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockRejectedValue(new Error("simulated outcome guard"));
    const repository = createSendingHistoryRepository(execute, async () => []);
    const provider = {
      fetchInboundPage: vi.fn(),
      fetchOutboundPage: vi.fn(async () => ({
        outcome: "accepted" as const,
        value: {
          items: [mail({ direction: "outbound" })],
          nextCursor: null,
          pagination: "exhausted" as const,
        },
      })),
    };

    await expect(
      createSendingMailHistoryPageProcessor(
        provider,
        repository,
        "outbound",
      ).processPage(
        { ...claim, kind: "outbound" },
        {
          deadlineAt: new Date(now.valueOf() + 60_000),
          now,
          overlapFrom: claim.scanLowerBound,
          pageSize: 100,
        },
      ),
    ).resolves.toEqual({
      errorCode: "history_page_persist_failed",
      outcome: "incomplete",
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("refuses an unexpected observation outcome aggregate", async () => {
    const execute = vi
      .fn<SendingHistoryQueryExecutor>()
      .mockResolvedValue([{ observationsPersisted: 1, outcomeGuard: 0 }]);

    await expectCode(
      createSendingHistoryRepository(execute, async () => []).commitPage({
        claim,
        direction: "inbound",
        observations: [mail()],
        observedAt: now,
      }),
      "invalid_result",
    );
  });
});
