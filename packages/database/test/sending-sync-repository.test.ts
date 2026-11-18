import type { InboxWarmupWrite } from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createSendingSyncRepository,
  SendingSyncRepositoryError,
  sendingSyncStoreFor,
  type SendingSyncQueryExecutor,
} from "../src/sending-sync-repository.js";

const sendingInboxId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const sendingDomainId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const providerMappingId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const observedAt = new Date("2026-09-10T15:00:00.000Z");
const warmupStartedAt = new Date("2026-09-05T06:00:00.000Z");

function observation(
  overrides: Record<string, unknown> = {},
): InboxWarmupWrite {
  return {
    origin: "provisioned",
    healthStatus: "healthy",
    observedAt,
    providerReportedDailyCap: 30,
    sendingInboxId,
    setupPending: false,
    slowRampEnabled: true,
    warmupHealthScore: 95,
    warmupInboxCount: 124,
    warmupSentCount: 130,
    warmupStartedAt,
    warmupStatus: "warming",
    ...overrides,
  } as InboxWarmupWrite;
}

function candidateRow(overrides: Record<string, unknown> = {}) {
  return {
    email: "sample@sync-lane.example.invalid",
    origin: "provisioned",
    identityRevision: "1",
    firstName: "Sample",
    hasSent: false,
    lastHealthSyncAt: null,
    lastName: "Mailbox",
    providerMappingId: null,
    sendingDomainId,
    sendingInboxId,
    title: "Sample Title",
    warmupStatus: "not_started",
    ...overrides,
  };
}

function sqlText(execute: ReturnType<typeof vi.fn<SendingSyncQueryExecutor>>) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

async function expectRepositoryError(
  promise: Promise<unknown>,
  code: SendingSyncRepositoryError["code"],
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(SendingSyncRepositoryError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("sending sync repository list", () => {
  it("lists the candidates the function returns, in its order", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue([
      candidateRow(),
      candidateRow({
        lastHealthSyncAt: observedAt,
        providerMappingId,
        sendingInboxId: sendingDomainId,
        warmupStatus: "warming",
      }),
    ]);

    const listed = await createSendingSyncRepository(
      execute,
    ).listMailboxesForSync({ limit: 25 });

    expect(listed).toEqual([
      expect.objectContaining({ providerMappingId: null, sendingInboxId }),
      expect.objectContaining({
        lastHealthSyncAt: observedAt,
        providerMappingId,
        warmupStatus: "warming",
      }),
    ]);
    expect(Object.isFrozen(listed)).toBe(true);
    expect(sqlText(execute)).toContain(
      "from private.list_sending_inboxes_for_provider_sync(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([25]);
  });

  it("uses the bounded initial client mailbox reader only when explicitly requested", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([
        candidateRow({ origin: "client_connected", sendingDomainId: null }),
      ]);
    const listed = await createSendingSyncRepository(
      execute,
    ).listMailboxesForSync({
      limit: 10,
      onlyUnobservedClientConnections: true,
    });
    expect(listed[0]?.origin).toBe("client_connected");
    expect(sqlText(execute)).toContain(
      "private.list_client_mailboxes_needing_initial_sync",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([10]);
  });

  it("refuses an oversized initial observation batch before querying", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>();
    await expectRepositoryError(
      createSendingSyncRepository(execute).listMailboxesForSync({
        limit: 11,
        onlyUnobservedClientConnections: true,
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("lists a company mailbox without a purchased domain", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([
        candidateRow({ origin: "client_connected", sendingDomainId: null }),
      ]);
    await expect(
      createSendingSyncRepository(execute).listMailboxesForSync({ limit: 1 }),
    ).resolves.toEqual([
      expect.objectContaining({
        origin: "client_connected",
        sendingDomainId: null,
      }),
    ]);
  });

  it("returns an empty list when nothing is due", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue([]);

    await expect(
      createSendingSyncRepository(execute).listMailboxesForSync({ limit: 1 }),
    ).resolves.toEqual([]);
  });

  it.each([0, 101, 2.5, Number.NaN])(
    "refuses a batch size of %s before querying",
    async (limit) => {
      const execute = vi.fn<SendingSyncQueryExecutor>();

      await expectRepositoryError(
        createSendingSyncRepository(execute).listMailboxesForSync({ limit }),
        "invalid_input",
      );
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an unknown origin", [candidateRow({ origin: "imported" })]],
    [
      "a provisioned mailbox without a domain",
      [candidateRow({ sendingDomainId: null })],
    ],
    [
      "a client mailbox with a purchased domain",
      [candidateRow({ origin: "client_connected" })],
    ],
    ["an extra column", [candidateRow({ dailyCap: 30 })]],
    [
      "a missing column",
      [
        {
          firstName: "Sample",
          hasSent: false,
          lastHealthSyncAt: null,
          lastName: "Mailbox",
          providerMappingId: null,
          sendingDomainId,
          sendingInboxId,
          title: "Sample Title",
          warmupStatus: "not_started",
        },
      ],
    ],
    [
      "a status outside the inbox enum",
      [candidateRow({ warmupStatus: "live" })],
    ],
    ["a blank address", [candidateRow({ email: " " })]],
    ["a non-boolean sent flag", [candidateRow({ hasSent: "f" })]],
    ["a malformed mapping id", [candidateRow({ providerMappingId: "map-1" })]],
    ["a string sync time", [candidateRow({ lastHealthSyncAt: "2026-09-10" })]],
    ["a non-array answer", candidateRow()],
  ])("rejects an answer with %s", async (_label, rows) => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createSendingSyncRepository(execute).listMailboxesForSync({ limit: 10 }),
      "invalid_result",
    );
  });

  it("reports a failing query as an outage", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));

    await expectRepositoryError(
      createSendingSyncRepository(execute).listMailboxesForSync({ limit: 10 }),
      "query_failed",
    );
  });
});

describe("sending sync repository observation", () => {
  it("accepts a connected mailbox health observation without a fabricated warmup clock", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([{ domainStatus: null, inboxStatus: "ready" }]);
    await expect(
      createSendingSyncRepository(execute).recordSendingInboxObservation(
        observation({
          origin: "client_connected",
          warmupStatus: "ready",
          warmupStartedAt: null,
          warmupHealthScore: null,
        }),
      ),
    ).resolves.toEqual({ domainStatus: null, inboxStatus: "ready" });
  });

  it("sends every field to the function in its parameter order", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([{ domainStatus: "ready", inboxStatus: "ready" }]);

    await expect(
      createSendingSyncRepository(execute).recordSendingInboxObservation(
        observation(),
      ),
    ).resolves.toEqual({ domainStatus: "ready", inboxStatus: "ready" });
    expect(sqlText(execute)).toContain(
      "from private.record_sending_inbox_observation(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      sendingInboxId,
      "warming",
      "healthy",
      warmupStartedAt,
      95,
      130,
      124,
      30,
      true,
      false,
      observedAt,
    ]);
  });

  it("passes nulls through for a mailbox with no clock or readings", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([
        { domainStatus: "provisioning", inboxStatus: "not_started" },
      ]);

    await createSendingSyncRepository(execute).recordSendingInboxObservation(
      observation({
        healthStatus: "setup_pending",
        providerReportedDailyCap: null,
        setupPending: true,
        warmupHealthScore: null,
        warmupInboxCount: null,
        warmupSentCount: null,
        warmupStartedAt: null,
        warmupStatus: "not_started",
      }),
    );
    expect(execute.mock.calls[0]?.slice(4, 9)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(execute.mock.calls[0]?.[10]).toBe(true);
  });

  it.each([
    ["a warming status without a clock", { warmupStartedAt: null }],
    [
      "a paused status without a clock",
      { warmupStartedAt: null, warmupStatus: "paused" },
    ],
    ["a retiring status", { warmupStatus: "retired" }],
    ["a status outside the enum", { warmupStatus: "live" }],
    ["a health label with a space", { healthStatus: "Spam Folder" }],
    ["a health label above the cap", { healthStatus: `a${"b".repeat(64)}` }],
    ["a score above one hundred", { warmupHealthScore: 101 }],
    ["a negative score", { warmupHealthScore: -1 }],
    ["a fractional score", { warmupHealthScore: 70.5 }],
    ["a negative sent count", { warmupSentCount: -1 }],
    ["a negative inbox count", { warmupInboxCount: -1 }],
    [
      "a sent count above the integer ceiling",
      { warmupSentCount: 2_147_483_648 },
    ],
    ["a cap of zero", { providerReportedDailyCap: 0 }],
    ["a cap above the smallint ceiling", { providerReportedDailyCap: 32_768 }],
    ["a null slow-ramp flag", { slowRampEnabled: null }],
    ["a string setup flag", { setupPending: "false" }],
    ["an invalid observation time", { observedAt: new Date(Number.NaN) }],
    ["an invalid start time", { warmupStartedAt: new Date(Number.NaN) }],
    ["a malformed mailbox id", { sendingInboxId: "mailbox-1" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<SendingSyncQueryExecutor>();

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxObservation(
        observation(overrides),
      ),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    [
      "two rows",
      [
        { domainStatus: "ready", inboxStatus: "ready" },
        { domainStatus: "ready", inboxStatus: "ready" },
      ],
    ],
    [
      "an extra column",
      [{ domainStatus: "ready", inboxStatus: "ready", updated: true }],
    ],
    ["a missing column", [{ inboxStatus: "ready" }]],
    [
      "an inbox status outside the enum",
      [{ domainStatus: "ready", inboxStatus: "live" }],
    ],
    [
      "a domain status outside the enum",
      [{ domainStatus: "ordered", inboxStatus: "ready" }],
    ],
    ["a non-string status", [{ domainStatus: null, inboxStatus: "ready" }]],
  ])("rejects an answer with %s", async (_label, rows) => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxObservation(
        observation(),
      ),
      "invalid_result",
    );
  });

  it("reports the function's own refusal as a failed query", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockRejectedValue(new Error("A retired mailbox is not observed."));

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxObservation(
        observation(),
      ),
      "query_failed",
    );
  });

  it("throws the caller's error class when one is supplied", async () => {
    class LaneError extends Error {}
    const execute = vi.fn<SendingSyncQueryExecutor>();

    await expect(
      createSendingSyncRepository(
        execute,
        () => new LaneError(),
      ).recordSendingInboxObservation(observation({ warmupHealthScore: 101 })),
    ).rejects.toBeInstanceOf(LaneError);
  });
});

describe("sending sync repository provisioning", () => {
  it("records the mailbox under its address and returns the mapping", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([{ providerMappingId }]);

    await expect(
      createSendingSyncRepository(execute).recordSendingInboxProvisioned({
        externalId: "sample@sync-lane.example.invalid",
        sendingInboxId,
      }),
    ).resolves.toEqual({ providerMappingId });
    expect(sqlText(execute)).toContain(
      "private.record_sending_inbox_provisioned(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      sendingInboxId,
      "sample@sync-lane.example.invalid",
    ]);
  });

  it.each([
    ["a blank external id", { externalId: "  " }],
    ["a malformed mailbox id", { sendingInboxId: "mailbox-1" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = vi.fn<SendingSyncQueryExecutor>();

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxProvisioned({
        externalId: "sample@sync-lane.example.invalid",
        sendingInboxId,
        ...overrides,
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["a null mapping", [{ providerMappingId: null }]],
    ["a malformed mapping id", [{ providerMappingId: "map-1" }]],
    ["an extra column", [{ providerMappingId, sendingInboxId }]],
  ])("rejects a provisioning answer with %s", async (_label, rows) => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxProvisioned({
        externalId: "sample@sync-lane.example.invalid",
        sendingInboxId,
      }),
      "invalid_result",
    );
  });

  it("reports a mismatched address as a failed query", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockRejectedValue(
        new Error("A mailbox is provisioned under its own address."),
      );

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordSendingInboxProvisioned({
        externalId: "other@sync-lane.example.invalid",
        sendingInboxId,
      }),
      "query_failed",
    );
  });
});

describe("sending sync repository connection", () => {
  it("records a probe with its status and error code", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([{ recorded: true }]);

    await expect(
      createSendingSyncRepository(execute).recordProviderConnectionProbe({
        errorCode: "rate_limited",
        provider: "instantly",
        status: "degraded",
      }),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain(
      "from private.record_provider_connection_probe(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      "instantly",
      "degraded",
      "rate_limited",
    ]);
  });

  it("passes a null error code for a successful probe", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([{ recorded: true }]);

    await createSendingSyncRepository(execute).recordProviderConnectionProbe({
      errorCode: null,
      provider: "instantly",
      status: "connected",
    });
    expect(execute.mock.calls[0]?.[3]).toBeNull();
  });

  it.each([
    ["another provider", { provider: "heyreach" }],
    ["a revoking status", { status: "revoked" }],
    ["a status outside the enum", { status: "broken" }],
    ["an error code with a hyphen", { errorCode: "rate-limited" }],
    ["an uppercase error code", { errorCode: "Rate_Limited" }],
    ["an empty error code", { errorCode: "" }],
  ])("refuses a probe with %s before querying", async (_label, overrides) => {
    const execute = vi.fn<SendingSyncQueryExecutor>();

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordProviderConnectionProbe({
        errorCode: null,
        provider: "instantly",
        status: "connected",
        ...overrides,
      } as Parameters<
        ReturnType<
          typeof createSendingSyncRepository
        >["recordProviderConnectionProbe"]
      >[0]),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no rows", []],
    ["a false marker", [{ recorded: false }]],
    ["an extra column", [{ id: sendingInboxId, recorded: true }]],
  ])("rejects a probe answer with %s", async (_label, rows) => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordProviderConnectionProbe({
        errorCode: null,
        provider: "instantly",
        status: "connected",
      }),
      "invalid_result",
    );
  });

  it("reports a revoked connection's refusal as a failed query", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockRejectedValue(
        new Error("The global provider connection is missing or revoked."),
      );

    await expectRepositoryError(
      createSendingSyncRepository(execute).recordProviderConnectionProbe({
        errorCode: null,
        provider: "instantly",
        status: "connected",
      }),
      "query_failed",
    );
  });

  it("reads the connection's status and probe facts", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue([
      {
        lastErrorCode: "rate_limited",
        lastHealthCheckAt: observedAt,
        status: "degraded",
      },
    ]);

    await expect(
      createSendingSyncRepository(execute).loadProviderConnectionStatus({
        provider: "instantly",
      }),
    ).resolves.toEqual({
      lastErrorCode: "rate_limited",
      lastHealthCheckAt: observedAt,
      status: "degraded",
    });
    expect(sqlText(execute)).toContain(
      "from private.load_provider_connection_status(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual(["instantly"]);
  });

  it("reads a never-probed connection as pending with no facts", async () => {
    const execute = vi
      .fn<SendingSyncQueryExecutor>()
      .mockResolvedValue([
        { lastErrorCode: null, lastHealthCheckAt: null, status: "pending" },
      ]);

    await expect(
      createSendingSyncRepository(execute).loadProviderConnectionStatus({
        provider: "instantly",
      }),
    ).resolves.toEqual({
      lastErrorCode: null,
      lastHealthCheckAt: null,
      status: "pending",
    });
  });

  it("reads a missing connection row as null", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue([]);

    await expect(
      createSendingSyncRepository(execute).loadProviderConnectionStatus({
        provider: "instantly",
      }),
    ).resolves.toBeNull();
  });

  it("refuses to read another provider's status before querying", async () => {
    const execute = vi.fn<SendingSyncQueryExecutor>();

    await expectRepositoryError(
      createSendingSyncRepository(execute).loadProviderConnectionStatus({
        provider: "slack",
      } as unknown as { provider: "instantly" }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [
      "two rows",
      [
        { lastErrorCode: null, lastHealthCheckAt: null, status: "pending" },
        { lastErrorCode: null, lastHealthCheckAt: null, status: "pending" },
      ],
    ],
    [
      "a status outside the enum",
      [{ lastErrorCode: null, lastHealthCheckAt: null, status: "online" }],
    ],
    [
      "a free-text error code",
      [
        {
          lastErrorCode: "Rate limited",
          lastHealthCheckAt: null,
          status: "degraded",
        },
      ],
    ],
    [
      "a string check time",
      [
        {
          lastErrorCode: null,
          lastHealthCheckAt: "2026-09-10",
          status: "connected",
        },
      ],
    ],
    ["a missing column", [{ status: "pending" }]],
  ])("rejects a status answer with %s", async (_label, rows) => {
    const execute = vi.fn<SendingSyncQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createSendingSyncRepository(execute).loadProviderConnectionStatus({
        provider: "instantly",
      }),
      "invalid_result",
    );
  });
});

describe("sendingSyncStoreFor", () => {
  it("presents the store's members under the port's names", async () => {
    const store = {
      recordSendingMailboxIdentityObservation: vi
        .fn()
        .mockResolvedValue("verified"),
      listMailboxesForSync: vi.fn().mockResolvedValue([]),
      loadProviderConnectionStatus: vi.fn().mockResolvedValue(null),
      recordProviderConnectionProbe: vi.fn().mockResolvedValue(undefined),
      recordSendingInboxObservation: vi
        .fn()
        .mockResolvedValue({ domainStatus: "warming", inboxStatus: "warming" }),
      recordSendingInboxProvisioned: vi
        .fn()
        .mockResolvedValue({ providerMappingId }),
    };
    const port = sendingSyncStoreFor(store);
    const probe = {
      errorCode: null,
      provider: "instantly" as const,
      status: "connected" as const,
    };
    const mailbox = {
      externalId: "sample@sync-lane.example.invalid",
      sendingInboxId,
    };
    const identityObservation = {
      email: "sample@sync-lane.example.invalid",
      firstName: "Sample",
      identityRevision: "1",
      lastName: "Mailbox",
      observedAt,
      providerMappingId,
      sendingInboxId,
    };

    await expect(port.listMailboxesForSync({ limit: 5 })).resolves.toEqual([]);
    await expect(
      port.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toBeNull();
    await port.recordConnectionProbe(probe);
    await expect(
      port.recordIdentityObservation(identityObservation),
    ).resolves.toBe("verified");
    await expect(port.recordObservation(observation())).resolves.toEqual({
      domainStatus: "warming",
      inboxStatus: "warming",
    });
    await expect(port.recordProvisioned(mailbox)).resolves.toEqual({
      providerMappingId,
    });

    expect(store.listMailboxesForSync).toHaveBeenCalledWith({ limit: 5 });
    expect(store.loadProviderConnectionStatus).toHaveBeenCalledWith({
      provider: "instantly",
    });
    expect(store.recordProviderConnectionProbe).toHaveBeenCalledWith(probe);
    expect(store.recordSendingMailboxIdentityObservation).toHaveBeenCalledWith(
      identityObservation,
    );
    expect(store.recordSendingInboxObservation).toHaveBeenCalledWith(
      observation(),
    );
    expect(store.recordSendingInboxProvisioned).toHaveBeenCalledWith(mailbox);
    expect(Object.isFrozen(port)).toBe(true);
  });
});
