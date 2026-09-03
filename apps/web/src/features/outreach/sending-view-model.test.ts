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

function inbox(
  overrides: Partial<SendingInboxSnapshot> = {},
): SendingInboxSnapshot {
  return Object.freeze({
    email: "sarah@warpcareers.com",
    healthScore: 96,
    id: "11111111-1111-4111-8111-111111111111",
    localPart: "sarah",
    retiredAt: null,
    firstName: "Sarah",
    lastName: "Chen",
    signatureText: "Sarah Chen\nWarp",
    slowRampEnabled: true,
    warmupEnabled: true,
    warmupInboxCount: 118,
    warmupSentCount: 123,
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
      lockVersion: BigInt(7),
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

function viewFor(input: RoleOutreachSetupSnapshot) {
  const identity = defaultSendingIdentity({
    companyName: input.companyName,
    hiringManagerName: input.hiringManagerName,
  });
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
      effectiveDailyCap: 15,
      healthScore: 96,
      isCampaignInbox: true,
      sendable: true,
      slowRampEnabled: true,
      unmet: [],
    });
    expect(view.minimumHealthScore).toBe(90);
    expect(view.minimumWarmupHours).toBe(96);
  });

  // Every mailbox is a person, and the identity lives on the mailbox rather
  // than on the campaign. Carrying one identity for the whole Role would put
  // one person's name on another's address.
  it("gives every inbox its own person", () => {
    const view = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox(),
          inbox({
            email: "priya@warpcareers.com",
            id: "77777777-7777-4777-8777-777777777777",
            localPart: "priya",
            firstName: "Priya",
            lastName: "Raman",
            signatureText: "Priya Raman\nWarp",
          }),
        ]),
      }),
    );

    expect(
      view.inboxes.map((entry) => [entry.sendsAs, entry.signatureText]),
    ).toEqual([
      ["Sarah Chen", "Sarah Chen\nWarp"],
      ["Priya Raman", "Priya Raman\nWarp"],
    ]);
  });

  // PRD V1-OUT-5: Provena owns the per-mailbox figure, so throughput is that
  // figure times the mailboxes that can send today. Three warm mailboxes at
  // fifteen a day is forty-five.
  it("reports capacity as the policy cap times the sendable inboxes", () => {
    const view = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox(),
          inbox({
            email: "priya@warpcareers.com",
            id: "77777777-7777-4777-8777-777777777777",
            localPart: "priya",
            firstName: "Priya",
            lastName: "Raman",
            signatureText: "Priya Raman\nWarp",
          }),
          inbox({
            email: "tom@warpcareers.com",
            id: "88888888-8888-4888-8888-888888888888",
            localPart: "tom",
            firstName: "Tom",
            lastName: "Alvarez",
            signatureText: "Tom Alvarez\nWarp",
          }),
        ]),
      }),
    );

    expect(view.sendingCapacity).toBe(45);
  });

  // A mailbox still warming cannot send today, so counting its cap would
  // promise throughput the launch gate refuses to deliver.
  it("counts only the inboxes that can send, and reports none as no capacity", () => {
    const partial = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox(),
          inbox({
            email: "priya@warpcareers.com",
            healthScore: 61,
            id: "77777777-7777-4777-8777-777777777777",
            localPart: "priya",
            firstName: "Priya",
            lastName: "Raman",
            signatureText: "Priya Raman\nWarp",
            warmupStatus: "warming",
          }),
        ]),
      }),
    );
    const none = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox({ healthScore: 61, warmupStatus: "warming" }),
        ]),
      }),
    );

    expect(partial.sendingCapacity).toBe(15);
    expect(none.sendingCapacity).toBeNull();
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
    expect(view.proposedFirstName).toBe("Sarah");
    expect(view.proposedLastName).toBe("Chen");
    expect(view.sendingCapacity).toBeNull();
    expect(view.launchGates).toEqual([
      "sequence_version",
      "sending_inbox",
      "client_review",
      "published_members",
    ]);
  });

  // PRD V1-OUT-5, amended: the cap shown is Provena's policy figure, and it
  // stands whether or not the provider has reported the sample behind the
  // health score.
  it("shows Provena's cap when the provider has reported no sample", () => {
    const view = viewFor(
      snapshot({
        inboxes: Object.freeze([
          inbox({ warmupInboxCount: null, warmupSentCount: null }),
        ]),
      }),
    );

    expect(view.inboxes[0]).toMatchObject({
      effectiveDailyCap: 15,
      sendable: true,
      unusableReason: null,
    });
    expect(view.sendingCapacity).toBe(15);
    expect(view.launchGates).not.toContain("inbox_account_type");
    expect(view.launchGates).not.toContain("campaign_cap_override");
  });

  it("reports the live state from the campaign, not from the inbox", () => {
    const view = viewFor(
      snapshot({
        campaign: Object.freeze({
          clientReviewedVersionId: versionId,
          currentVersionId: versionId,
          id: "33333333-3333-4333-8333-333333333333",
          launchedVersionId: versionId,
          lockVersion: BigInt(9),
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
