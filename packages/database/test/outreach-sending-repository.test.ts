import { describe, expect, it, vi } from "vitest";

import type {
  AddRoleSendingMailboxCommand,
  LaunchCampaignCommand,
  OutreachActor,
  RetireRoleSendingCommand,
  SetupRoleSendingCommand,
  UpdateSendingInboxIdentityCommand,
} from "@provena/application";

import {
  createOutreachSendingRepository,
  type OutreachSendingQueryExecutor,
} from "../src/outreach-sending-repository.js";

const emptyMemberCounts = Object.freeze({
  pending: 0,
  eligible: 0,
  linkedinOnly: 0,
  blocked: 0,
  enrolled: 0,
  completed: 0,
});

const memberId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const authUserId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const roleId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const companyId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const domainId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const inboxId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const campaignId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const outboxEventId = "33333333-3333-4333-8333-333333333333";
const correlationId = "44444444-4444-4444-8444-444444444444";
const safeDatabaseError = "The runtime database is unavailable.";
const orderedAt = new Date("2026-08-10T09:00:00.000Z");
const provisioningStartedAt = new Date("2026-08-10T10:00:00.000Z");
const warmupStartedAt = new Date("2026-08-10T09:00:00.000Z");

const actor: OutreachActor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const summaryRow = Object.freeze({
  campaignId,
  campaignLockVersion: 0n,
  campaignSequenceSendable: true,
  campaignStatus: "draft",
  clientReviewedVersionId: null,
  companyId,
  companyName: "Warp",
  companyPrimaryDomain: "warp.example",
  companySlug: "warp",
  currentVersionId: versionId,
  domainFailureCode: null,
  domainName: "warpcareers.com",
  domainForwardingDomain: "warp.example",
  domainOrderedAt: orderedAt,
  domainProvisioningStartedAt: provisioningStartedAt,
  domainStatus: "ready",
  hiringManagerEmail: "sarah@warp.example",
  hiringManagerName: "Sarah Chen",
  launchedVersionId: null,
  policyInboxDailySendCap: 15,
  policyMinimumHealthScore: 90,
  policyMinimumWarmupHours: 96,
  unusableRecipientNameCount: 0,
  memberCounts: emptyMemberCounts,
  roleId,
  roleTitle: "Senior SDR",
  sendingDomainId: domainId,
});

const inboxRow = Object.freeze({
  inboxOrigin: "provisioned",
  inboxClientConnectionStatus: null,
  inboxHaltedAt: null,
  inboxEmail: "sarah@warpcareers.com",
  inboxFirstName: "Sarah",
  inboxHasSent: false,
  inboxIdentityStatus: "verified",
  inboxHealthStatus: "healthy",
  inboxId,
  inboxLastHealthSyncAt: orderedAt,
  inboxLastName: "Chen",
  inboxLocalPart: "sarah",
  inboxProviderReportedDailyCap: 12,
  inboxRetiredAt: null,
  inboxSafeToSendAt: orderedAt,
  inboxTitle: "Head of Talent",
  inboxSlowRampEnabled: true,
  inboxWarmupEnabled: true,
  inboxWarmupHealthScore: 96,
  inboxWarmupInboxCount: 118,
  inboxWarmupSentCount: 123,
  inboxWarmupStartedAt: warmupStartedAt,
  inboxWarmupStatus: "ready",
});

function repository(execute: OutreachSendingQueryExecutor) {
  return createOutreachSendingRepository(
    execute,
    () => new Error(safeDatabaseError),
  );
}

function executorReturning(
  ...results: readonly unknown[]
): OutreachSendingQueryExecutor {
  let call = 0;
  return vi.fn().mockImplementation(async () => {
    const result = results[Math.min(call, results.length - 1)];
    call += 1;
    return result;
  });
}

function setupCommand(
  overrides: Partial<SetupRoleSendingCommand> = {},
): SetupRoleSendingCommand {
  return Object.freeze({
    ...actor,
    correlationId,
    domainName: "warpcareers.com",
    forwardingDomain: "warp.example",
    idempotencyKey: "setup-1",
    inboxes: Object.freeze([
      {
        firstName: "Sarah",
        lastName: "Chen",
        localPart: "sarah",
        title: "Head of Talent",
      },
    ]),
    roleId,
    ...overrides,
  });
}

function mailboxCommand(
  overrides: Partial<AddRoleSendingMailboxCommand> = {},
): AddRoleSendingMailboxCommand {
  return Object.freeze({
    ...actor,
    correlationId,
    firstName: "Ana",
    idempotencyKey: "add-mailbox-1",
    lastName: "Diaz",
    localPart: "ana",
    roleId,
    title: "Recruiting Lead",
    ...overrides,
  });
}

function launchCommand(
  overrides: Partial<LaunchCampaignCommand> = {},
): LaunchCampaignCommand {
  return Object.freeze({
    ...actor,
    campaignId,
    correlationId,
    expectedLockVersion: 0n,
    ...overrides,
  });
}

describe("loading the Role outreach setup", () => {
  it("keeps the captured target separate from a changed company website", async () => {
    const execute = executorReturning(
      [{ ...summaryRow, companyPrimaryDomain: "new-company.example.test" }],
      [inboxRow],
    );
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      roleId,
    );
    expect(setup?.companyPrimaryDomain).toBe("new-company.example.test");
    expect(setup?.domain?.forwardingDomain).toBe("warp.example");
    expect(vi.mocked(execute).mock.calls[0]?.[0].join(" ")).toContain(
      "private.load_role_outreach_summary_with_forwarding(",
    );
  });

  it("reads a complete stored website destination unchanged", async () => {
    const destination =
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings";
    const execute = executorReturning(
      [{ ...summaryRow, domainForwardingDomain: destination }],
      [inboxRow],
    );
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      roleId,
    );
    expect(setup?.domain?.forwardingDomain).toBe(destination);
  });

  it("preserves an unknown legacy destination without inventing forwarding", async () => {
    const setup = await repository(
      executorReturning(
        [{ ...summaryRow, domainForwardingDomain: null }],
        [inboxRow],
      ),
    ).loadRoleOutreachSetup(actor, roleId);
    expect(setup?.companyPrimaryDomain).toBe("warp.example");
    expect(setup?.domain?.forwardingDomain).toBeNull();
  });

  it.each([
    undefined,
    42,
    "",
    "Warp.Example",
    "https://warp.example",
    "warp.example/careers",
  ])(
    "rejects an invalid captured forwarding destination %s",
    async (domainForwardingDomain) => {
      const execute = executorReturning([
        { ...summaryRow, domainForwardingDomain },
      ]);
      await expect(
        repository(execute).loadRoleOutreachSetup(actor, roleId),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it.each([null, undefined, -1, 1.5, "1", Number.NaN])(
    "fails closed on invalid name-blocker count %s",
    async (unusableRecipientNameCount) => {
      const execute = executorReturning([
        { ...summaryRow, unusableRecipientNameCount },
      ]);
      await expect(
        repository(execute).loadRoleOutreachSetup(actor, roleId),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it("maps all six counts through the protected JSON column", async () => {
    const memberCounts = {
      pending: 1,
      eligible: 2,
      linkedinOnly: 3,
      blocked: 4,
      enrolled: 5,
      completed: 6,
    };
    const execute = executorReturning(
      [{ ...summaryRow, memberCounts }],
      [inboxRow],
    );
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      roleId,
    );
    expect(setup?.memberCounts).toEqual(memberCounts);
    expect(vi.mocked(execute).mock.calls[0]?.[0].join(" ")).toContain(
      'loaded.member_counts_json as "memberCounts"',
    );
  });

  it.each([
    null,
    { pending: 1 },
    { ...emptyMemberCounts, eligible: -1 },
    { ...emptyMemberCounts, eligible: "1" },
    { ...emptyMemberCounts, extra: 1 },
    { ...emptyMemberCounts, eligible: Number.MAX_SAFE_INTEGER + 1 },
  ])(
    "refuses malformed member counts before loading more data %#",
    async (memberCounts) => {
      const execute = executorReturning([{ ...summaryRow, memberCounts }]);
      await expect(
        repository(execute).loadRoleOutreachSetup(actor, roleId),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it("maps the summary and its inboxes", async () => {
    const setup = await repository(
      executorReturning([summaryRow], [inboxRow]),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup).toMatchObject({
      companyName: "Warp",
      companyPrimaryDomain: "warp.example",
      domain: { domainName: "warpcareers.com", id: domainId, status: "ready" },
      policy: {
        inboxDailySendCap: 15,
        minimumHealthScore: 90,
        minimumWarmupHours: 96,
      },
      unusableRecipientNameCount: 0,
      memberCounts: emptyMemberCounts,
      roleTitle: "Senior SDR",
    });
    // Every mailbox carries its own person, so the adapter must map the
    // identity per inbox rather than once for the Role.
    expect(setup?.inboxes).toEqual([
      {
        origin: "provisioned",
        clientConnectionStatus: null,
        haltedAt: null,
        email: "sarah@warpcareers.com",
        firstName: "Sarah",
        healthScore: 96,
        healthStatus: "healthy",
        id: inboxId,
        lastHealthSyncAt: orderedAt,
        lastName: "Chen",
        hasSent: false,
        identityStatus: "verified",
        localPart: "sarah",
        providerReportedDailyCap: 12,
        retiredAt: null,
        title: "Head of Talent",
        slowRampEnabled: true,
        warmupEnabled: true,
        warmupInboxCount: 118,
        warmupSentCount: 123,
        warmupStartedAt,
        warmupStatus: "ready",
      },
    ]);
    expect(setup?.campaign).toMatchObject({
      clientReviewedVersionId: null,
      currentVersionId: versionId,
      lockVersion: 0n,
      status: "draft",
    });
  });

  // The card splits a failed order by who can act on it, which it can only do
  // from the stored reason, so the adapter carries the code through as written.
  it("maps a failed domain with the reason the worker recorded", async () => {
    const setup = await repository(
      executorReturning(
        [
          {
            ...summaryRow,
            domainFailureCode: "domain_unavailable",
            domainStatus: "failed",
          },
        ],
        [{ ...inboxRow, inboxWarmupStatus: "not_started" }],
      ),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup?.domain).toEqual({
      domainName: "warpcareers.com",
      forwardingDomain: "warp.example",
      failureCode: "domain_unavailable",
      id: domainId,
      orderedAt,
      provisioningStartedAt,
      status: "failed",
    });
  });

  // A failure the worker could not name is not one the card may name either:
  // the reason stays null and the card hands the failure to Provena.
  it("maps a failed domain the worker could not describe", async () => {
    const setup = await repository(
      executorReturning(
        [
          {
            ...summaryRow,
            domainProvisioningStartedAt: null,
            domainStatus: "failed",
          },
        ],
        [{ ...inboxRow, inboxWarmupStatus: "not_started" }],
      ),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup?.domain).toEqual({
      domainName: "warpcareers.com",
      forwardingDomain: "warp.example",
      failureCode: null,
      id: domainId,
      orderedAt,
      provisioningStartedAt: null,
      status: "failed",
    });
  });

  it("maps a mailbox the sync has not yet reported on", async () => {
    const setup = await repository(
      executorReturning(
        [summaryRow],
        [
          {
            ...inboxRow,
            inboxHealthStatus: "unknown",
            inboxLastHealthSyncAt: null,
            inboxWarmupHealthScore: null,
          },
        ],
      ),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup?.inboxes[0]).toMatchObject({
      healthScore: null,
      healthStatus: "unknown",
      lastHealthSyncAt: null,
    });
  });

  it("refuses a health status the sync could not have written", async () => {
    await expect(
      repository(
        executorReturning(
          [summaryRow],
          [{ ...inboxRow, inboxHealthStatus: "Healthy; drop table" }],
        ),
      ).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("loads role inboxes even when no domain has been ordered", async () => {
    const execute = executorReturning(
      [
        {
          ...summaryRow,
          domainName: null,
          domainOrderedAt: null,
          domainProvisioningStartedAt: null,
          domainStatus: null,
          sendingDomainId: null,
        },
      ],
      [],
    );
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      roleId,
    );

    expect(setup?.domain).toBeNull();
    expect(setup?.inboxes).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(vi.mocked(execute).mock.calls[1]?.[0].join("")).toContain(
      "private.load_role_sending_inboxes_for_activation",
    );
    expect(vi.mocked(execute).mock.calls[1]?.slice(1)).toEqual([
      memberId,
      authUserId,
      roleId,
    ]);
  });

  it("reports an unknown Role without querying at all", async () => {
    const execute = executorReturning([]);
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      "demo-role",
    );

    expect(setup).toBeNull();
    expect(execute).not.toHaveBeenCalled();
  });

  it("reports a Role the summary could not find", async () => {
    const setup = await repository(
      executorReturning([{ ...summaryRow, roleId: null }]),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup).toBeNull();
  });

  // Zero rows means the guarded function refused the actor. That is not an
  // absent Role, and it must not be reported as one.
  it("raises the safe error when the actor is refused", async () => {
    await expect(
      repository(executorReturning([])).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it.each([
    ["an unexpected column", [{ ...summaryRow, surprise: 1 }]],
    ["a non-canonical identifier", [{ ...summaryRow, roleId: "ROLE" }]],
    [
      "a policy score out of range",
      [{ ...summaryRow, policyMinimumHealthScore: 101 }],
    ],
    ["more than one row", [summaryRow, summaryRow]],
  ])("refuses to believe %s", async (_label, rows) => {
    await expect(
      repository(executorReturning(rows)).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses an inbox row it cannot verify", async () => {
    await expect(
      repository(
        executorReturning(
          [summaryRow],
          [{ ...inboxRow, inboxWarmupStatus: "cooking" }],
        ),
      ).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  // A mailbox with no person cannot sign its own mail, so a row missing the
  // identity is a contract mismatch rather than a mailbox to display blank.
  it("refuses an inbox row with no person on it", async () => {
    const withoutPerson: Record<string, unknown> = { ...inboxRow };
    delete withoutPerson.inboxLastName;

    await expect(
      repository(
        executorReturning([summaryRow], [withoutPerson]),
      ).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a health score outside the recordable range", async () => {
    await expect(
      repository(
        executorReturning(
          [summaryRow],
          [{ ...inboxRow, inboxWarmupHealthScore: 120 }],
        ),
      ).loadRoleOutreachSetup(actor, roleId),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("setting up a Role's sending", () => {
  const setUpRow = Object.freeze({
    orderedCampaignId: campaignId,
    orderedOutboxEventId: outboxEventId,
    orderedSendingDomainId: domainId,
    outcome: "set_up",
  });

  it("maps a completed setup", async () => {
    const result = await repository(
      executorReturning([setUpRow]),
    ).setupRoleSending(setupCommand());

    expect(result).toEqual({
      campaignId,
      outboxEventId,
      outcome: "set_up",
      sendingDomainId: domainId,
    });
  });

  it("passes the captured target as its own SQL parameter", async () => {
    const execute = executorReturning([setUpRow]);
    const command = setupCommand({ forwardingDomain: "client.example.test" });
    await repository(execute).setupRoleSending(command);
    expect(vi.mocked(execute).mock.calls[0]?.slice(1)).toEqual([
      memberId,
      authUserId,
      roleId,
      command.domainName,
      "client.example.test",
      JSON.stringify(command.inboxes),
      command.idempotencyKey,
      correlationId,
    ]);
  });

  it("sends a canonical full website URL to the guarded setup door", async () => {
    const destination =
      "http://jobs.example.test:8080/Careers?Team=Sales#Openings";
    const execute = executorReturning([setUpRow]);
    await repository(execute).setupRoleSending(
      setupCommand({ forwardingDomain: destination }),
    );
    expect(vi.mocked(execute).mock.calls[0]).toContain(destination);
  });

  it.each([
    "",
    "https://client.example.test",
    "Client.Example.Test",
    "client.example.test/careers",
    "warpcareers.com",
    "https://warpcareers.com/Careers?Team=Sales#Openings",
  ])(
    "refuses invalid or noncanonical destination %s without querying",
    async (forwardingDomain) => {
      const execute = executorReturning([setUpRow]);
      await expect(
        repository(execute).setupRoleSending(
          setupCommand({ forwardingDomain }),
        ),
      ).rejects.toThrow(safeDatabaseError);
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it("maps a replayed setup as the same domain", async () => {
    const result = await repository(
      executorReturning([{ ...setUpRow, outcome: "already_set_up" }]),
    ).setupRoleSending(setupCommand());

    expect(result).toMatchObject({
      outcome: "already_set_up",
      sendingDomainId: domainId,
    });
  });

  // The mailboxes cross as one JSON value rather than parallel arrays, so an
  // address can never be paired with a different mailbox's person.
  it("sends every mailbox as one JSON value", async () => {
    const execute = executorReturning([setUpRow]);
    await repository(execute).setupRoleSending(
      setupCommand({
        inboxes: Object.freeze([
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            title: "Head of Talent",
          },
          {
            firstName: "Priya",
            lastName: "Raman",
            localPart: "priya",
            title: "Recruiting Lead",
          },
        ]),
      }),
    );

    // The keys are the ones `private.setup_role_sending` reads, so a rename on
    // either side would surface here rather than as a blank person in SQL.
    expect(vi.mocked(execute).mock.calls[0]).toContain(
      JSON.stringify([
        {
          firstName: "Sarah",
          lastName: "Chen",
          localPart: "sarah",
          title: "Head of Talent",
        },
        {
          firstName: "Priya",
          lastName: "Raman",
          localPart: "priya",
          title: "Recruiting Lead",
        },
      ]),
    );
  });

  it.each([
    ["role_already_set_up"],
    ["too_many_inboxes"],
    ["inbox_required"],
  ] as const)(
    "maps the %s refusal without demanding identifiers",
    async (outcome) => {
      const result = await repository(
        executorReturning([
          {
            orderedCampaignId: null,
            orderedOutboxEventId: null,
            orderedSendingDomainId: null,
            outcome,
          },
        ]),
      ).setupRoleSending(setupCommand());

      expect(result).toEqual({ outcome });
    },
  );

  it.each([
    ["no mailbox", { inboxes: Object.freeze([]) }],
    ["a blank idempotency key", { idempotencyKey: "   " }],
    ["an unusable correlation identifier", { correlationId: "not-a-uuid" }],
    [
      "a blank title",
      {
        inboxes: Object.freeze([
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            title: "",
          },
        ]),
      },
    ],
    [
      "a mailbox with no first name",
      {
        inboxes: Object.freeze([
          {
            firstName: "  ",
            lastName: "Chen",
            localPart: "sarah",
            title: "Head of Talent",
          },
        ]),
      },
    ],
    [
      "a mailbox with no last name",
      {
        inboxes: Object.freeze([
          {
            firstName: "Sarah",
            lastName: "",
            localPart: "sarah",
            title: "Head of Talent",
          },
        ]),
      },
    ],
    [
      "a last name the column would refuse",
      {
        inboxes: Object.freeze([
          {
            firstName: "Sarah",
            lastName: "C".repeat(61),
            localPart: "sarah",
            title: "Head of Talent",
          },
        ]),
      },
    ],
  ])("refuses to send a command with %s", async (_label, overrides) => {
    const execute = executorReturning([setUpRow]);

    await expect(
      repository(execute).setupRoleSending(setupCommand(overrides)),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ ...setUpRow, outcome: "shipped" }]),
      ).setupRoleSending(setupCommand()),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("adding a mailbox to an ordered domain", () => {
  const addedRow = Object.freeze({
    addedOutboxEventId: outboxEventId,
    addedSendingInboxId: inboxId,
    outcome: "added",
  });

  it("maps an added mailbox", async () => {
    const result = await repository(
      executorReturning([addedRow]),
    ).addRoleSendingMailbox(mailboxCommand());

    expect(result).toEqual({
      outboxEventId,
      outcome: "added",
      sendingInboxId: inboxId,
    });
  });

  it("maps a replay as the same mailbox", async () => {
    const result = await repository(
      executorReturning([{ ...addedRow, outcome: "already_added" }]),
    ).addRoleSendingMailbox(mailboxCommand());

    expect(result).toMatchObject({
      outcome: "already_added",
      sendingInboxId: inboxId,
    });
  });

  it.each([
    ["actor_forbidden"],
    ["role_not_found"],
    ["domain_not_ready"],
    ["too_many_inboxes"],
    ["local_part_taken"],
    ["invalid_request"],
  ] as const)(
    "maps the %s refusal without demanding identifiers",
    async (outcome) => {
      const result = await repository(
        executorReturning([
          {
            addedOutboxEventId: null,
            addedSendingInboxId: null,
            outcome,
          },
        ]),
      ).addRoleSendingMailbox(mailboxCommand());

      expect(result).toEqual({ outcome });
    },
  );

  it.each([
    ["a blank idempotency key", { idempotencyKey: "   " }],
    ["an unusable correlation identifier", { correlationId: "not-a-uuid" }],
    ["an unusable Role identifier", { roleId: "not-a-uuid" }],
    ["a blank local part", { localPart: "   " }],
    ["a local part the column would refuse", { localPart: "a".repeat(65) }],
    ["no first name", { firstName: " " }],
    ["no last name", { lastName: "" }],
    ["a last name the column would refuse", { lastName: "D".repeat(61) }],
    ["a blank title", { title: "" }],
  ])("refuses to send a command with %s", async (_label, overrides) => {
    const execute = executorReturning([addedRow]);

    await expect(
      repository(execute).addRoleSendingMailbox(mailboxCommand(overrides)),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ ...addedRow, outcome: "queued" }]),
      ).addRoleSendingMailbox(mailboxCommand()),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a row that names no mailbox", async () => {
    await expect(
      repository(
        executorReturning([{ ...addedRow, addedSendingInboxId: null }]),
      ).addRoleSendingMailbox(mailboxCommand()),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("launching a campaign", () => {
  const blockedRow = Object.freeze({
    effectiveDailyCap: 15,
    inboxWarmupHealthScore: 72,
    inboxWarmupStartedAt: warmupStartedAt,
    launchedCampaignStatus: "draft",
    launchedLockVersion: 0n,
    outcome: "blocked",
    policyMinimumHealthScore: 90,
    policyMinimumWarmupHours: 96,
    projectedSafeToSendAt: orderedAt,
    unmetGates: ["warmup_health", "client_review"],
  });

  it("maps a refusal and every gate it names", async () => {
    const result = await repository(
      executorReturning([blockedRow]),
    ).launchCampaign(launchCommand());

    expect(result).toMatchObject({
      healthScore: 72,
      minimumHealthScore: 90,
      outcome: "blocked",
      unmetGates: ["warmup_health", "client_review"],
    });
  });

  it("maps a launch", async () => {
    const result = await repository(
      executorReturning([
        {
          ...blockedRow,
          launchedCampaignStatus: "launched",
          launchedLockVersion: 1n,
          outcome: "launched",
          unmetGates: [],
        },
      ]),
    ).launchCampaign(launchCommand());

    expect(result).toMatchObject({
      lockVersion: 1n,
      outcome: "launched",
      unmetGates: [],
    });
  });

  // A gate name the application does not know is a contract mismatch, and
  // believing it would silently drop a block from the refusal message.
  it("refuses a gate name it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ ...blockedRow, unmetGates: ["vibes"] }]),
      ).launchCampaign(launchCommand()),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a negative expected lock version before querying", async () => {
    const execute = executorReturning([blockedRow]);

    await expect(
      repository(execute).launchCampaign(
        launchCommand({ expectedLockVersion: -1n }),
      ),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("checking domain availability", () => {
  it.each(["unclaimed", "already_ordered", "actor_forbidden"] as const)(
    "maps the %s outcome",
    async (outcome) => {
      const result = await repository(
        executorReturning([{ outcome }]),
      ).checkSendingDomainAvailability(actor, "warpcareers.com");

      expect(result).toBe(outcome);
    },
  );

  it("refuses an outcome it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ outcome: "maybe" }]),
      ).checkSendingDomainAvailability(actor, "warpcareers.com"),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("correcting a mailbox identity", () => {
  const identityCommand: UpdateSendingInboxIdentityCommand = Object.freeze({
    ...actor,
    correlationId,
    expectedFirstName: "Sarah",
    expectedLastName: "Chen",
    expectedTitle: "Head of Talent",
    firstName: "Sarah",
    lastName: "Chen-Okafor",
    sendingInboxId: inboxId,
    title: "Head of Recruiting",
  });

  it("sends the identity to the guarded door and maps the outcome", async () => {
    const execute = executorReturning([{ outcome: "updated" }]);
    const result =
      await repository(execute).updateSendingInboxIdentity(identityCommand);

    expect(result).toEqual({ outcome: "updated" });
    const [query, ...values] = vi.mocked(execute).mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.update_sending_inbox_identity");
    expect(values).toEqual([
      memberId,
      authUserId,
      inboxId,
      "Sarah",
      "Chen",
      "Head of Talent",
      "Sarah",
      "Chen-Okafor",
      "Head of Recruiting",
      correlationId,
    ]);
  });

  it.each([
    "actor_forbidden",
    "already_sent",
    "identity_conflict",
    "inbox_not_found",
    "invalid_request",
  ] as const)("maps the %s refusal", async (outcome) => {
    const result = await repository(
      executorReturning([{ outcome }]),
    ).updateSendingInboxIdentity(identityCommand);

    expect(result).toEqual({ outcome });
  });

  it.each([
    ["a blank first name", { firstName: "   " }],
    ["a blank last name", { lastName: "" }],
    ["a blank title", { title: " " }],
    ["an over-long first name", { firstName: "S".repeat(61) }],
    ["an over-long title", { title: "T".repeat(61) }],
    ["a mailbox identifier that is not a UUID", { sendingInboxId: "sarah" }],
  ])("refuses %s before querying", async (_label, overrides) => {
    const execute = executorReturning([{ outcome: "updated" }]);

    await expect(
      repository(execute).updateSendingInboxIdentity({
        ...identityCommand,
        ...overrides,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ outcome: "renamed" }]),
      ).updateSendingInboxIdentity(identityCommand),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("retiring a Role's sending", () => {
  const retireCommand: RetireRoleSendingCommand = Object.freeze({
    ...actor,
    correlationId,
    roleId,
  });

  const retiredMailbox = Object.freeze({
    firstName: "Sarah",
    lastName: "Chen",
    localPart: "sarah",
    title: "Head of Talent",
  });

  it("maps the retired mailboxes the dialog reopens with", async () => {
    const execute = executorReturning([
      { outcome: "retired", retiredMailboxes: [retiredMailbox] },
    ]);
    const result = await repository(execute).retireRoleSending(retireCommand);

    expect(result).toEqual({
      mailboxes: [retiredMailbox],
      outcome: "retired",
    });
    const [query, ...values] = vi.mocked(execute).mock.calls[0] ?? [];
    expect(query?.join("?")).toContain("private.retire_role_sending");
    expect(values).toEqual([memberId, authUserId, roleId, correlationId]);
  });

  // A Role whose domain carried no live mailbox still retires; the dialog then
  // reopens empty rather than not at all.
  it("accepts a retirement that returned no mailboxes", async () => {
    const result = await repository(
      executorReturning([{ outcome: "retired", retiredMailboxes: [] }]),
    ).retireRoleSending(retireCommand);

    expect(result).toEqual({ mailboxes: [], outcome: "retired" });
  });

  it.each([
    "actor_forbidden",
    "campaign_live",
    "has_sent",
    "nothing_to_retire",
    "role_not_found",
  ] as const)("maps the %s refusal without mailboxes", async (outcome) => {
    const result = await repository(
      executorReturning([{ outcome, retiredMailboxes: null }]),
    ).retireRoleSending(retireCommand);

    expect(result).toEqual({ outcome });
  });

  it.each([
    ["a mailbox that is not an object", [1]],
    ["a mailbox missing a name", [{ ...retiredMailbox, lastName: undefined }]],
    ["a mailbox carrying an extra key", [{ ...retiredMailbox, id: "x" }]],
    ["something that is not a list", { localPart: "sarah" }],
  ])("refuses %s in the retirement result", async (_label, mailboxes) => {
    await expect(
      repository(
        executorReturning([
          { outcome: "retired", retiredMailboxes: mailboxes },
        ]),
      ).retireRoleSending(retireCommand),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("refuses a Role identifier that is not a UUID before querying", async () => {
    const execute = executorReturning([
      { outcome: "retired", retiredMailboxes: [] },
    ]);

    await expect(
      repository(execute).retireRoleSending({
        ...retireCommand,
        roleId: "demo-role",
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("connected mailbox projection", () => {
  it("loads assigned inboxes without inventing a purchased domain", async () => {
    const setup = await repository(
      executorReturning(
        [
          {
            ...summaryRow,
            domainName: null,
            domainOrderedAt: null,
            domainProvisioningStartedAt: null,
            domainStatus: null,
            sendingDomainId: null,
          },
        ],
        [
          {
            ...inboxRow,
            inboxOrigin: "client_connected",
            inboxClientConnectionStatus: "connected",
            inboxWarmupStartedAt: null,
            inboxWarmupHealthScore: null,
            inboxWarmupEnabled: false,
            inboxSlowRampEnabled: false,
            inboxProviderReportedDailyCap: 75,
            inboxSafeToSendAt: null,
          },
        ],
      ),
    ).loadRoleOutreachSetup(actor, roleId);
    expect(setup?.domain).toBeNull();
    expect(setup?.inboxes).toHaveLength(1);
    expect(setup?.inboxes[0]).toMatchObject({
      origin: "client_connected",
      warmupStartedAt: null,
      healthScore: null,
      warmupEnabled: false,
    });
  });

  it.each([undefined, "active", "CONNECTED", 1])(
    "rejects unknown client connection status %s",
    async (inboxClientConnectionStatus) => {
      await expect(
        repository(
          executorReturning(
            [summaryRow],
            [
              {
                ...inboxRow,
                inboxOrigin: "client_connected",
                inboxClientConnectionStatus,
              },
            ],
          ),
        ).loadRoleOutreachSetup(actor, roleId),
      ).rejects.toThrow(safeDatabaseError);
    },
  );

  it("preserves unavailable legacy client lifecycle instead of inventing connectivity", async () => {
    const result = await repository(
      executorReturning(
        [summaryRow],
        [
          {
            ...inboxRow,
            inboxOrigin: "client_connected",
            inboxClientConnectionStatus: null,
          },
        ],
      ),
    ).loadRoleOutreachSetup(actor, roleId);
    expect(result?.inboxes[0]?.clientConnectionStatus).toBeNull();
  });

  it.each([null, undefined, "existing", "CLIENT_CONNECTED", 1])(
    "rejects unrecognized origin %s",
    async (inboxOrigin) => {
      await expect(
        repository(
          executorReturning([summaryRow], [{ ...inboxRow, inboxOrigin }]),
        ).loadRoleOutreachSetup(actor, roleId),
      ).rejects.toThrow(safeDatabaseError);
    },
  );
});
