import { describe, expect, it, vi } from "vitest";

import {
  launchCampaign,
  loadRoleOutreachSetup,
  maximumRoleInboxes,
  setupRoleSending,
  type LaunchCampaignPortResult,
  type OutreachActor,
  type OutreachSendingPort,
  type RoleOutreachSetupSnapshot,
  type SetupRoleSendingCommand,
  type SetupRoleSendingPortResult,
} from "../src/index.js";
import {
  defaultSendingIdentity,
  type SendingInboxSnapshot,
} from "@provena/domain";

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
    email: "sarah@warpcareers.com",
    healthScore: 96,
    healthStatus: "healthy",
    id: "11111111-1111-4111-8111-111111111111",
    lastHealthSyncAt: hoursBefore(1),
    localPart: "sarah",
    providerReportedDailyCap: null,
    retiredAt: null,
    firstName: "Sarah",
    lastName: "Chen",
    signatureText: "Sarah Chen\nWarp",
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
      status: "draft",
    }),
    companyId: "44444444-4444-4444-8444-444444444444",
    companyName: "Warp",
    companySlug: "warp",
    domain: Object.freeze({
      domainName: "warpcareers.com",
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
    publishedMemberCount: 0,
    roleId: "66666666-6666-4666-8666-666666666666",
    roleTitle: "Senior SDR",
    ...overrides,
  });
}

function port(
  overrides: Partial<OutreachSendingPort> = {},
): OutreachSendingPort {
  return Object.freeze({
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
    setupRoleSending: vi.fn(async (): Promise<SetupRoleSendingPortResult> => ({
      campaignId: "33333333-3333-4333-8333-333333333333",
      outboxEventId: "77777777-7777-4777-8777-777777777777",
      outcome: "set_up",
      sendingDomainId: "55555555-5555-4555-8555-555555555555",
    })),
    ...overrides,
  });
}

function identityFor(
  input: RoleOutreachSetupSnapshot,
): { firstName: string; lastName: string; signatureText: string } | null {
  const identity = defaultSendingIdentity({
    companyName: input.companyName,
    hiringManagerName: input.hiringManagerName,
  });
  return identity.ok ? identity.value : null;
}

describe("loading the Role outreach setup", () => {
  it("projects the state, the readiness of each inbox, and the launch gates", async () => {
    const result = await loadRoleOutreachSetup(
      port(),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      identityFor,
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
    expect(result.setup.proposedIdentity).toEqual({
      firstName: "Sarah",
      lastName: "Chen",
      signatureText: "Sarah Chen\nWarp",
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
                signatureText: "Priya",
              }),
              inbox({
                email: "tom@warpcareers.com",
                id: "88888888-8888-4888-8888-888888888888",
                localPart: "tom",
                firstName: "Tom",
                lastName: "Alvarez",
                signatureText: "Tom",
              }),
            ],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      identityFor,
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
                signatureText: "Priya",
                warmupStatus: "warming",
              }),
            ],
          }),
        ),
      }),
      actor,
      "66666666-6666-4666-8666-666666666666",
      now,
      identityFor,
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
      identityFor,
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
      identityFor,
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
      identityFor,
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
      signatureText: "Sarah Chen",
      ...overrides,
    });
  }

  const command = Object.freeze({
    ...actor,
    correlationId: "88888888-8888-4888-8888-888888888888",
    domainName: "WarpCareers.com",
    idempotencyKey: "setup-1",
    inboxes: Object.freeze([draft()]),
    roleId: "66666666-6666-4666-8666-666666666666",
  });

  it("normalizes each mailbox before writing durable intent", async () => {
    const sendingPort = port();
    const result = await setupRoleSending(sendingPort, {
      ...command,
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
        inboxes: [
          {
            firstName: "Sarah",
            lastName: "Chen",
            localPart: "sarah",
            signatureText: "Sarah Chen",
          },
        ],
      }),
    );
  });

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
          signatureText: "Someone",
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
            signatureText: "Sarah Chen",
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
    [
      "an empty signature",
      { inboxes: Object.freeze([draft({ signatureText: "  " })]) },
    ],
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
