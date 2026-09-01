// @vitest-environment node

import { projectRoleOutreachSetup } from "@provena/application";
import type { RoleOutreachSetupSnapshot } from "@provena/application";
import {
  defaultSendingIdentity,
  type SendingInboxSnapshot,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import { toOutreachSendingView } from "@/features/outreach/sending-view-model";

const now = new Date("2026-09-04T12:00:00.000Z");
const versionId = "22222222-2222-4222-8222-222222222222";

function hoursBefore(hours: number): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

const roleId = "66666666-6666-4666-8666-666666666666";

function inbox(
  overrides: Partial<SendingInboxSnapshot> = {},
): SendingInboxSnapshot {
  return Object.freeze({
    assignedRoleId: roleId,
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
      lockVersion: BigInt(7),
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

function viewFor(input: RoleOutreachSetupSnapshot) {
  const identity = defaultSendingIdentity(
    input.hiringManagerName,
    input.companyName,
  );
  return toOutreachSendingView(
    projectRoleOutreachSetup(input, now, identity.ok ? identity.value : null),
    "warpcareers.com",
    now,
  );
}

describe("the Outreach sending view model", () => {
  it("crosses the server boundary with no bigint and no Date", () => {
    const view = viewFor(snapshot());

    expect(view.campaignLockVersion).toBe("7");
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
    expect(view.inboxes[0]?.safeToSendAt).toBe(hoursBefore(404).toISOString());
  });

  it("carries both readiness operands and the derived cap for each inbox", () => {
    const view = viewFor(snapshot());
    const [only] = view.inboxes;

    expect(only).toMatchObject({
      effectiveDailyCap: 30,
      healthScore: 96,
      isCampaignInbox: true,
      sendable: true,
      slowRampEnabled: true,
      unmet: [],
    });
    expect(view.minimumHealthScore).toBe(90);
    expect(view.minimumWarmupHours).toBe(96);
  });

  // PRD V1-OUT-27: the elapsed-but-unhealthy case is the one the screen most
  // needs to describe honestly.
  it("keeps a time-satisfied but unhealthy inbox unsendable and says why", () => {
    const view = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox({
            healthScore: 72,
            warmupStartedAt: hoursBefore(120),
            warmupStatus: "warming",
          }),
        ]),
      }),
    );

    expect(view.state).toBe("warming");
    expect(view.inboxes[0]).toMatchObject({
      healthScore: 72,
      sendable: false,
      timeProgress: 1,
      unmet: ["health_below_threshold"],
    });
    // The projected date is in the past and is still shown, because it is the
    // gate's output rather than its input.
    expect(view.inboxes[0]?.safeToSendAt).toBe(hoursBefore(24).toISOString());
    expect(view.launchGates).toContain("warmup_health");
  });

  it("reports no cap and no domain when nothing has been ordered", () => {
    const view = viewFor(
      snapshot({ campaign: null, domain: null, inboxes: Object.freeze([]) }),
    );

    expect(view.state).toBe("no_domain");
    expect(view.campaignId).toBeNull();
    expect(view.campaignLockVersion).toBeNull();
    expect(view.proposedDomainName).toBe("warpcareers.com");
    expect(view.proposedSenderDisplayName).toBe("Sarah Chen at Warp");
    expect(view.proposedInboxLocalParts).toEqual(["recruiting"]);
    expect(view.launchGates).toEqual([
      "sequence_version",
      "sending_inbox",
      "client_review",
      "published_members",
    ]);
  });

  it("reports the missing cap when no provider account type is recorded", () => {
    const view = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox({ dailyCapCeiling: null, providerAccountType: null }),
        ]),
      }),
    );

    expect(view.inboxes[0]).toMatchObject({
      dailyCapCeiling: null,
      effectiveDailyCap: null,
      sendable: false,
      unusableReason: "account_type_unknown",
    });
    expect(view.launchGates).toContain("inbox_account_type");
  });

  it("reports the live state from the campaign, not from the inbox", () => {
    const view = viewFor(
      snapshot({
        campaign: Object.freeze({
          clientReviewedVersionId: versionId,
          currentVersionId: versionId,
          dailyCapOverride: null,
          id: "33333333-3333-4333-8333-333333333333",
          launchedVersionId: versionId,
          lockVersion: BigInt(9),
          sendingInboxId: "11111111-1111-4111-8111-111111111111",
          senderDisplayName: "Sarah Chen at Warp",
          signatureText: "Sarah Chen",
          status: "launched",
        }),
        inboxes: Object.freeze([inbox({ warmupStatus: "paused" })]),
        publishedMemberCount: 22,
      }),
    );

    expect(view.state).toBe("live");
    expect(view.publishedMemberCount).toBe(22);
  });
});
