import { beforeEach, describe, expect, it } from "vitest";

import {
  InMemoryProvisioningStore,
  InMemoryProvisioningStoreError,
  TestClock,
  testUuid,
  type ProvisioningRefusal,
} from "../src/index.js";

const start = new Date("2026-09-10T12:00:00.000Z");
const domainId = testUuid(0x3500);
const firstId = testUuid(0x3501);
const secondId = testUuid(0x3502);
const retiredId = testUuid(0x3503);
const warmingDomainId = testUuid(0x3510);
const warmingFirstId = testUuid(0x3511);
const failedDomainId = testUuid(0x3520);
const twinDomainId = testUuid(0x3530);
const domainName = "fake-lane.example.invalid";
const warmingDomainName = "fake-warming.example.invalid";
const failedDomainName = "fake-failed.example.invalid";

async function expectRefusal(
  attempt: () => Promise<unknown>,
  reason: ProvisioningRefusal,
): Promise<void> {
  await expect(attempt()).rejects.toBeInstanceOf(
    InMemoryProvisioningStoreError,
  );
  await expect(attempt()).rejects.toMatchObject({
    code: reason === "invalid_input" ? "invalid_input" : "query_failed",
    reason,
  });
}

describe("InMemoryProvisioningStore", () => {
  let clock: TestClock;
  let store: InMemoryProvisioningStore;

  beforeEach(() => {
    clock = new TestClock(start);
    store = new InMemoryProvisioningStore({
      domains: [
        { domainName, sendingDomainId: domainId },
        {
          domainName: warmingDomainName,
          sendingDomainId: warmingDomainId,
          status: "warming",
        },
        {
          domainName: failedDomainName,
          failureCode: "payment_failed",
          sendingDomainId: failedDomainId,
          status: "failed",
        },
        { domainName, sendingDomainId: twinDomainId },
      ],
      inboxes: [
        {
          localPart: "second",
          sendingDomainId: domainId,
          sendingInboxId: secondId,
        },
        {
          localPart: "first",
          sendingDomainId: domainId,
          sendingInboxId: firstId,
        },
        {
          localPart: "gone",
          retiredAt: start,
          sendingDomainId: domainId,
          sendingInboxId: retiredId,
          warmupStatus: "retired",
        },
        {
          localPart: "first",
          sendingDomainId: warmingDomainId,
          sendingInboxId: warmingFirstId,
          warmupStatus: "warming",
        },
      ],
      now: () => clock.now(),
    });
  });

  it("loads the live mailboxes of a domain in local-part order with their people", async () => {
    const intent = await store.loadIntent({ sendingDomainId: domainId });

    expect(intent).toEqual({
      companyId: expect.any(String),
      domainName,
      domainStatus: "requested",
      failureCode: null,
      mailboxes: [
        {
          email: `first@${domainName}`,
          firstName: "Sample",
          lastName: "Mailbox",
          localPart: "first",
          released: false,
          sendingInboxId: firstId,
          warmupStatus: "not_started",
        },
        expect.objectContaining({
          localPart: "second",
          sendingInboxId: secondId,
        }),
      ],
      roleArchived: false,
      roleId: expect.any(String),
      sendingDomainId: domainId,
    });
    expect(Object.isFrozen(intent?.mailboxes)).toBe(true);
  });

  it("returns a failed domain with its reason and an unknown one as null", async () => {
    await expect(
      store.loadIntent({ sendingDomainId: failedDomainId }),
    ).resolves.toMatchObject({
      domainStatus: "failed",
      failureCode: "payment_failed",
      mailboxes: [],
    });
    await expect(
      store.loadIntent({ sendingDomainId: testUuid(0x35ff) }),
    ).resolves.toBeNull();
    await expectRefusal(
      () => store.loadIntent({ sendingDomainId: "domain-1" }),
      "invalid_input",
    );
  });

  it("loads one mailbox with its domain, a retired one included", async () => {
    await expect(
      store.loadMailboxIntent({ sendingInboxId: retiredId }),
    ).resolves.toMatchObject({
      domainName,
      domainStatus: "requested",
      mailbox: { localPart: "gone", warmupStatus: "retired" },
      sendingDomainId: domainId,
    });
    await expect(
      store.loadMailboxIntent({ sendingInboxId: testUuid(0x35fe) }),
    ).resolves.toBeNull();
  });

  it("records an order from requested once, under the domain's own name", async () => {
    const recorded = await store.recordDomainOrdered({
      externalId: domainName.toUpperCase(),
      sendingDomainId: domainId,
    });
    const again = await store.recordDomainOrdered({
      externalId: domainName,
      sendingDomainId: domainId,
    });

    expect(again).toEqual(recorded);
    expect(store.mappings.size).toBe(1);
    expect(store.domains.get(domainId)).toMatchObject({
      providerConnectionId: expect.any(String),
      providerMappingId: recorded.providerMappingId,
      provisioningStartedAt: start,
      status: "provisioning",
    });
    expect(store.inboxes.get(firstId)?.providerConnectionId).toEqual(
      expect.any(String),
    );
    expect(store.inboxes.get(retiredId)?.providerConnectionId).toBeNull();
    await expectRefusal(
      () =>
        store.recordDomainOrdered({
          externalId: "other.example.invalid",
          sendingDomainId: domainId,
        }),
      "mapping_conflict",
    );
  });

  it("keeps the sync's first-observed time when recording a provisioning domain", async () => {
    const domain = store.domains.get(domainId);
    if (domain === undefined) throw new Error("domain lost");
    domain.status = "provisioning";
    domain.provisioningStartedAt = start;
    clock.advanceMs(60_000);

    await store.recordDomainOrdered({
      externalId: domainName,
      sendingDomainId: domainId,
    });

    expect(domain).toMatchObject({
      providerMappingId: expect.any(String),
      provisioningStartedAt: start,
      status: "provisioning",
    });
  });

  it.each<[ProvisioningRefusal, () => Promise<unknown>]>([
    [
      "name_mismatch",
      () =>
        store.recordDomainOrdered({
          externalId: "other.example.invalid",
          sendingDomainId: domainId,
        }),
    ],
    [
      "domain_not_orderable",
      () =>
        store.recordDomainOrdered({
          externalId: warmingDomainName,
          sendingDomainId: warmingDomainId,
        }),
    ],
    [
      "domain_not_orderable",
      () =>
        store.recordDomainOrdered({
          externalId: failedDomainName,
          sendingDomainId: failedDomainId,
        }),
    ],
    [
      "domain_not_found",
      () =>
        store.recordDomainOrdered({
          externalId: domainName,
          sendingDomainId: testUuid(0x35fd),
        }),
    ],
    [
      "invalid_input",
      () =>
        store.recordDomainOrdered({
          externalId: " ",
          sendingDomainId: domainId,
        }),
    ],
  ])("refuses to record an order: %s", async (reason, attempt) => {
    await expectRefusal(attempt, reason);
    expect(store.mappings.size).toBe(0);
  });

  it("refuses to record an order before the connection was probed", async () => {
    store.connectionProbed = false;

    await expectRefusal(
      () =>
        store.recordDomainOrdered({
          externalId: domainName,
          sendingDomainId: domainId,
        }),
      "connection_not_probed",
    );
    expect(store.domains.get(domainId)?.status).toBe("requested");
  });

  it("refuses a name the provider already maps to another domain", async () => {
    await store.recordDomainOrdered({
      externalId: domainName,
      sendingDomainId: domainId,
    });

    await expectRefusal(
      () =>
        store.recordDomainOrdered({
          externalId: domainName,
          sendingDomainId: twinDomainId,
        }),
      "mapping_conflict",
    );
    expect(store.domains.get(twinDomainId)?.status).toBe("requested");
  });

  it("fails a domain once and refuses to rewrite the reason", async () => {
    await store.recordDomainFailed({
      failureCode: "domain_unavailable",
      sendingDomainId: domainId,
    });
    await store.recordDomainFailed({
      failureCode: "domain_unavailable",
      sendingDomainId: domainId,
    });

    expect(store.domains.get(domainId)).toMatchObject({
      failureCode: "domain_unavailable",
      status: "failed",
    });
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("not_started");
    await expectRefusal(
      () =>
        store.recordDomainFailed({
          failureCode: "payment_failed",
          sendingDomainId: domainId,
        }),
      "domain_not_failable",
    );
    await expectRefusal(
      () =>
        store.recordDomainFailed({
          failureCode: "payment_failed",
          sendingDomainId: warmingDomainId,
        }),
      "domain_not_failable",
    );
    await expectRefusal(
      () =>
        store.recordDomainFailed({
          failureCode: "unknown_reason" as "payment_failed",
          sendingDomainId: domainId,
        }),
      "invalid_input",
    );
  });

  it("fails one not-started mailbox and leaves the rest alone", async () => {
    await store.recordInboxOrderFailed({
      failureCode: "mailbox_invalid",
      sendingInboxId: secondId,
    });
    await store.recordInboxOrderFailed({
      failureCode: "mailbox_invalid",
      sendingInboxId: secondId,
    });

    expect(store.inboxes.get(secondId)).toMatchObject({
      healthStatus: "mailbox_invalid",
      warmupStatus: "failed",
    });
    expect(store.inboxes.get(firstId)?.warmupStatus).toBe("not_started");
    expect(store.domains.get(domainId)?.status).toBe("requested");
    await expectRefusal(
      () =>
        store.recordInboxOrderFailed({
          failureCode: "payment_failed",
          sendingInboxId: secondId,
        }),
      "inbox_not_failable",
    );
    await expectRefusal(
      () =>
        store.recordInboxOrderFailed({
          failureCode: "mailbox_invalid",
          sendingInboxId: warmingFirstId,
        }),
      "inbox_not_failable",
    );
    await expectRefusal(
      () =>
        store.recordInboxOrderFailed({
          failureCode: "mailbox_invalid",
          sendingInboxId: retiredId,
        }),
      "inbox_not_failable",
    );
    await expectRefusal(
      () =>
        store.recordInboxOrderFailed({
          failureCode: "mailbox_invalid",
          sendingInboxId: testUuid(0x35fc),
        }),
      "inbox_not_found",
    );
  });
});
