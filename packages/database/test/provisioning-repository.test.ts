import { describe, expect, it, vi } from "vitest";

import {
  createProvisioningRepository,
  ProvisioningRepositoryError,
  provisioningStoreFor,
  type ProvisioningQueryExecutor,
} from "../src/provisioning-repository.js";

const sendingDomainId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const companyId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const firstInboxId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const secondInboxId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const providerMappingId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const domainName = "order-lane.example.invalid";

function domainColumns(overrides: Record<string, unknown> = {}) {
  return {
    companyId,
    domainName,
    domainStatus: "requested",
    failureCode: null,
    roleArchived: false,
    roleId,
    sendingDomainId,
    ...overrides,
  };
}

function intentRow(overrides: Record<string, unknown> = {}) {
  return {
    ...domainColumns(),
    forwardingDomain: "company.example.test",
    email: `first@${domainName}`,
    firstName: "Sample",
    lastName: "Mailbox",
    localPart: "first",
    mailboxId: firstInboxId,
    mailboxReleased: false,
    mailboxWarmupStatus: "not_started",
    ...overrides,
  };
}

function emptyMailboxRow(overrides: Record<string, unknown> = {}) {
  return {
    ...domainColumns(overrides),
    forwardingDomain: "company.example.test",
    email: null,
    firstName: null,
    lastName: null,
    localPart: null,
    mailboxId: null,
    mailboxReleased: null,
    mailboxWarmupStatus: null,
  };
}

function sqlText(execute: ReturnType<typeof vi.fn<ProvisioningQueryExecutor>>) {
  return execute.mock.calls[0]?.[0].join("$") ?? "";
}

async function expectRepositoryError(
  promise: Promise<unknown>,
  code: ProvisioningRepositoryError["code"],
): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(ProvisioningRepositoryError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("provisioning repository intent", () => {
  it("loads the domain once with each mailbox row as a person", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue([
      intentRow(),
      intentRow({
        email: `second@${domainName}`,
        firstName: "",
        localPart: "second",
        mailboxId: secondInboxId,
      }),
    ]);

    const intent = await createProvisioningRepository(
      execute,
    ).loadRoleSendingIntent({ sendingDomainId });

    expect(intent).toEqual({
      companyId,
      domainName,
      forwardingDomain: "company.example.test",
      domainStatus: "requested",
      failureCode: null,
      mailboxes: [
        {
          email: `first@${domainName}`,
          firstName: "Sample",
          lastName: "Mailbox",
          localPart: "first",
          released: false,
          sendingInboxId: firstInboxId,
          warmupStatus: "not_started",
        },
        expect.objectContaining({
          firstName: "",
          sendingInboxId: secondInboxId,
        }),
      ],
      roleArchived: false,
      roleId,
      sendingDomainId,
    });
    expect(Object.isFrozen(intent)).toBe(true);
    expect(Object.isFrozen(intent?.mailboxes)).toBe(true);
    expect(sqlText(execute)).toContain(
      "from private.load_role_sending_intent_with_forwarding(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([sendingDomainId]);
  });

  it("loads the complete immutable website destination", async () => {
    const forwardingDomain =
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings";
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([intentRow({ forwardingDomain })]);
    expect(
      await createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId,
      }),
    ).toMatchObject({ forwardingDomain });
  });

  it("loads a domain with no live mailbox as an empty list", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue([
      emptyMailboxRow({
        domainStatus: "failed",
        failureCode: "payment_failed",
      }),
    ]);

    await expect(
      createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId,
      }),
    ).resolves.toEqual({
      ...domainColumns({
        domainStatus: "failed",
        failureCode: "payment_failed",
      }),
      forwardingDomain: "company.example.test",
      mailboxes: [],
    });
  });

  it("returns null for a domain that does not exist", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue([]);

    await expect(
      createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId,
      }),
    ).resolves.toBeNull();
  });

  it("refuses a malformed domain id before querying", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>();

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId: "domain-1",
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["an extra column", [intentRow({ dailyCap: 30 })]],
    [
      "a missing column",
      [Object.fromEntries(Object.entries(intentRow()).slice(1))],
    ],
    ["a status outside the domain enum", [intentRow({ domainStatus: "live" })]],
    [
      "a status outside the inbox enum",
      [intentRow({ mailboxWarmupStatus: "live" })],
    ],
    ["a blank address", [intentRow({ email: " " })]],
    ["a blank domain name", [intentRow({ domainName: " " })]],
    [
      "an invalid forwarding target",
      [intentRow({ forwardingDomain: "127.0.0.1" })],
    ],
    [
      "a noncanonical forwarding target",
      [intentRow({ forwardingDomain: "https://company.example.test" })],
    ],
    [
      "inconsistent forwarding targets",
      [intentRow(), intentRow({ forwardingDomain: "other.example.test" })],
    ],
    [
      "a failure code with a space",
      [intentRow({ failureCode: "Payment Failed" })],
    ],
    ["a malformed mailbox id", [intentRow({ mailboxId: "mailbox-1" })]],
    ["a half-null mailbox", [intentRow({ email: null })]],
    ["an empty mailbox beside a real one", [intentRow(), emptyMailboxRow()]],
    [
      "rows that disagree about the domain",
      [intentRow(), intentRow({ domainStatus: "provisioning" })],
    ],
    ["a non-array answer", intentRow()],
  ])("rejects an intent answer with %s", async (_label, rows) => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId,
      }),
      "invalid_result",
    );
  });

  it("reports a failing query as an outage", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingIntent({
        sendingDomainId,
      }),
      "query_failed",
    );
  });
});

function mailboxIntentRow(overrides: Record<string, unknown> = {}) {
  const row: Record<string, unknown> = { ...intentRow(overrides) };
  delete row.forwardingDomain;
  return row;
}

describe("provisioning repository mailbox intent", () => {
  it("loads one mailbox with its domain", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue([
      mailboxIntentRow({
        domainStatus: "warming",
        mailboxWarmupStatus: "retired",
      }),
    ]);

    await expect(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: firstInboxId,
      }),
    ).resolves.toEqual({
      ...domainColumns({ domainStatus: "warming" }),
      mailbox: {
        email: `first@${domainName}`,
        firstName: "Sample",
        lastName: "Mailbox",
        localPart: "first",
        released: false,
        sendingInboxId: firstInboxId,
        warmupStatus: "retired",
      },
    });
  });

  it("reports an archived Role and a released mailbox", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([
        mailboxIntentRow({ mailboxReleased: true, roleArchived: true }),
      ]);

    await expect(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: firstInboxId,
      }),
    ).resolves.toMatchObject({
      mailbox: { released: true },
      roleArchived: true,
    });
    expect(sqlText(execute)).toContain("loaded.role_archived");
    expect(sqlText(execute)).toContain("loaded.mailbox_released");
  });

  it.each([
    ["a missing archive flag", { roleArchived: undefined }],
    ["a non-boolean archive flag", { roleArchived: "false" }],
    ["a non-boolean release flag", { mailboxReleased: "false" }],
    ["a null release flag beside a mailbox", { mailboxReleased: null }],
  ])("refuses %s", async (_label, overrides) => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([mailboxIntentRow(overrides)]);

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: firstInboxId,
      }),
      "invalid_result",
    );
    expect(sqlText(execute)).toContain(
      "from private.load_role_sending_mailbox_intent(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([firstInboxId]);
  });

  it("returns null for a mailbox that does not exist", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue([]);

    await expect(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: firstInboxId,
      }),
    ).resolves.toBeNull();
  });

  it.each([
    ["two rows", [mailboxIntentRow(), mailboxIntentRow()]],
    ["no mailbox", [emptyMailboxRow()]],
  ])("rejects a mailbox answer with %s", async (_label, rows) => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: firstInboxId,
      }),
      "invalid_result",
    );
  });

  it("refuses a malformed mailbox id before querying", async () => {
    const execute = vi.fn<ProvisioningQueryExecutor>();

    await expectRepositoryError(
      createProvisioningRepository(execute).loadRoleSendingMailboxIntent({
        sendingInboxId: "mailbox-1",
      }),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("provisioning repository writers", () => {
  it("records an accepted order and returns the mapping", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([{ providerMappingId }]);

    await expect(
      createProvisioningRepository(execute).recordSendingDomainOrdered({
        externalId: domainName,
        sendingDomainId,
      }),
    ).resolves.toEqual({ providerMappingId });
    expect(sqlText(execute)).toContain(
      "select private.record_sending_domain_ordered(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      sendingDomainId,
      domainName,
    ]);
  });

  it.each([
    ["a blank identifier", { externalId: " ", sendingDomainId }],
    ["a malformed domain id", { externalId: domainName, sendingDomainId: "d" }],
  ])("refuses an order with %s before querying", async (_label, order) => {
    const execute = vi.fn<ProvisioningQueryExecutor>();

    await expectRepositoryError(
      createProvisioningRepository(execute).recordSendingDomainOrdered(order),
      "invalid_input",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    ["no row", []],
    ["two rows", [{ providerMappingId }, { providerMappingId }]],
    ["a malformed mapping id", [{ providerMappingId: "map-1" }]],
    ["an extra column", [{ providerMappingId, status: "provisioning" }]],
  ])("rejects an order answer with %s", async (_label, rows) => {
    const execute = vi.fn<ProvisioningQueryExecutor>().mockResolvedValue(rows);

    await expectRepositoryError(
      createProvisioningRepository(execute).recordSendingDomainOrdered({
        externalId: domainName,
        sendingDomainId,
      }),
      "invalid_result",
    );
  });

  it("reports the function refusing an order as an outage", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockRejectedValue(new Error("55000"));

    await expectRepositoryError(
      createProvisioningRepository(execute).recordSendingDomainOrdered({
        externalId: domainName,
        sendingDomainId,
      }),
      "query_failed",
    );
  });

  it("records a domain failure under a code on the closed list", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([{ recorded: true }]);

    await expect(
      createProvisioningRepository(execute).recordSendingDomainFailed({
        failureCode: "provider_not_configured",
        sendingDomainId,
      }),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain(
      "from private.record_sending_domain_failed(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      sendingDomainId,
      "provider_not_configured",
    ]);
  });

  it("records a mailbox order failure under a code on the closed list", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([{ recorded: true }]);

    await expect(
      createProvisioningRepository(execute).recordSendingInboxOrderFailed({
        failureCode: "mailbox_invalid",
        sendingInboxId: firstInboxId,
      }),
    ).resolves.toBeUndefined();
    expect(sqlText(execute)).toContain(
      "from private.record_sending_inbox_order_failed(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      firstInboxId,
      "mailbox_invalid",
    ]);
  });

  it.each(["unsupported", "Payment Failed", ""])(
    "refuses the failure code %j before querying",
    async (failureCode) => {
      const execute = vi.fn<ProvisioningQueryExecutor>();
      const repository = createProvisioningRepository(execute);
      const code = failureCode as "payment_failed";

      await expectRepositoryError(
        repository.recordSendingDomainFailed({
          failureCode: code,
          sendingDomainId,
        }),
        "invalid_input",
      );
      await expectRepositoryError(
        repository.recordSendingInboxOrderFailed({
          failureCode: code,
          sendingInboxId: firstInboxId,
        }),
        "invalid_input",
      );
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("rejects a failure answer that is not the acknowledgement", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockResolvedValue([{ recorded: null }]);

    await expectRepositoryError(
      createProvisioningRepository(execute).recordSendingDomainFailed({
        failureCode: "domain_invalid",
        sendingDomainId,
      }),
      "invalid_result",
    );
  });

  it("uses the supplied error factory", async () => {
    const execute = vi
      .fn<ProvisioningQueryExecutor>()
      .mockRejectedValue(new Error("connection reset"));
    const failure = new Error("runtime unavailable");

    await expect(
      createProvisioningRepository(
        execute,
        () => failure,
      ).loadRoleSendingIntent({ sendingDomainId }),
    ).rejects.toBe(failure);
  });
});

describe("provisioningStoreFor", () => {
  it("presents the flat members as the port", async () => {
    const store = {
      loadRoleSendingIntent: vi.fn().mockResolvedValue(null),
      loadRoleSendingMailboxIntent: vi.fn().mockResolvedValue(null),
      recordSendingDomainFailed: vi.fn().mockResolvedValue(undefined),
      recordSendingDomainOrdered: vi
        .fn()
        .mockResolvedValue({ providerMappingId }),
      recordSendingInboxOrderFailed: vi.fn().mockResolvedValue(undefined),
    };

    const port = provisioningStoreFor(store);

    await expect(port.loadIntent({ sendingDomainId })).resolves.toBeNull();
    await expect(
      port.loadMailboxIntent({ sendingInboxId: firstInboxId }),
    ).resolves.toBeNull();
    await expect(
      port.recordDomainOrdered({ externalId: domainName, sendingDomainId }),
    ).resolves.toEqual({ providerMappingId });
    await port.recordDomainFailed({
      failureCode: "domain_invalid",
      sendingDomainId,
    });
    await port.recordInboxOrderFailed({
      failureCode: "domain_invalid",
      sendingInboxId: firstInboxId,
    });
    expect(store.loadRoleSendingIntent).toHaveBeenCalledWith({
      sendingDomainId,
    });
    expect(store.recordSendingDomainFailed).toHaveBeenCalledWith({
      failureCode: "domain_invalid",
      sendingDomainId,
    });
    expect(store.recordSendingInboxOrderFailed).toHaveBeenCalledWith({
      failureCode: "domain_invalid",
      sendingInboxId: firstInboxId,
    });
    expect(Object.isFrozen(port)).toBe(true);
  });
});
