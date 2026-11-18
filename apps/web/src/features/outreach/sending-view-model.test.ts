// @vitest-environment node

import { projectRoleOutreachSetup } from "@provena/application";
import type { RoleOutreachSetupSnapshot } from "@provena/application";
import { proposeSenderName, type SendingInboxSnapshot } from "@provena/domain";
import { describe, expect, it } from "vitest";

import { toOutreachSendingView } from "@/features/outreach/sending-view-model";

const emptyMemberCounts = Object.freeze({
  pending: 0,
  eligible: 0,
  linkedinOnly: 0,
  blocked: 0,
  enrolled: 0,
  completed: 0,
});

const now = new Date("2026-09-04T12:00:00.000Z");
const versionId = "22222222-2222-4222-8222-222222222222";

function hoursBefore(hours: number): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

function minutesBefore(minutes: number): Date {
  return new Date(now.getTime() - minutes * 60_000);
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
    lastHealthSyncAt: minutesBefore(5),
    localPart: "sarah",
    providerReportedDailyCap: null,
    retiredAt: null,
    firstName: "Sarah",
    lastName: "Chen",
    title: "Head of Talent",
    slowRampEnabled: true,
    warmupEnabled: true,
    warmupInboxCount: 118,
    warmupSentCount: 123,
    warmupStartedAt: hoursBefore(500),
    warmupStatus: "ready",
    ...overrides,
  });
}

function warmingInbox(
  overrides: Partial<SendingInboxSnapshot> = {},
): SendingInboxSnapshot {
  return inbox({
    email: "priya@warpcareers.com",
    healthScore: 61,
    id: "77777777-7777-4777-8777-777777777777",
    localPart: "priya",
    firstName: "Priya",
    lastName: "Raman",
    title: "Recruiting Lead",
    warmupStartedAt: hoursBefore(36),
    warmupStatus: "warming",
    ...overrides,
  });
}

function domain(
  overrides: Partial<NonNullable<RoleOutreachSetupSnapshot["domain"]>> = {},
): NonNullable<RoleOutreachSetupSnapshot["domain"]> {
  return Object.freeze({
    domainName: "warpcareers.com",
    failureCode: null,
    forwardingDomain: "warp.example.test",
    id: "55555555-5555-4555-8555-555555555555",
    orderedAt: hoursBefore(600),
    provisioningStartedAt: hoursBefore(590),
    status: "ready",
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
      sequenceIsSendable: true,
      status: "draft",
    }),
    companyId: "44444444-4444-4444-8444-444444444444",
    companyName: "Warp",
    companyPrimaryDomain: "warp.example.test",
    companySlug: "warp",
    domain: domain(),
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

function viewFor(input: RoleOutreachSetupSnapshot) {
  return toOutreachSendingView(
    projectRoleOutreachSetup(
      input,
      now,
      proposeSenderName(input.hiringManagerName),
    ),
    "warpcareers.com",
    now,
  );
}

describe("the Outreach sending view model", () => {
  it("projects a connected inbox without a domain or a warmup timeline", () => {
    const view = viewFor(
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
            slowRampEnabled: false,
            providerReportedDailyCap: 75,
            warmupEnabled: false,
            warmupStartedAt: null,
          }),
        ],
      }),
    );
    expect(view.domain).toBeNull();
    expect(view.inboxes[0]).toMatchObject({
      origin: "client_connected",
      sendable: true,
      safeToSendAt: null,
      timeProgress: null,
      effectiveDailyCap: 75,
    });
    expect(view.summaryLine).toMatchObject({ kind: "ready", mailboxCount: 1 });
  });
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
            title: "Recruiting Lead",
          }),
        ]),
      }),
    );

    expect(view.inboxes.map((entry) => [entry.sendsAs, entry.title])).toEqual([
      ["Sarah Chen", "Head of Talent"],
      ["Priya Raman", "Recruiting Lead"],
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
            title: "Recruiting Lead",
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

  it.each(["launched", "paused"] as const)(
    "preserves the %s campaign state when its mailbox cannot send",
    (campaignStatus) => {
      const view = viewFor(
        snapshot({
          campaign: Object.freeze({
            clientReviewedVersionId: versionId,
            currentVersionId: versionId,
            id: "33333333-3333-4333-8333-333333333333",
            launchedVersionId: versionId,
            lockVersion: BigInt(9),
            sequenceIsSendable: true,
            status: campaignStatus,
          }),
          inboxes: Object.freeze([inbox({ warmupStatus: "paused" })]),
          memberCounts: { ...emptyMemberCounts, eligible: 22 },
        }),
      );

      expect(view.state).toBe(
        campaignStatus === "launched" ? "live" : "paused",
      );
      expect(view.memberCounts.eligible).toBe(22);
      expect(view.inboxes).toHaveLength(1);
      expect(view.inboxes[0]?.sendable).toBe(false);
      expect(view.sendingCapacity).toBeNull();
      expect(view.summaryLine).toEqual(
        campaignStatus === "paused"
          ? { kind: "paused" }
          : { capacity: 0, kind: "ready", mailboxCount: 0 },
      );
    },
  );

  // The collapsed line is decided once, here, so the card and every test of
  // it read the same next actionable fact for a given set of rows.
  describe("the summary line", () => {
    const notStarted = () =>
      inbox({
        healthScore: null,
        lastHealthSyncAt: null,
        warmupStartedAt: null,
        warmupStatus: "not_started",
      });

    it("is absent while there is no domain to summarise", () => {
      const view = viewFor(
        snapshot({ campaign: null, domain: null, inboxes: Object.freeze([]) }),
      );

      expect(view.summaryLine).toBeNull();
    });

    it("reads ordering while the provider has not accepted the order", () => {
      const view = viewFor(
        snapshot({
          domain: domain({ provisioningStartedAt: null, status: "requested" }),
          inboxes: Object.freeze([notStarted()]),
        }),
      );

      expect(view.state).toBe("ordering");
      expect(view.summaryLine).toEqual({ kind: "ordering" });
    });

    it("reads provisioning once the provider has the order", () => {
      const view = viewFor(
        snapshot({
          domain: domain({ status: "provisioning" }),
          inboxes: Object.freeze([notStarted()]),
        }),
      );

      expect(view.state).toBe("provisioning");
      expect(view.summaryLine).toEqual({ kind: "provisioning" });
    });

    // The first mailbox to clear the time floor is the date the CPL waits on;
    // a mailbox that can never send must not be the one that sets it.
    it("names the first mailbox's projected date while warming", () => {
      const view = viewFor(
        snapshot({
          inboxes: Object.freeze([
            warmingInbox({ warmupStartedAt: hoursBefore(12) }),
            warmingInbox({
              id: "88888888-8888-4888-8888-888888888888",
              localPart: "tom",
              warmupStartedAt: hoursBefore(36),
            }),
            warmingInbox({
              id: "99999999-9999-4999-8999-999999999999",
              localPart: "paused",
              warmupStartedAt: hoursBefore(90),
              warmupStatus: "paused",
            }),
          ]),
        }),
      );

      expect(view.state).toBe("warming");
      expect(view.summaryLine).toEqual({
        firstReadyAt: hoursBefore(36 - 96).toISOString(),
        kind: "warming",
      });
    });

    it("says warm-up has not started when no mailbox carries a clock", () => {
      const view = viewFor(
        snapshot({
          domain: domain({ status: "warming" }),
          inboxes: Object.freeze([notStarted()]),
        }),
      );

      expect(view.state).toBe("warming");
      expect(view.summaryLine).toEqual({ firstReadyAt: null, kind: "warming" });
    });

    // Capacity counts sendable mailboxes only, so the count beside it is the
    // same set: one warm mailbox of two is fifteen a day, not thirty.
    it("reads the sendable count and capacity once a mailbox can send", () => {
      const view = viewFor(
        snapshot({ inboxes: Object.freeze([inbox(), warmingInbox()]) }),
      );

      expect(view.state).toBe("ready");
      expect(view.inboxes).toHaveLength(2);
      expect(view.inboxes.map((entry) => entry.sendable)).toEqual([
        true,
        false,
      ]);
      expect(view.summaryLine).toEqual({
        capacity: 15,
        kind: "ready",
        mailboxCount: 1,
      });
    });

    it("keeps the ready line through published and live", () => {
      const published = viewFor(
        snapshot({ memberCounts: { ...emptyMemberCounts, eligible: 4 } }),
      );
      const live = viewFor(
        snapshot({
          campaign: Object.freeze({
            clientReviewedVersionId: versionId,
            currentVersionId: versionId,
            id: "33333333-3333-4333-8333-333333333333",
            launchedVersionId: versionId,
            lockVersion: BigInt(9),
            sequenceIsSendable: true,
            status: "launched",
          }),
          memberCounts: { ...emptyMemberCounts, eligible: 4 },
        }),
      );

      expect(published.summaryLine).toEqual({
        capacity: 15,
        kind: "ready",
        mailboxCount: 1,
      });
      expect(live.summaryLine).toEqual({
        capacity: 15,
        kind: "ready",
        mailboxCount: 1,
      });
    });

    it("asks for attention when a domain holds no mailbox", () => {
      const view = viewFor(snapshot({ inboxes: Object.freeze([]) }));

      expect(view.state).toBe("no_inbox");
      expect(view.summaryLine).toEqual({
        kind: "needs_attention",
        reason: "no_inbox",
      });
    });
  });

  describe("a failed order", () => {
    it("names a CPL-fixable refusal and its code", () => {
      const view = viewFor(
        snapshot({
          domain: domain({
            failureCode: "domain_unavailable",
            provisioningStartedAt: null,
            status: "failed",
          }),
        }),
      );

      expect(view.state).toBe("order_failed");
      expect(view.domain).toMatchObject({
        failure: { code: "domain_unavailable", kind: "cpl_fixable" },
        failureCode: "domain_unavailable",
      });
      expect(view.summaryLine).toEqual({
        kind: "needs_attention",
        reason: "domain_unavailable",
      });
    });

    it("hands a payment failure to Provena", () => {
      const view = viewFor(
        snapshot({
          domain: domain({ failureCode: "payment_failed", status: "failed" }),
        }),
      );

      expect(view.domain?.failure).toEqual({
        code: "payment_failed",
        kind: "provena_ops",
      });
    });

    // The loader does not yet carry the reason, and a reason the card does not
    // recognise is no better than none: both go to Provena rather than to a
    // CPL who could not act on them.
    it("hands an unrecorded or unrecognised reason to Provena", () => {
      const unrecorded = viewFor(
        snapshot({ domain: domain({ failureCode: null, status: "failed" }) }),
      );
      const unrecognised = viewFor(
        snapshot({
          domain: domain({
            failureCode: "registrar_exploded",
            status: "failed",
          }),
        }),
      );

      expect(unrecorded.domain?.failure).toEqual({
        code: "unknown",
        kind: "provena_ops",
      });
      expect(unrecognised.domain?.failure).toEqual({
        code: "unknown",
        kind: "provena_ops",
      });
      expect(unrecorded.summaryLine).toEqual({
        kind: "needs_attention",
        reason: "unknown",
      });
    });

    it("carries no failure on a domain that has not failed", () => {
      const view = viewFor(snapshot());

      expect(view.domain?.failure).toBeNull();
      expect(view.domain?.provisioningStartedAt).toBe(
        hoursBefore(590).toISOString(),
      );
    });
  });

  describe("the provider's last report", () => {
    it("is fresh within the sync window and stale beyond it", () => {
      const view = viewFor(
        snapshot({
          inboxes: Object.freeze([
            inbox({ lastHealthSyncAt: minutesBefore(29) }),
            warmingInbox({ lastHealthSyncAt: minutesBefore(31) }),
          ]),
        }),
      );

      expect(view.inboxes[0]).toMatchObject({
        healthSyncStale: false,
        lastHealthSyncAt: minutesBefore(29).toISOString(),
      });
      expect(view.inboxes[1]).toMatchObject({
        healthSyncStale: true,
        lastHealthSyncAt: minutesBefore(31).toISOString(),
      });
      expect(view.generatedAt).toBe(now.toISOString());
    });

    // Nothing has aged when nothing was reported.
    it("is not stale for a mailbox never reported on", () => {
      const view = viewFor(
        snapshot({
          inboxes: Object.freeze([inbox({ lastHealthSyncAt: null })]),
        }),
      );

      expect(view.inboxes[0]).toMatchObject({
        healthSyncStale: false,
        lastHealthSyncAt: null,
      });
    });
  });
});

it("keeps the ordered forwarding destination separate from the company default", () => {
  const projected = viewFor(
    snapshot({
      companyPrimaryDomain: "new.example.test",
      domain: domain({ forwardingDomain: "original.example.test" }),
    }),
  );
  expect(projected.companyPrimaryDomain).toBe("new.example.test");
  expect(projected.domain?.forwardingDomain).toBe("original.example.test");
  expect(
    viewFor(
      snapshot({
        companyPrimaryDomain: null,
        domain: domain({ forwardingDomain: null }),
      }),
    ).domain?.forwardingDomain,
  ).toBeNull();
});
