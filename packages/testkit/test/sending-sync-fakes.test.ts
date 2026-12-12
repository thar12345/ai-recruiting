import { describeSyncWrite, type InboxWarmupWrite } from "@provena/application";
import { beforeEach, describe, expect, it } from "vitest";

import {
  assertNoPersonalData,
  InMemorySendingSyncStore,
  InMemorySendingSyncStoreError,
  sendingSyncCasePolicy,
  sendingSyncObservationCases,
  sendingSyncRejectedWrites,
  syntheticPersonalData,
  TestClock,
  testUuid,
  type SendingSyncFixtureMailbox,
} from "../src/index.js";

const domainId = testUuid(0x3100);
const mailboxIds: Readonly<Record<SendingSyncFixtureMailbox, string>> =
  Object.freeze({
    first: testUuid(0x3101),
    second: testUuid(0x3102),
    third: testUuid(0x3103),
  });
const retiredDomainId = testUuid(0x3110);
const failedDomainId = testUuid(0x3111);
const retiredMailboxId = testUuid(0x3112);
const mailboxOnRetiredDomainId = testUuid(0x3113);
const mailboxOnFailedDomainId = testUuid(0x3114);

function createStore(clock: TestClock) {
  return new InMemorySendingSyncStore({
    domains: [
      { sendingDomainId: domainId },
      {
        retiredAt: clock.now(),
        sendingDomainId: retiredDomainId,
        status: "retired",
      },
      { sendingDomainId: failedDomainId, status: "failed" },
    ],
    inboxes: [
      {
        email: "first@sync-lane.example.invalid",
        sendingDomainId: domainId,
        sendingInboxId: mailboxIds.first,
      },
      {
        email: "second@sync-lane.example.invalid",
        sendingDomainId: domainId,
        sendingInboxId: mailboxIds.second,
      },
      {
        email: "third@sync-lane.example.invalid",
        sendingDomainId: domainId,
        sendingInboxId: mailboxIds.third,
      },
      {
        email: "gone@sync-lane.example.invalid",
        retiredAt: clock.now(),
        sendingDomainId: domainId,
        sendingInboxId: retiredMailboxId,
        warmupStatus: "retired",
      },
      {
        email: "ben@retired-lane.example.invalid",
        sendingDomainId: retiredDomainId,
        sendingInboxId: mailboxOnRetiredDomainId,
      },
      {
        email: "cal@failed-lane.example.invalid",
        sendingDomainId: failedDomainId,
        sendingInboxId: mailboxOnFailedDomainId,
      },
    ],
    now: () => clock.now(),
    policy: sendingSyncCasePolicy,
  });
}

function warmingWrite(
  sendingInboxId: string,
  overrides: Partial<InboxWarmupWrite> = {},
): InboxWarmupWrite {
  return {
    origin: "provisioned",
    healthStatus: "warming",
    observedAt: new Date("2026-09-10T12:00:00.000Z"),
    providerReportedDailyCap: 30,
    sendingInboxId,
    setupPending: false,
    slowRampEnabled: true,
    warmupHealthScore: 30,
    warmupInboxCount: 4,
    warmupSentCount: 4,
    warmupStartedAt: new Date("2026-09-10T06:00:00.000Z"),
    warmupStatus: "warming",
    ...overrides,
  };
}

async function expectRefusal(
  promise: Promise<unknown>,
  code: InMemorySendingSyncStoreError["code"],
  reason: InMemorySendingSyncStoreError["reason"],
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(InMemorySendingSyncStoreError);
  await expect(promise).rejects.toMatchObject({ code, reason });
}

describe("in-memory sending sync store observations", () => {
  let clock: TestClock;
  let store: InMemorySendingSyncStore;

  beforeEach(() => {
    clock = new TestClock(new Date("2026-09-10T11:00:00.000Z"));
    store = createStore(clock);
  });

  it.each([
    { healthStatus: "connection_error" },
    { setupPending: true },
    { slowRampEnabled: true },
    { providerReportedDailyCap: null },
  ])(
    "refuses client readiness when operational evidence is unsafe: %j",
    async (unsafe) => {
      const connectedStore = new InMemorySendingSyncStore({
        domains: [],
        inboxes: [
          {
            origin: "client_connected",
            sendingInboxId: mailboxIds.first,
            sendingDomainId: null,
            email: "client@example.invalid",
          },
        ],
      });
      await expect(
        connectedStore.recordObservation(
          warmingWrite(mailboxIds.first, {
            origin: "client_connected",
            warmupStartedAt: null,
            warmupHealthScore: null,
            warmupStatus: "ready",
            healthStatus: "healthy",
            slowRampEnabled: false,
            ...unsafe,
          }),
        ),
      ).resolves.toEqual({ domainStatus: null, inboxStatus: "failed" });
    },
  );

  it("does not let caller origin bypass a provisioned mailbox warmup gate", async () => {
    const before = structuredClone(store.inboxes.get(mailboxIds.first));
    await expectRefusal(
      store.recordObservation(
        warmingWrite(mailboxIds.first, {
          origin: "client_connected",
          warmupStatus: "ready",
          warmupStartedAt: null,
        }),
      ),
      "query_failed",
      "invalid_input",
    );
    expect(store.inboxes.get(mailboxIds.first)).toEqual(before);
  });

  it("agrees with the database on every shared transition case, in order", async () => {
    for (const testCase of sendingSyncObservationCases) {
      const result = await store.recordObservation({
        ...testCase.write,
        sendingInboxId: mailboxIds[testCase.mailbox],
      });
      expect(result, testCase.name).toEqual(testCase.expected);
    }

    const first = store.inboxes.get(mailboxIds.first);
    const third = store.inboxes.get(mailboxIds.third);
    const domain = store.domains.get(domainId);
    expect(first).toMatchObject({
      healthStatus: "unknown",
      lastHealthSyncAt: new Date("2026-09-10T17:00:00.000Z"),
      safeToSendAt: null,
      warmupHealthScore: null,
      warmupStartedAt: null,
      warmupStatus: "not_started",
    });
    expect(third).toMatchObject({
      healthStatus: "banned",
      safeToSendAt: null,
      warmupStatus: "failed",
    });
    expect(domain).toEqual({
      provisioningStartedAt: new Date("2026-09-10T12:00:00.000Z"),
      retiredAt: null,
      sendingDomainId: domainId,
      status: "ready",
    });
  });

  it("projects safe_to_send_at from the clock and the policy floor", async () => {
    const readyCase = sendingSyncObservationCases.find(
      ({ expected }) => expected.inboxStatus === "ready",
    );
    if (readyCase === undefined) throw new Error("No ready case.");

    await store.recordObservation({
      ...readyCase.write,
      sendingInboxId: mailboxIds[readyCase.mailbox],
    });

    expect(store.inboxes.get(mailboxIds[readyCase.mailbox])).toMatchObject({
      lastHealthSyncAt: readyCase.write.observedAt,
      providerReportedDailyCap: 30,
      safeToSendAt: new Date("2026-09-09T06:00:00.000Z"),
      slowRampEnabled: true,
      warmupHealthScore: 95,
      warmupInboxCount: 124,
      warmupSentCount: 130,
      warmupStatus: "ready",
    });
  });

  it.each(
    sendingSyncRejectedWrites.map((entry) => [entry.name, entry] as const),
  )("refuses %s before writing", async (_name, rejected) => {
    const before = structuredClone(store.inboxes.get(mailboxIds.first));

    await expectRefusal(
      store.recordObservation({
        ...rejected.write,
        sendingInboxId: mailboxIds[rejected.mailbox],
      }),
      "invalid_input",
      "invalid_input",
    );
    expect(store.inboxes.get(mailboxIds.first)).toEqual(before);
  });

  it.each([
    ["a retired mailbox", retiredMailboxId, "inbox_retired"],
    [
      "a mailbox on a retired domain",
      mailboxOnRetiredDomainId,
      "domain_not_observed",
    ],
    [
      "a mailbox on a failed domain",
      mailboxOnFailedDomainId,
      "domain_not_observed",
    ],
    ["an unknown mailbox", testUuid(0x3199), "inbox_not_found"],
  ] as const)(
    "refuses to observe %s",
    async (_label, sendingInboxId, reason) => {
      await expectRefusal(
        store.recordObservation(warmingWrite(sendingInboxId)),
        "query_failed",
        reason,
      );
      expect(store.domains.get(retiredDomainId)?.status).toBe("retired");
      expect(store.domains.get(failedDomainId)?.status).toBe("failed");
    },
  );

  it("never moves a domain backwards", async () => {
    await store.recordObservation(
      warmingWrite(mailboxIds.first, {
        healthStatus: "healthy",
        observedAt: new Date("2026-09-10T15:00:00.000Z"),
        warmupHealthScore: 95,
        warmupStartedAt: new Date("2026-09-05T06:00:00.000Z"),
      }),
    );
    expect(store.domains.get(domainId)?.status).toBe("ready");

    await expect(
      store.recordObservation(
        warmingWrite(mailboxIds.second, { setupPending: true }),
      ),
    ).resolves.toEqual({ domainStatus: "ready", inboxStatus: "warming" });
    expect(store.domains.get(domainId)?.provisioningStartedAt).toEqual(
      new Date("2026-09-10T15:00:00.000Z"),
    );
  });
});

describe("in-memory sending sync store listing", () => {
  it("lists live mailboxes on live domains, never-synced first, within the limit", async () => {
    const clock = new TestClock(new Date("2026-09-10T11:00:00.000Z"));
    const store = createStore(clock);
    await store.recordObservation(warmingWrite(mailboxIds.first));

    const listed = await store.listMailboxesForSync({ limit: 10 });
    expect(listed.map(({ sendingInboxId }) => sendingInboxId)).toEqual([
      mailboxIds.second,
      mailboxIds.third,
      mailboxIds.first,
    ]);
    expect(listed[0]).toEqual({
      origin: "provisioned",
      email: "second@sync-lane.example.invalid",
      firstName: "Sample",
      hasSent: false,
      identityRevision: "1",
      lastHealthSyncAt: null,
      lastName: "Mailbox",
      providerMappingId: null,
      sendingDomainId: domainId,
      sendingInboxId: mailboxIds.second,
      title: "Sample Title",
      warmupStatus: "not_started",
    });
    await expect(
      store.listMailboxesForSync({ limit: 2 }),
    ).resolves.toHaveLength(2);
  });

  it.each([0, 101, 1.5])("refuses a batch of %s", async (limit) => {
    const store = createStore(new TestClock(new Date(0)));

    await expectRefusal(
      store.listMailboxesForSync({ limit }),
      "invalid_input",
      "invalid_input",
    );
  });
});

describe("in-memory sending sync store provisioning", () => {
  let clock: TestClock;
  let store: InMemorySendingSyncStore;

  beforeEach(async () => {
    clock = new TestClock(new Date("2026-09-10T11:00:00.000Z"));
    store = createStore(clock);
    await store.recordConnectionProbe({
      errorCode: null,
      provider: "instantly",
      status: "connected",
    });
  });

  it("maps a mailbox once, however the provider cases its address", async () => {
    const first = await store.recordProvisioned({
      externalId: "first@sync-lane.example.invalid",
      sendingInboxId: mailboxIds.first,
    });
    clock.advanceMs(60_000);
    const again = await store.recordProvisioned({
      externalId: "FIRST@Sync-Lane.example.invalid",
      sendingInboxId: mailboxIds.first,
    });

    expect(again).toEqual(first);
    expect(store.mappings.size).toBe(1);
    expect(store.mappings.get("first@sync-lane.example.invalid")).toMatchObject(
      {
        firstSeenAt: new Date("2026-09-10T11:00:00.000Z"),
        lastSyncedAt: new Date("2026-09-10T11:01:00.000Z"),
        sendingInboxId: mailboxIds.first,
      },
    );
    expect(store.inboxes.get(mailboxIds.first)?.providerMappingId).toBe(
      first.providerMappingId,
    );
    const listed = await store.listMailboxesForSync({ limit: 10 });
    expect(
      listed.find(({ sendingInboxId }) => sendingInboxId === mailboxIds.first)
        ?.providerMappingId,
    ).toBe(first.providerMappingId);
  });

  it("refuses to map a mailbox onto another address", async () => {
    await expectRefusal(
      store.recordProvisioned({
        externalId: "second@sync-lane.example.invalid",
        sendingInboxId: mailboxIds.first,
      }),
      "query_failed",
      "address_mismatch",
    );
    expect(store.mappings.size).toBe(0);
  });

  it.each([
    ["a blank address", { externalId: " " }],
    ["a malformed mailbox id", { sendingInboxId: "mailbox-1" }],
  ])("refuses %s before writing", async (_label, overrides) => {
    await expectRefusal(
      store.recordProvisioned({
        externalId: "first@sync-lane.example.invalid",
        sendingInboxId: mailboxIds.first,
        ...overrides,
      }),
      "invalid_input",
      "invalid_input",
    );
  });

  it("refuses an unknown mailbox and a connection nothing has probed", async () => {
    await expectRefusal(
      store.recordProvisioned({
        externalId: "first@sync-lane.example.invalid",
        sendingInboxId: testUuid(0x3199),
      }),
      "query_failed",
      "inbox_not_found",
    );

    const unprobed = new InMemorySendingSyncStore({
      domains: [{ sendingDomainId: domainId }],
      inboxes: [
        {
          email: "first@sync-lane.example.invalid",
          sendingDomainId: domainId,
          sendingInboxId: mailboxIds.first,
        },
      ],
    });
    await expectRefusal(
      unprobed.recordProvisioned({
        externalId: "first@sync-lane.example.invalid",
        sendingInboxId: mailboxIds.first,
      }),
      "query_failed",
      "connection_not_probed",
    );
    expect(unprobed.connection).toBeNull();
    expect(unprobed.mappings.size).toBe(0);
  });
});

describe("in-memory sending sync store connection", () => {
  it("creates the row on the first probe, updates it after, and keeps the first connection time", async () => {
    const clock = new TestClock(new Date("2026-09-10T11:00:00.000Z"));
    const store = createStore(clock);

    await expect(
      store.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toBeNull();
    expect(store.connection).toBeNull();

    await store.recordConnectionProbe({
      errorCode: null,
      provider: "instantly",
      status: "connected",
    });
    clock.advanceMs(900_000);
    await store.recordConnectionProbe({
      errorCode: "rate_limited",
      provider: "instantly",
      status: "degraded",
    });

    await expect(
      store.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toEqual({
      lastErrorCode: "rate_limited",
      lastHealthCheckAt: new Date("2026-09-10T11:15:00.000Z"),
      status: "degraded",
    });
    expect(store.connection?.connectedAt).toEqual(
      new Date("2026-09-10T11:00:00.000Z"),
    );
  });

  it.each([
    ["another provider", { provider: "heyreach" }],
    ["a revoking status", { status: "revoked" }],
    ["a free-text error code", { errorCode: "Rate limited" }],
  ])("refuses a probe with %s", async (_label, overrides) => {
    const store = createStore(new TestClock(new Date(0)));

    await expectRefusal(
      store.recordConnectionProbe({
        errorCode: null,
        provider: "instantly",
        status: "connected",
        ...overrides,
      } as Parameters<InMemorySendingSyncStore["recordConnectionProbe"]>[0]),
      "invalid_input",
      "invalid_input",
    );
  });

  it("leaves a revoked connection as the operator left it", async () => {
    const store = new InMemorySendingSyncStore({
      connection: { status: "revoked" },
      domains: [],
      inboxes: [],
    });

    await expectRefusal(
      store.recordConnectionProbe({
        errorCode: null,
        provider: "instantly",
        status: "connected",
      }),
      "query_failed",
      "connection_revoked",
    );
    await expect(
      store.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toMatchObject({ status: "revoked" });
  });

  it("reads null until something has probed", async () => {
    const store = new InMemorySendingSyncStore({ domains: [], inboxes: [] });

    await expect(
      store.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toBeNull();
    await store.recordConnectionProbe({
      errorCode: "provider_not_configured",
      provider: "instantly",
      status: "disconnected",
    });
    await expect(
      store.loadConnectionStatus({ provider: "instantly" }),
    ).resolves.toMatchObject({
      lastErrorCode: "provider_not_configured",
      status: "disconnected",
    });
  });
});

describe("describeSyncWrite", () => {
  it("carries identifiers, statuses, numbers, and instants only", () => {
    const description = describeSyncWrite(
      warmingWrite(mailboxIds.first, {
        healthStatus: "spam_folder_unknown",
        warmupHealthScore: null,
      }),
    );

    expect(description).toEqual({
      healthStatus: "spam_folder_unknown",
      observedAt: "2026-09-10T12:00:00.000Z",
      providerReportedDailyCap: 30,
      sendingInboxId: mailboxIds.first,
      setupPending: false,
      slowRampEnabled: true,
      warmupHealthScore: null,
      warmupInboxCount: 4,
      warmupSentCount: 4,
      warmupStartedAt: "2026-09-10T06:00:00.000Z",
      warmupStatus: "warming",
    });
    expect(Object.isFrozen(description)).toBe(true);
    assertNoPersonalData("sync write description", description);
    assertNoPersonalData(
      "sync write description without a clock",
      describeSyncWrite(
        warmingWrite(mailboxIds.first, {
          warmupStartedAt: null,
          warmupStatus: "not_started",
        }),
      ),
    );
  });

  it("has no field a person could reach through", () => {
    const description = describeSyncWrite(warmingWrite(mailboxIds.first));
    const serialized = JSON.stringify(description);

    for (const value of Object.values(syntheticPersonalData)) {
      expect(serialized).not.toContain(value);
    }
    expect(Object.keys(description)).not.toEqual(
      expect.arrayContaining(["email", "firstName", "lastName", "title"]),
    );
  });
});
