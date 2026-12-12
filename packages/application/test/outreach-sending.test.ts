import { describe, expect, it, vi } from "vitest";

import {
  addRoleSendingMailbox,
  launchCampaign,
  loadRoleOutreachSetup,
  maximumRoleInboxes,
  retireRoleSending,
  setupRoleSending,
  updateSendingInboxIdentity,
  type AddRoleSendingMailboxCommand,
  type AddRoleSendingMailboxPortResult,
  type LaunchCampaignPortResult,
  type OutreachActor,
  type OutreachSendingPort,
  type RetireRoleSendingPortResult,
  type RoleOutreachSetupSnapshot,
  type SetupRoleSendingCommand,
  type SetupRoleSendingPortResult,
  type UpdateSendingInboxIdentityPortResult,
} from "../src/index.js";
import { proposeSenderName, type SendingInboxSnapshot } from "@provena/domain";

const emptyMemberCounts = Object.freeze({
  pending: 0,
  eligible: 0,
  linkedinOnly: 0,
  blocked: 0,
  enrolled: 0,
  completed: 0,
});

const actor: OutreachActor = Object.freeze({
  actorAuthUserId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  actorMemberId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
});

const now = new Date("2026-09-04T12:00:00.000Z");
const versionId = "22222222-2222-4222-8222-222222222222";

function hoursBefore(hours: number): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

function inbox(
  overrides: Partial<SendingInboxSnapshot> = {},
): SendingInboxSnapshot {
  return Object.freeze({
    origin: "provisioned",
    clientConnectionStatus: null,
    haltedAt: null,
    email: "sarah@warpcareers.com",
    healthScore: 96,
    hasSent: false,
    identityStatus: "verified",
    healthStatus: "healthy",
    id: "11111111-1111-4111-8111-111111111111",
    lastHealthSyncAt: hoursBefore(1),
    localPart: "sarah",
    providerReportedDailyCap: null,
    retiredAt: null,
    firstName: "Sarah",
    lastName: "Chen",
    title: "Head of Talent",
    slowRampEnabled: true,
    warmupInboxCount: 118,
    warmupSentCount: 123,
    warmupEnabled: true,
    warmupStartedAt: hoursBefore(500),
    warmupStatus: "ready",
    ...overrides,
  });
}

function snapshot(
  overrides: Partial<RoleOutreachSetupSnapshot> = {},
): RoleOutreachSetupSnapshot {
  return Object.freeze({
    campaign: Object.freeze({
      clientReviewedVersionId: null,
      currentVersionId: versionId,
      id: "33333333-3333-4333-8333-333333333333",
      launchedVersionId: null,
      lockVersion: BigInt(0),
      sequenceIsSendable: true,
      status: "draft",
    }),
    companyId: "44444444-4444-4444-8444-444444444444",
    companyName: "Warp",
    companyPrimaryDomain: "warp.example",
    companySlug: "warp",
    domain: Object.freeze({
      domainName: "warpcareers.com",
      forwardingDomain: "warp.example",
      failureCode: null,
      id: "55555555-5555-4555-8555-555555555555",
      orderedAt: hoursBefore(600),
      provisioningStartedAt: hoursBefore(590),
      status: "ready",
    }),
    hiringManagerEmail: "sarah@warp.example",
    hiringManagerName: "Sarah Chen",
    inboxes: Object.freeze([inbox()]),
    policy: Object.freeze({
      inboxDailySendCap: 15,
      minimumHealthScore: 90,
      minimumWarmupHours: 96,
    }),
    unusableRecipientNameCount: 0,
    memberCounts: emptyMemberCounts,
    roleId: "66666666-6666-4666-8666-666666666666",
    roleTitle: "Senior SDR",
    ...overrides,
  });
}

function port(
  overrides: Partial<OutreachSendingPort> = {},
): OutreachSendingPort {
  return Object.freeze({
    addRoleSendingMailbox: vi.fn(
      async (): Promise<AddRoleSendingMailboxPortResult> => ({
        outboxEventId: "88888888-8888-4888-8888-888888888888",
        outcome: "added",
        sendingInboxId: "99999999-9999-4999-8999-999999999999",
      }),
    ),
    checkSendingDomainAvailability: vi.fn(async () => "unclaimed" as const),
    launchCampaign: vi.fn(async (): Promise<LaunchCampaignPortResult> => ({
      effectiveDailyCap: 15,
      healthScore: 96,
      lockVersion: BigInt(1),
      minimumHealthScore: 90,
      minimumWarmupHours: 96,
      outcome: "launched",
      safeToSendAt: hoursBefore(404),
      unmetGates: [],
      warmupStartedAt: hoursBefore(500),
    })),
    loadRoleOutreachSetup: vi.fn(async () => snapshot()),
    retireRoleSending: vi.fn(
      async (): Promise<RetireRoleSendingPortResult> => ({
        mailboxes: Object.freeze([
          Object.freeze({
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            title: "Head of Talent",
          }),
        ]),
        outcome: "retired",
      }),
    ),
    setupRoleSending: vi.fn(async (): Promise<SetupRoleSendingPortResult> => ({
      campaignId: "33333333-3333-4333-8333-333333333333",
      outboxEventId: "77777777-7777-4777-8777-777777777777",
      outcome: "set_up",
      sendingDomainId: "55555555-5555-4555-8555-555555555555",
    })),
    updateSendingInboxIdentity: vi.fn(
      async (): Promise<UpdateSendingInboxIdentityPortResult> => ({
        outcome: "updated",
      }),
    ),
    ...overrides,
  });
}

function senderNameFor(
  input: RoleOutreachSetupSnapshot,
): { firstName: string; lastName: string } | null {
  return proposeSenderName(input.hiringManagerName);
}

describe("loading the Role outreach setup", () => {
  it("projects connected-only capacity while retaining review and publication gates", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            domain: null,
            policy: {
              inboxDailySendCap: 150,
              minimumHealthScore: 90,
              minimumWarmupHours: 96,
            },
            inboxes: [
              inbox({
                origin: "client_connected",
                clientConnectionStatus: "connected",
                lastHealthSyncAt: now,
                warmupEnabled: false,
                warmupStartedAt: null,
                healthScore: null,
                slowRampEnabled: false,
                providerReportedDailyCap: 75,
              }),
            ],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.domain).toBeNull();
    expect(result.setup.state).toBe("ready");
    expect(result.setup.sendingCapacity).toBe(75);
    expect(result.setup.launchGates).toEqual([
      "client_review",
      "published_members",
    ]);
  });

  it("projects the state, the readiness of each inbox, and the launch gates", async () => {
    const result = await loadRoleOutreachSetup(
      port(),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.state).toBe("ready");
    expect(result.setup.inboxes[0]?.sendable).toBe(true);
    expect(result.setup.inboxes[0]?.effectiveDailyCap).toBe(15);
    expect(result.setup.launchGates).toEqual([
      "client_review",
      "published_members",
    ]);
    expect(result.setup.proposedSenderName).toEqual({
      firstName: "Sarah",
      lastName: "Chen",
    });
  });

  // A Role's throughput is Provena's per-mailbox figure times the mailboxes
  // that can send, not one inbox's ceiling and not the provider's number.
  it("multiplies the policy cap by the mailboxes that can send", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [
              inbox(),
              inbox({
                email: "priya@warpcareers.com",
                id: "77777777-7777-4777-8777-777777777777",
                localPart: "priya",
                firstName: "Priya",
                lastName: "Raman",
                title: "Recruiting Lead",
              }),
              inbox({
                email: "tom@warpcareers.com",
                id: "88888888-8888-4888-8888-888888888888",
                localPart: "tom",
                firstName: "Tom",
                lastName: "Alvarez",
                title: "Talent Partner",
              }),
            ],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.inboxes).toHaveLength(maximumRoleInboxes);
    expect(result.setup.sendingCapacity).toBe(45);
  });

  // A mailbox still warming has a cap on paper and cannot send today, so
  // counting it would promise throughput the launch gate refuses to deliver.
  it("counts only the mailboxes that can send today", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [
              inbox(),
              inbox({
                email: "priya@warpcareers.com",
                healthScore: 61,
                id: "77777777-7777-4777-8777-777777777777",
                localPart: "priya",
                firstName: "Priya",
                lastName: "Raman",
                title: "Recruiting Lead",
                warmupStatus: "warming",
              }),
            ],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.inboxes).toHaveLength(2);
    expect(result.setup.sendingCapacity).toBe(15);
  });

  // A Role with nothing sendable has no capacity rather than a capacity of
  // zero, so the screen says "not yet" instead of naming a number.
  it("reports no capacity at all when no mailbox can send", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [inbox({ healthScore: 61, warmupStatus: "warming" })],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.sendingCapacity).toBeNull();
  });

  it("reports the warming state and the warm-up gate together", async () => {
    const warming = snapshot({
      inboxes: Object.freeze([
        inbox({
          healthScore: 72,
          warmupStartedAt: hoursBefore(120),
          warmupStatus: "warming",
        }),
      ]),
    });
    const result = await loadRoleOutreachSetup(
      port({ loadRoleOutreachSetup: vi.fn(async () => warming) }),
      actor,
      warming.roleId,
      now,
      senderNameFor,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.setup.state).toBe("warming");
    expect(result.setup.launchGates).toEqual([
      "warmup_health",
      "client_review",
      "published_members",
    ]);
    expect(result.setup.campaignInbox?.gate.safeToSendAt).toEqual(
      hoursBefore(24),
    );
  });

  it("reports the missing Role rather than inventing an empty setup", async () => {
    const result = await loadRoleOutreachSetup(
      port({ loadRoleOutreachSetup: vi.fn(async () => null) }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      senderNameFor,
    );

    expect(result).toEqual({
      error: { code: "outreach_role_not_found", kind: "not_found" },
      ok: false,
    });
  });
});

describe("setting up a Role's sending", () => {
  type InboxDraft = SetupRoleSendingCommand["inboxes"][number];

  function draft(overrides: Partial<InboxDraft> = {}): InboxDraft {
    return Object.freeze({
      localPart: "sarah",
      firstName: "Sarah",
      lastName: "Chen",
      title: "Head of Talent",
      ...overrides,
    });
  }

  const command = Object.freeze({
    ...actor,
    correlationId: "88888888-8888-4888-8888-888888888888",
    domainName: "WarpCareers.com",
    forwardingDomain: "warp.example",
    idempotencyKey: "setup-1",
    inboxes: Object.freeze([draft()]),
    roleId: "66666666-6666-4666-8666-666666666666",
  });

  it("normalizes each mailbox before writing durable intent", async () => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
      forwardingDomain: " https://WWW.Client.Example.Test/ ",
      inboxes: Object.freeze([
        draft({
          firstName: " Sarah ",
          lastName: "Chen ",
          localPart: "Sarah",
        }),
      ]),
    });

    expect(result).toMatchObject({ ok: true, outcome: "set_up" });
    expect(sendingPort.setupRoleSending).toHaveBeenCalledWith(
      expect.objectContaining({
        domainName: "warpcareers.com",
        forwardingDomain: "https://www.client.example.test/",
        inboxes: [
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            title: "Head of Talent",
          },
        ],
      }),
    );
  });

  it.each([
    [
      "https://Jobs.Example.test:8443/Careers?Team=Sales#Openings",
      "https://jobs.example.test:8443/Careers?Team=Sales#Openings",
    ],
    ["jobs.example.test/careers", "https://jobs.example.test/careers"],
    [
      "http://jobs.example.test:8080/Careers",
      "http://jobs.example.test:8080/Careers",
    ],
  ])(
    "persists the complete normalized website destination %s",
    async (forwardingDomain, expected) => {
      const sendingPort = port();
      expect(
        await setupRoleSending(sendingPort, { ...command, forwardingDomain }),
      ).toMatchObject({ ok: true });
      expect(sendingPort.setupRoleSending).toHaveBeenCalledWith(
        expect.objectContaining({ forwardingDomain: expected }),
      );
    },
  );

  it.each([
    "",
    "https://WarpCareers.com/careers",
    "https://client.example.test:65536/",
    "javascript:alert(1)",
    "https://WarpCareers.com/",
    "localhost",
  ])(
    "refuses forwarding destination %s before persisting an order",
    async (forwardingDomain) => {
      const sendingPort = port();
      const result = await setupRoleSending(sendingPort, {
        ...command,
        forwardingDomain,
      });
      expect(result).toEqual({
        error: { code: "invalid_order_request", kind: "validation" },
        ok: false,
      });
      expect(sendingPort.setupRoleSending).not.toHaveBeenCalled();
    },
  );

  // Two mailboxes at one address is one mailbox, and the person the CPL typed
  // first is the one that survives.
  it("de-duplicates an address and keeps the first person typed", async () => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
      inboxes: Object.freeze([
        draft(),
        draft({
          firstName: "Someone",
          lastName: "Else",
          localPart: "Sarah",
          title: "Someone Else",
        }),
      ]),
    });

    expect(result).toMatchObject({ ok: true });
    expect(sendingPort.setupRoleSending).toHaveBeenCalledWith(
      expect.objectContaining({
        inboxes: [
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            title: "Head of Talent",
          },
        ],
      }),
    );
  });

  // A local part that is not a deliverable address is still refused, and the
  // refusal never reaches the database.
  it("refuses a local part that is not an address", async () => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
      inboxes: Object.freeze([draft({ localPart: "sarah chen" })]),
    });

    expect(result).toMatchObject({
      error: { code: "inbox_local_part_invalid" },
      ok: false,
    });
    expect(sendingPort.setupRoleSending).not.toHaveBeenCalled();
  });

  // Three at fifteen a day is the forty-five the weekly approval target
  // assumes, so a fourth mailbox is refused before the round trip. The database
  // refuses it again, and that refusal is the authority.
  it("refuses a fourth mailbox without asking the database", async () => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
      inboxes: Object.freeze([
        draft({ localPart: "sarah" }),
        draft({ localPart: "priya" }),
        draft({ localPart: "tom" }),
        draft({ localPart: "nina" }),
      ]),
    });

    expect(result).toMatchObject({
      error: { code: "too_many_inboxes", kind: "validation" },
      ok: false,
    });
    expect(sendingPort.setupRoleSending).not.toHaveBeenCalled();
  });

  it.each([
    ["no mailbox", { inboxes: Object.freeze([]) }],
    ["a bare domain", { domainName: "warpcareers" }],
    ["an empty title", { inboxes: Object.freeze([draft({ title: "  " })]) }],
    [
      "an empty first name",
      { inboxes: Object.freeze([draft({ firstName: "  " })]) },
    ],
    [
      "an empty last name",
      { inboxes: Object.freeze([draft({ lastName: "" })]) },
    ],
    [
      "a last name over sixty characters",
      { inboxes: Object.freeze([draft({ lastName: "C".repeat(61) })]) },
    ],
  ])("refuses a setup with %s", async (_label, overrides) => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
      ...overrides,
    });

    expect(result.ok).toBe(false);
    expect(sendingPort.setupRoleSending).not.toHaveBeenCalled();
  });

  it("surfaces a replayed confirmation as the same setup", async () => {
    const result = await setupRoleSending(
      port({
        setupRoleSending: vi.fn(
          async (): Promise<SetupRoleSendingPortResult> => ({
            campaignId: "33333333-3333-4333-8333-333333333333",
            outboxEventId: "77777777-7777-4777-8777-777777777777",
            outcome: "already_set_up",
            sendingDomainId: "55555555-5555-4555-8555-555555555555",
          }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ ok: true, outcome: "already_set_up" });
  });

  it.each([
    ["actor_forbidden", "outreach_forbidden"],
    ["role_not_found", "outreach_role_not_found"],
    ["domain_already_ordered", "domain_already_ordered"],
    // A Role owns one domain, so a Role that has one has nothing to set up.
    ["role_already_set_up", "role_already_set_up"],
    ["too_many_inboxes", "too_many_inboxes"],
  ] as const)("maps the %s outcome to %s", async (outcome, code) => {
    const result = await setupRoleSending(
      port({
        setupRoleSending: vi.fn(
          async (): Promise<SetupRoleSendingPortResult> => ({ outcome }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ error: { code }, ok: false });
  });
});

describe("adding a mailbox to an ordered domain", () => {
  const command: AddRoleSendingMailboxCommand = Object.freeze({
    ...actor,
    correlationId: "88888888-8888-4888-8888-888888888888",
    firstName: "Ana",
    idempotencyKey: "add-mailbox-1",
    lastName: "Diaz",
    localPart: "ana",
    roleId: "66666666-6666-4666-8666-666666666666",
    title: "Recruiting Lead",
  });

  function refusing(
    outcome: Exclude<
      AddRoleSendingMailboxPortResult["outcome"],
      "added" | "already_added"
    >,
  ): OutreachSendingPort {
    return port({
      addRoleSendingMailbox: vi.fn(
        async (): Promise<AddRoleSendingMailboxPortResult> => ({ outcome }),
      ),
    });
  }

  it("normalizes the address and the person before writing durable intent", async () => {
    const sendingPort = port();
    const result = await addRoleSendingMailbox(sendingPort, {
      ...command,
      firstName: "  Ana  ",
      lastName: "Diaz ",
      localPart: " Ana ",
    });

    expect(result).toMatchObject({
      ok: true,
      outcome: "added",
      sendingInboxId: "99999999-9999-4999-8999-999999999999",
    });
    expect(sendingPort.addRoleSendingMailbox).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: "Ana",
        lastName: "Diaz",
        localPart: "ana",
        title: "Recruiting Lead",
      }),
    );
  });

  // The same confirmation twice reaches the first mailbox rather than ordering
  // a second account, and the caller is told so by name.
  it("reports a replay as already added and carries the first identifiers", async () => {
    const sendingPort = port({
      addRoleSendingMailbox: vi.fn(
        async (): Promise<AddRoleSendingMailboxPortResult> => ({
          outboxEventId: "88888888-8888-4888-8888-888888888888",
          outcome: "already_added",
          sendingInboxId: "99999999-9999-4999-8999-999999999999",
        }),
      ),
    });

    await expect(
      addRoleSendingMailbox(sendingPort, command),
    ).resolves.toMatchObject({
      ok: true,
      outboxEventId: "88888888-8888-4888-8888-888888888888",
      outcome: "already_added",
    });
  });

  it("refuses a local part that is not an address without asking the database", async () => {
    const sendingPort = port();
    const result = await addRoleSendingMailbox(sendingPort, {
      ...command,
      localPart: "ana diaz",
    });

    expect(result).toMatchObject({
      error: { code: "inbox_local_part_invalid", kind: "validation" },
      ok: false,
    });
    expect(sendingPort.addRoleSendingMailbox).not.toHaveBeenCalled();
  });

  it("refuses a mailbox with no last name without asking the database", async () => {
    const sendingPort = port();
    const result = await addRoleSendingMailbox(sendingPort, {
      ...command,
      lastName: "   ",
    });

    expect(result).toMatchObject({
      error: { code: "invalid_order_request", kind: "validation" },
      ok: false,
    });
    expect(sendingPort.addRoleSendingMailbox).not.toHaveBeenCalled();
  });

  it("reports a refused actor as forbidden", async () => {
    await expect(
      addRoleSendingMailbox(refusing("actor_forbidden"), command),
    ).resolves.toMatchObject({
      error: { code: "outreach_forbidden", kind: "forbidden" },
      ok: false,
    });
  });

  it("reports an absent or archived Role as not found", async () => {
    await expect(
      addRoleSendingMailbox(refusing("role_not_found"), command),
    ).resolves.toMatchObject({
      error: { code: "outreach_role_not_found", kind: "not_found" },
      ok: false,
    });
  });

  // The last three describe the world rather than the request, so each is a
  // conflict the CPL resolves by choosing differently or by waiting.
  it("reports a domain the provider cannot add an account to as a conflict", async () => {
    await expect(
      addRoleSendingMailbox(refusing("domain_not_ready"), command),
    ).resolves.toMatchObject({
      error: { code: "domain_not_ready", kind: "conflict" },
      ok: false,
    });
  });

  it("reports a Role already at three mailboxes as a conflict", async () => {
    await expect(
      addRoleSendingMailbox(refusing("too_many_inboxes"), command),
    ).resolves.toMatchObject({
      error: { code: "too_many_inboxes", kind: "conflict" },
      ok: false,
    });
  });

  it("reports an address another mailbox holds as a conflict", async () => {
    await expect(
      addRoleSendingMailbox(refusing("local_part_taken"), command),
    ).resolves.toMatchObject({
      error: { code: "local_part_taken", kind: "conflict" },
      ok: false,
    });
  });

  it("reports a request the database refused as invalid", async () => {
    await expect(
      addRoleSendingMailbox(refusing("invalid_request"), command),
    ).resolves.toMatchObject({
      error: { code: "invalid_order_request", kind: "validation" },
      ok: false,
    });
  });
});

describe("launching a campaign", () => {
  const command = Object.freeze({
    ...actor,
    campaignId: "33333333-3333-4333-8333-333333333333",
    correlationId: "88888888-8888-4888-8888-888888888888",
    expectedLockVersion: BigInt(0),
  });

  it("launches when the database reports every gate met", async () => {
    const result = await launchCampaign(port(), command);

    expect(result).toEqual({
      lockVersion: BigInt(1),
      ok: true,
      outcome: "launched",
    });
  });

  // PRD V1-OUT-4: the refusal is the database's, and it carries the reason.
  it("refuses a warming inbox and reports the unmet operand", async () => {
    const result = await launchCampaign(
      port({
        launchCampaign: vi.fn(async (): Promise<LaunchCampaignPortResult> => ({
          effectiveDailyCap: 15,
          healthScore: 72,
          lockVersion: BigInt(0),
          minimumHealthScore: 90,
          minimumWarmupHours: 96,
          outcome: "blocked",
          safeToSendAt: hoursBefore(24),
          unmetGates: ["warmup_health", "client_review", "published_members"],
          warmupStartedAt: hoursBefore(120),
        })),
      }),
      command,
    );

    expect(result).toMatchObject({
      error: {
        code: "campaign_launch_blocked",
        healthScore: 72,
        minimumHealthScore: 90,
        unmet: ["warmup_health", "client_review", "published_members"],
      },
      ok: false,
    });
  });

  it.each([
    ["actor_forbidden", "outreach_forbidden"],
    ["campaign_not_found", "campaign_not_found"],
    ["campaign_archived", "campaign_archived"],
    ["conflict", "campaign_version_conflict"],
  ] as const)("maps the %s outcome to %s", async (outcome, code) => {
    const result = await launchCampaign(
      port({
        launchCampaign: vi.fn(async (): Promise<LaunchCampaignPortResult> => ({
          effectiveDailyCap: null,
          healthScore: null,
          lockVersion: null,
          minimumHealthScore: 90,
          minimumWarmupHours: 96,
          outcome,
          safeToSendAt: null,
          unmetGates: [],
          warmupStartedAt: null,
        })),
      }),
      command,
    );

    expect(result).toMatchObject({ error: { code }, ok: false });
  });

  it("has no argument that can skip a gate", () => {
    expect(Object.keys(command).sort()).toEqual([
      "actorAuthUserId",
      "actorMemberId",
      "campaignId",
      "correlationId",
      "expectedLockVersion",
    ]);
  });
});

describe("correcting the person a mailbox sends as", () => {
  const command = Object.freeze({
    ...actor,
    correlationId: "44444444-4444-4444-8444-444444444444",
    expectedFirstName: "Sarah",
    expectedLastName: "Chen",
    expectedTitle: "Head of Talent",
    firstName: "Sarah",
    lastName: "Chen",
    sendingInboxId: "11111111-1111-4111-8111-111111111111",
    title: "Head of Talent",
  });

  it("normalizes the person before the write and never sends the address", async () => {
    const sendingPort = port();
    const result = await updateSendingInboxIdentity(sendingPort, {
      ...command,
      firstName: "  Sarah  ",
      lastName: "Chen-Okafor ",
      title: "  Head  of Recruiting  ",
    });

    expect(result).toEqual({ ok: true });
    expect(sendingPort.updateSendingInboxIdentity).toHaveBeenCalledWith({
      ...command,
      firstName: "Sarah",
      lastName: "Chen-Okafor",
      title: "Head of Recruiting",
    });
  });

  it("refuses a blank name without reaching the database", async () => {
    const sendingPort = port();
    const result = await updateSendingInboxIdentity(sendingPort, {
      ...command,
      lastName: "   ",
    });

    expect(result).toMatchObject({
      error: { code: "invalid_order_request", kind: "validation" },
      ok: false,
    });
    expect(sendingPort.updateSendingInboxIdentity).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "outreach_forbidden", "forbidden"],
    ["inbox_not_found", "sending_inbox_not_found", "not_found"],
    ["already_sent", "sending_inbox_has_sent", "conflict"],
    ["identity_conflict", "sending_inbox_identity_conflict", "conflict"],
    ["invalid_request", "invalid_order_request", "validation"],
  ] as const)("maps %s to %s", async (outcome, code, kind) => {
    const result = await updateSendingInboxIdentity(
      port({
        updateSendingInboxIdentity: vi.fn(
          async (): Promise<UpdateSendingInboxIdentityPortResult> => ({
            outcome,
          }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ error: { code, kind }, ok: false });
  });
});

describe("retiring a Role's sending", () => {
  const command = Object.freeze({
    ...actor,
    correlationId: "44444444-4444-4444-8444-444444444444",
    roleId: "66666666-6666-4666-8666-666666666666",
  });

  it("returns the retired mailboxes so the dialog can reopen with them", async () => {
    const sendingPort = port();
    const result = await retireRoleSending(sendingPort, command);

    expect(result).toEqual({
      mailboxes: [
        {
          firstName: "Sarah",
          lastName: "Chen",
          localPart: "sarah",
          title: "Head of Talent",
        },
      ],
      ok: true,
    });
    expect(sendingPort.retireRoleSending).toHaveBeenCalledWith(command);
  });

  it.each([
    ["actor_forbidden", "outreach_forbidden", "forbidden"],
    ["role_not_found", "outreach_role_not_found", "not_found"],
    ["nothing_to_retire", "nothing_to_retire", "conflict"],
    ["has_sent", "role_sending_has_sent", "conflict"],
    // Unreachable through the card, which offers retiring only on a refused
    // order; the database refuses it for anyone who reaches the action another
    // way, and the two facts read differently because their fixes differ.
    ["campaign_live", "role_campaign_live", "conflict"],
  ] as const)("maps %s to %s", async (outcome, code, kind) => {
    const result = await retireRoleSending(
      port({
        retireRoleSending: vi.fn(
          async (): Promise<RetireRoleSendingPortResult> => ({ outcome }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ error: { code, kind }, ok: false });
  });

  // Retiring is a database write and nothing else: the refused order was never
  // placed, so there is nothing at the provider to cancel and no second intent
  // to append.
  it("takes no idempotency key, because it appends no outbox row", () => {
    expect(Object.keys(command).sort()).toEqual([
      "actorAuthUserId",
      "actorMemberId",
      "correlationId",
      "roleId",
    ]);
  });
});
