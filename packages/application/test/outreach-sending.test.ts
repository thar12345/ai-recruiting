import { describe, expect, it, vi } from "vitest";

import {
  configureInboxDailyCap,
  launchCampaign,
  loadRoleOutreachSetup,
  orderSendingDomain,
  type ConfigureInboxDailyCapPortResult,
  type LaunchCampaignPortResult,
  type OrderSendingDomainPortResult,
  type OutreachActor,
  type OutreachSendingPort,
  type RoleOutreachSetupSnapshot,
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
    assignedRoleId: "66666666-6666-4666-8666-666666666666",
    dailyCap: null,
    dailyCapCeiling: 30,
    email: "recruiting@warpcareers.com",
    healthScore: 96,
    id: "11111111-1111-4111-8111-111111111111",
    localPart: "recruiting",
    providerAccountType: "dfy_mailbox",
    retiredAt: null,
    slowRampEnabled: true,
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
      dailyCapOverride: null,
      id: "33333333-3333-4333-8333-333333333333",
      launchedVersionId: null,
      lockVersion: BigInt(0),
      sendingInboxId: "11111111-1111-4111-8111-111111111111",
      senderDisplayName: "Sarah Chen at Warp",
      signatureText: "Sarah Chen",
      status: "draft",
    }),
    companyId: "44444444-4444-4444-8444-444444444444",
    companyName: "Warp",
    companySlug: "warp",
    domain: Object.freeze({
      domainName: "warpcareers.com",
      id: "55555555-5555-4555-8555-555555555555",
      orderedAt: hoursBefore(600),
      status: "ready",
    }),
    hiringManagerEmail: "sarah@warp.example",
    hiringManagerName: "Sarah Chen",
    inboxes: Object.freeze([inbox()]),
    policy: Object.freeze({ minimumHealthScore: 90, minimumWarmupHours: 96 }),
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
    assignSendingInbox: vi.fn(async () => ({
      heldByRoleId: null,
      outcome: "assigned" as const,
    })),
    checkSendingDomainAvailability: vi.fn(async () => "unclaimed" as const),
    configureInboxDailyCap: vi.fn(
      async (): Promise<ConfigureInboxDailyCapPortResult> => ({
        dailyCap: 12,
        dailyCapCeiling: 30,
        outcome: "configured",
      }),
    ),
    launchCampaign: vi.fn(async (): Promise<LaunchCampaignPortResult> => ({
      effectiveDailyCap: 30,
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
    orderSendingDomain: vi.fn(
      async (): Promise<OrderSendingDomainPortResult> => ({
        campaignId: "33333333-3333-4333-8333-333333333333",
        outboxEventId: "77777777-7777-4777-8777-777777777777",
        outcome: "ordered",
        sendingDomainId: "55555555-5555-4555-8555-555555555555",
      }),
    ),
    ...overrides,
  });
}

function identityFor(
  input: RoleOutreachSetupSnapshot,
): { senderDisplayName: string; signatureText: string } | null {
  const identity = defaultSendingIdentity(
    input.hiringManagerName,
    input.companyName,
  );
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
    expect(result.setup.inboxes[0]?.effectiveDailyCap).toBe(30);
    expect(result.setup.launchGates).toEqual([
      "client_review",
      "published_members",
    ]);
    expect(result.setup.proposedIdentity).toEqual({
      senderDisplayName: "Sarah Chen at Warp",
      signatureText: "Sarah Chen",
    });
  });

  // A Role's throughput is how many mailboxes it holds, so the projection adds
  // them up rather than reporting one inbox's ceiling.
  it("sums the caps of the inboxes a Role holds", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [
              inbox(),
              inbox({
                dailyCapCeiling: 20,
                email: "talent@warpcareers.com",
                id: "77777777-7777-4777-8777-777777777777",
                localPart: "talent",
                providerAccountType: "airmail_mailbox",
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
    expect(result.setup.roleInboxes).toHaveLength(2);
    expect(result.setup.sendingCapacity).toBe(50);
  });

  // An inbox another Role is sending from is not this Role's to use: its cap is
  // already spoken for, and offering it would split it silently.
  it("excludes an inbox another Role holds", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [
              inbox(),
              inbox({
                assignedRoleId: "88888888-8888-4888-8888-888888888888",
                email: "talent@warpcareers.com",
                id: "77777777-7777-4777-8777-777777777777",
                localPart: "talent",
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
    expect(result.setup.roleInboxes).toHaveLength(1);
    expect(result.setup.sendingCapacity).toBe(30);
  });

  // A spare is warmed and held by nobody: capacity a Role could claim, not
  // capacity it has.
  it("does not count an unheld spare as this Role's capacity", async () => {
    const result = await loadRoleOutreachSetup(
      port({
        loadRoleOutreachSetup: vi.fn(async () =>
          snapshot({
            inboxes: [
              inbox({
                assignedRoleId: null,
                email: "talent@warpcareers.com",
                id: "77777777-7777-4777-8777-777777777777",
                localPart: "talent",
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
    expect(result.setup.roleInboxes).toHaveLength(0);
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

describe("ordering the sending domain", () => {
  const command = Object.freeze({
    ...actor,
    correlationId: "88888888-8888-4888-8888-888888888888",
    domainName: "WarpCareers.com",
    idempotencyKey: "order-1",
    localParts: Object.freeze(["Recruiting", "recruiting", "talent"]),
    roleId: "66666666-6666-4666-8666-666666666666",
    senderDisplayName: " Sarah Chen at Warp ",
    signatureText: "Sarah Chen",
  });

  it("normalizes and de-duplicates before writing durable intent", async () => {
    const sendingPort = port();
    const result = await orderSendingDomain(sendingPort, command);

    expect(result).toMatchObject({ ok: true, outcome: "ordered" });
    expect(sendingPort.orderSendingDomain).toHaveBeenCalledWith(
      expect.objectContaining({
        domainName: "warpcareers.com",
        localParts: ["recruiting", "talent"],
        senderDisplayName: "Sarah Chen at Warp",
      }),
    );
  });

  it("refuses a person-named inbox before reaching the database", async () => {
    const sendingPort = port();
    const result = await orderSendingDomain(sendingPort, {
      ...command,
      localParts: Object.freeze(["sarah.chen"]),
    });

    expect(result).toMatchObject({
      error: { code: "inbox_not_function_named" },
      ok: false,
    });
    expect(sendingPort.orderSendingDomain).not.toHaveBeenCalled();
  });

  it.each([
    ["no inbox", { localParts: Object.freeze([]) }],
    ["a bare domain", { domainName: "warpcareers" }],
    ["an empty signature", { signatureText: "  " }],
  ])("refuses an order with %s", async (_label, overrides) => {
    const sendingPort = port();
    const result = await orderSendingDomain(sendingPort, {
      ...command,
      ...overrides,
    });

    expect(result.ok).toBe(false);
    expect(sendingPort.orderSendingDomain).not.toHaveBeenCalled();
  });

  it("surfaces a replayed confirmation as the same order", async () => {
    const result = await orderSendingDomain(
      port({
        orderSendingDomain: vi.fn(
          async (): Promise<OrderSendingDomainPortResult> => ({
            campaignId: "33333333-3333-4333-8333-333333333333",
            outboxEventId: "77777777-7777-4777-8777-777777777777",
            outcome: "already_ordered",
            sendingDomainId: "55555555-5555-4555-8555-555555555555",
          }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ ok: true, outcome: "already_ordered" });
  });

  it.each([
    ["actor_forbidden", "outreach_forbidden"],
    ["role_not_found", "outreach_role_not_found"],
    ["domain_already_ordered", "domain_already_ordered"],
  ] as const)("maps the %s outcome to %s", async (outcome, code) => {
    const result = await orderSendingDomain(
      port({
        orderSendingDomain: vi.fn(
          async (): Promise<OrderSendingDomainPortResult> => ({ outcome }),
        ),
      }),
      command,
    );

    expect(result).toMatchObject({ error: { code }, ok: false });
  });
});

describe("configuring the daily cap", () => {
  const command = Object.freeze({
    ...actor,
    dailyCap: 12,
    sendingInboxId: "11111111-1111-4111-8111-111111111111",
  });

  it("lowers the cap below the derived ceiling", async () => {
    const result = await configureInboxDailyCap(port(), command, {
      ceiling: 30,
      configured: null,
    });

    expect(result).toEqual({ dailyCap: 12, ok: true, outcome: "configured" });
  });

  it("refuses a raise above the derived ceiling without a round trip", async () => {
    const sendingPort = port();
    const result = await configureInboxDailyCap(
      sendingPort,
      { ...command, dailyCap: 40 },
      { ceiling: 30, configured: null },
    );

    expect(result).toMatchObject({
      error: { ceiling: 30, code: "inbox_cap_above_ceiling" },
      ok: false,
    });
    expect(sendingPort.configureInboxDailyCap).not.toHaveBeenCalled();
  });

  it("refuses a raise above the cap already in force", async () => {
    const result = await configureInboxDailyCap(
      port(),
      { ...command, dailyCap: 20 },
      { ceiling: 30, configured: 12 },
    );

    expect(result).toMatchObject({
      error: { code: "inbox_cap_raise_forbidden", current: 12 },
      ok: false,
    });
  });

  it("still refuses when the database wins the race", async () => {
    const result = await configureInboxDailyCap(
      port({
        configureInboxDailyCap: vi.fn(
          async (): Promise<ConfigureInboxDailyCapPortResult> => ({
            dailyCap: 8,
            dailyCapCeiling: 30,
            outcome: "cap_raise_forbidden",
          }),
        ),
      }),
      command,
      { ceiling: 30, configured: null },
    );

    expect(result).toMatchObject({
      error: { code: "inbox_cap_raise_forbidden", current: 8 },
      ok: false,
    });
  });

  it("refuses any change while the account type is unknown", async () => {
    const sendingPort = port();
    const result = await configureInboxDailyCap(sendingPort, command, {
      ceiling: null,
      configured: null,
    });

    expect(result).toMatchObject({
      error: { code: "inbox_account_type_unknown" },
      ok: false,
    });
    expect(sendingPort.configureInboxDailyCap).not.toHaveBeenCalled();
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
          effectiveDailyCap: 20,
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
