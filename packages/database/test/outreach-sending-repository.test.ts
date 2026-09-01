import { describe, expect, it, vi } from "vitest";

import type {
  LaunchCampaignCommand,
  OrderSendingDomainCommand,
  OutreachActor,
} from "@provena/application";

import {
  createOutreachSendingRepository,
  type OutreachSendingQueryExecutor,
} from "../src/outreach-sending-repository.js";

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
const warmupStartedAt = new Date("2026-08-10T09:00:00.000Z");

const actor: OutreachActor = Object.freeze({
  actorAuthUserId: authUserId,
  actorMemberId: memberId,
});

const summaryRow = Object.freeze({
  campaignDailyCapOverride: null,
  campaignId,
  campaignLockVersion: 0n,
  campaignSendingInboxId: inboxId,
  campaignStatus: "draft",
  clientReviewedVersionId: null,
  companyId,
  companyName: "Warp",
  companySlug: "warp",
  currentVersionId: versionId,
  domainName: "warpcareers.com",
  domainOrderedAt: orderedAt,
  domainStatus: "ready",
  hiringManagerEmail: "sarah@warp.example",
  hiringManagerName: "Sarah Chen",
  launchedVersionId: null,
  policyMinimumHealthScore: 90,
  policyMinimumWarmupHours: 96,
  publishedMemberCount: 0n,
  roleId,
  roleTitle: "Senior SDR",
  senderDisplayName: "Sarah Chen at Warp",
  sendingDomainId: domainId,
  signatureText: "Sarah Chen",
});

const inboxRow = Object.freeze({
  inboxAssignedRoleId: roleId,
  inboxDailyCap: null,
  inboxDailyCapCeiling: 30,
  inboxEmail: "recruiting@warpcareers.com",
  inboxHealthStatus: "healthy",
  inboxId,
  inboxLastHealthSyncAt: orderedAt,
  inboxLocalPart: "recruiting",
  inboxProviderAccountType: "dfy_mailbox",
  inboxRetiredAt: null,
  inboxSafeToSendAt: orderedAt,
  inboxSlowRampEnabled: true,
  inboxWarmupEnabled: true,
  inboxWarmupHealthScore: 96,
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

function orderCommand(
  overrides: Partial<OrderSendingDomainCommand> = {},
): OrderSendingDomainCommand {
  return Object.freeze({
    ...actor,
    correlationId,
    domainName: "warpcareers.com",
    idempotencyKey: "order-1",
    localParts: Object.freeze(["recruiting"]),
    roleId,
    senderDisplayName: "Sarah Chen at Warp",
    signatureText: "Sarah Chen",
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
  it("maps the summary and its inboxes", async () => {
    const setup = await repository(
      executorReturning([summaryRow], [inboxRow]),
    ).loadRoleOutreachSetup(actor, roleId);

    expect(setup).toMatchObject({
      companyName: "Warp",
      domain: { domainName: "warpcareers.com", id: domainId, status: "ready" },
      policy: { minimumHealthScore: 90, minimumWarmupHours: 96 },
      publishedMemberCount: 0,
      roleTitle: "Senior SDR",
    });
    expect(setup?.inboxes).toEqual([
      {
        assignedRoleId: roleId,
        dailyCap: null,
        dailyCapCeiling: 30,
        email: "recruiting@warpcareers.com",
        healthScore: 96,
        id: inboxId,
        localPart: "recruiting",
        providerAccountType: "dfy_mailbox",
        retiredAt: null,
        slowRampEnabled: true,
        warmupEnabled: true,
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

  it("skips the inbox query when no domain has been ordered", async () => {
    const execute = executorReturning([
      {
        ...summaryRow,
        domainName: null,
        domainOrderedAt: null,
        domainStatus: null,
        sendingDomainId: null,
      },
    ]);
    const setup = await repository(execute).loadRoleOutreachSetup(
      actor,
      roleId,
    );

    expect(setup?.domain).toBeNull();
    expect(setup?.inboxes).toEqual([]);
    expect(execute).toHaveBeenCalledTimes(1);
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

describe("ordering a sending domain", () => {
  const orderedRow = Object.freeze({
    orderedCampaignId: campaignId,
    orderedOutboxEventId: outboxEventId,
    orderedSendingDomainId: domainId,
    outcome: "ordered",
  });

  it("maps a completed order", async () => {
    const result = await repository(
      executorReturning([orderedRow]),
    ).orderSendingDomain(orderCommand());

    expect(result).toEqual({
      campaignId,
      outboxEventId,
      outcome: "ordered",
      sendingDomainId: domainId,
    });
  });

  it("maps a refusal without demanding identifiers", async () => {
    const result = await repository(
      executorReturning([
        {
          orderedCampaignId: null,
          orderedOutboxEventId: null,
          orderedSendingDomainId: null,
          outcome: "inbox_not_function_named",
        },
      ]),
    ).orderSendingDomain(orderCommand());

    expect(result).toEqual({ outcome: "inbox_not_function_named" });
  });

  it.each([
    ["no inbox", { localParts: Object.freeze([]) }],
    ["a blank idempotency key", { idempotencyKey: "   " }],
    ["an unusable correlation identifier", { correlationId: "not-a-uuid" }],
    ["a blank signature", { signatureText: "" }],
  ])("refuses to send a command with %s", async (_label, overrides) => {
    const execute = executorReturning([orderedRow]);

    await expect(
      repository(execute).orderSendingDomain(orderCommand(overrides)),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an outcome it does not recognize", async () => {
    await expect(
      repository(
        executorReturning([{ ...orderedRow, outcome: "shipped" }]),
      ).orderSendingDomain(orderCommand()),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("configuring the daily cap", () => {
  it("maps a configured cap and its ceiling", async () => {
    const result = await repository(
      executorReturning([
        {
          configuredDailyCap: 12,
          configuredDailyCapCeiling: 30,
          outcome: "configured",
        },
      ]),
    ).configureInboxDailyCap({
      ...actor,
      dailyCap: 12,
      sendingInboxId: inboxId,
    });

    expect(result).toEqual({
      dailyCap: 12,
      dailyCapCeiling: 30,
      outcome: "configured",
    });
  });

  it("refuses to send a cap outside the storable range", async () => {
    const execute = executorReturning([]);

    await expect(
      repository(execute).configureInboxDailyCap({
        ...actor,
        dailyCap: 0,
        sendingInboxId: inboxId,
      }),
    ).rejects.toThrow(safeDatabaseError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("launching a campaign", () => {
  const blockedRow = Object.freeze({
    effectiveDailyCap: 20,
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
