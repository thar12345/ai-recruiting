import { describe, expect, it } from "vitest";

import {
  composeInboxEmail,
  defaultSendingIdentity,
  deriveOutreachSetupState,
  evaluateCampaignLaunch,
  evaluateSendingInbox,
  normalizeInboxLocalPart,
  normalizeSendingDomainName,
  normalizeSendingIdentity,
  outreachSetupStates,
  proposeLookalikeDomain,
  resolveRoleSendingCapacity,
  selectCampaignInbox,
  selectRoleInboxes,
  type InboxWarmupPolicy,
  type SendingInboxSnapshot,
} from "../src/index.js";

const policy: InboxWarmupPolicy = Object.freeze({
  minimumHealthScore: 90,
  minimumWarmupHours: 96,
});

const now = new Date("2026-09-04T12:00:00.000Z");
const versionId = "22222222-2222-4222-8222-222222222222";
const roleId = "66666666-6666-4666-8666-666666666666";

function hoursBefore(hours: number): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}

function inbox(
  overrides: Partial<SendingInboxSnapshot> = {},
): SendingInboxSnapshot {
  return Object.freeze({
    assignedRoleId: roleId,
    dailyCap: 30,
    email: "recruiting@warpcareers.com",
    healthScore: 96,
    id: "11111111-1111-4111-8111-111111111111",
    localPart: "recruiting",
    retiredAt: null,
    slowRampEnabled: true,
    warmupEnabled: true,
    warmupStartedAt: hoursBefore(500),
    warmupStatus: "ready",
    ...overrides,
  });
}

describe("sending inbox readiness", () => {
  it("is sendable when the gate opens and the cap resolves", () => {
    const readiness = evaluateSendingInbox(inbox(), policy, now);

    expect(readiness.sendable).toBe(true);
    expect(readiness.effectiveDailyCap).toBe(30);
    expect(readiness.unusableReason).toBeNull();
  });

  it("is not sendable while it is still warming", () => {
    const readiness = evaluateSendingInbox(
      inbox({
        healthScore: 61,
        warmupStartedAt: hoursBefore(48),
        warmupStatus: "warming",
      }),
      policy,
      now,
    );

    expect(readiness.sendable).toBe(false);
    expect(readiness.gate.ready).toBe(false);
  });

  // PRD V1-OUT-5, amended: the provider owns the cap. A mailbox it has not
  // reported one for is still sendable, because not knowing the number is not
  // a reason to withhold sending.
  it("is sendable with no reported cap", () => {
    const readiness = evaluateSendingInbox(
      inbox({ dailyCap: null }),
      policy,
      now,
    );

    expect(readiness.effectiveDailyCap).toBeNull();
    expect(readiness.unusableReason).toBeNull();
    expect(readiness.sendable).toBe(true);
  });

  it("reports the provider's cap unchanged", () => {
    expect(
      evaluateSendingInbox(inbox({ dailyCap: 17 }), policy, now)
        .effectiveDailyCap,
    ).toBe(17);
  });

  it.each([
    ["retired", inbox({ retiredAt: now }), "retired"],
    ["failed", inbox({ warmupStatus: "failed" }), "warmup_failed"],
    ["paused", inbox({ warmupStatus: "paused" }), "warmup_paused"],
    ["warmup switched off", inbox({ warmupEnabled: false }), "warmup_disabled"],
  ])("refuses to send from a %s inbox", (_label, snapshot, reason) => {
    const readiness = evaluateSendingInbox(snapshot, policy, now);

    expect(readiness.unusableReason).toBe(reason);
    expect(readiness.sendable).toBe(false);
  });

  it("prefers the campaign's own inbox, then the first sendable one", () => {
    const warm = evaluateSendingInbox(inbox(), policy, now);
    const cold = evaluateSendingInbox(
      inbox({ healthScore: 40, id: "33333333-3333-4333-8333-333333333333" }),
      policy,
      now,
    );

    expect(selectCampaignInbox([cold, warm], cold.inbox.id, roleId)).toBe(cold);
    expect(selectCampaignInbox([cold, warm], null, roleId)).toBe(warm);
    expect(selectCampaignInbox([cold], null, roleId)).toBe(cold);
    expect(selectCampaignInbox([], null, roleId)).toBeNull();
  });

  // A Role's capacity is how many mailboxes it holds, not a fixed thirty a day.
  it("sums the caps of the sendable inboxes a Role holds", () => {
    const first = evaluateSendingInbox(inbox(), policy, now);
    const second = evaluateSendingInbox(
      inbox({
        dailyCap: 20,
        id: "44444444-4444-4444-8444-444444444444",
        localPart: "talent",
      }),
      policy,
      now,
    );

    expect(resolveRoleSendingCapacity([first, second])).toBe(50);
    expect(resolveRoleSendingCapacity([first])).toBe(30);
  });

  // A warming inbox has a cap on paper and cannot send today, so counting it
  // would promise throughput the gate refuses to deliver.
  it("counts only sendable inboxes towards capacity", () => {
    const warm = evaluateSendingInbox(inbox(), policy, now);
    const cold = evaluateSendingInbox(
      inbox({ healthScore: 40, id: "33333333-3333-4333-8333-333333333333" }),
      policy,
      now,
    );

    expect(resolveRoleSendingCapacity([warm, cold])).toBe(30);
    expect(resolveRoleSendingCapacity([cold])).toBeNull();
    expect(resolveRoleSendingCapacity([])).toBeNull();
  });

  // An inbox another Role holds is not available: its cap is already spoken for.
  it("never hands a Role an inbox another Role holds", () => {
    const mine = evaluateSendingInbox(inbox(), policy, now);
    const theirs = evaluateSendingInbox(
      inbox({
        assignedRoleId: "99999999-9999-4999-8999-999999999999",
        id: "55555555-5555-4555-8555-555555555555",
      }),
      policy,
      now,
    );

    expect(selectRoleInboxes([mine, theirs], roleId)).toEqual([mine]);
    expect(selectCampaignInbox([theirs], null, roleId)).toBeNull();
    expect(selectCampaignInbox([theirs], theirs.inbox.id, roleId)).toBeNull();
  });
});

describe("the derived Outreach tab state", () => {
  const warm = () => evaluateSendingInbox(inbox(), policy, now);
  const cold = () =>
    evaluateSendingInbox(
      inbox({
        healthScore: 40,
        warmupStartedAt: hoursBefore(12),
        warmupStatus: "warming",
      }),
      policy,
      now,
    );

  it("covers exactly the six states the tab renders", () => {
    expect(outreachSetupStates).toEqual([
      "no_domain",
      "no_inbox",
      "warming",
      "ready",
      "published",
      "live",
    ]);
  });

  it.each([
    [
      "no_domain",
      {
        campaignStatus: null,
        hasSendingDomain: false,
        inboxes: [],
        publishedMemberCount: 0,
      },
    ],
    // The Company's domain is warmed and sending for another Role. This Role
    // needs an inbox of its own, not a second domain.
    [
      "no_inbox",
      {
        campaignStatus: "draft",
        hasSendingDomain: true,
        inboxes: [],
        publishedMemberCount: 0,
      },
    ],
    [
      "warming",
      {
        campaignStatus: "draft",
        hasSendingDomain: true,
        inboxes: [cold()],
        publishedMemberCount: 0,
      },
    ],
    [
      "ready",
      {
        campaignStatus: "draft",
        hasSendingDomain: true,
        inboxes: [cold(), warm()],
        publishedMemberCount: 0,
      },
    ],
    [
      "published",
      {
        campaignStatus: "ready",
        hasSendingDomain: true,
        inboxes: [warm()],
        publishedMemberCount: 22,
      },
    ],
    [
      "live",
      {
        campaignStatus: "launched",
        hasSendingDomain: true,
        inboxes: [warm()],
        publishedMemberCount: 22,
      },
    ],
    [
      "live",
      {
        campaignStatus: "paused",
        hasSendingDomain: true,
        inboxes: [cold()],
        publishedMemberCount: 22,
      },
    ],
  ] as const)("renders %s from data alone", (expected, input) => {
    expect(deriveOutreachSetupState(input)).toBe(expected);
  });
});

describe("the campaign launch decision", () => {
  const warm = () => evaluateSendingInbox(inbox(), policy, now);

  it("passes only when every independent precondition is met", () => {
    expect(
      evaluateCampaignLaunch({
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: warm(),
        publishedMemberCount: 3,
      }),
    ).toEqual({ ok: true });
  });

  // PRD V1-OUT-5, amended: an unreported cap is not a launch precondition.
  it("launches a mailbox whose cap the provider has not reported", () => {
    expect(
      evaluateCampaignLaunch({
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: evaluateSendingInbox(inbox({ dailyCap: null }), policy, now),
        publishedMemberCount: 3,
      }),
    ).toEqual({ ok: true });
  });

  // PRD V1-OUT-4 is a hard block, and PRD V1-OUT-28/16 are separate blocks. A
  // refusal that named only the warm-up gate would misdescribe the situation.
  it("names every unmet gate, not only the warm-up one", () => {
    const result = evaluateCampaignLaunch({
      clientReviewedVersionId: null,
      currentVersionId: versionId,
      inbox: evaluateSendingInbox(
        inbox({
          healthScore: 72,
          warmupStartedAt: hoursBefore(120),
          warmupStatus: "warming",
        }),
        policy,
        now,
      ),
      publishedMemberCount: 0,
    });

    expect(result).toEqual({
      ok: false,
      unmet: ["warmup_health", "client_review", "published_members"],
    });
  });

  // A campaign with no version has reviewed nothing; reporting the review gate
  // as met there would be a false green on the screen.
  it("blocks the review gate when there is no version to have reviewed", () => {
    const result = evaluateCampaignLaunch({
      clientReviewedVersionId: null,
      currentVersionId: null,
      inbox: warm(),
      publishedMemberCount: 3,
    });

    expect(result).toEqual({
      ok: false,
      unmet: ["sequence_version", "client_review"],
    });
  });

  it("blocks a launch when the reviewed version is not the current one", () => {
    const result = evaluateCampaignLaunch({
      clientReviewedVersionId: "44444444-4444-4444-8444-444444444444",
      currentVersionId: versionId,
      inbox: warm(),
      publishedMemberCount: 3,
    });

    expect(result).toEqual({ ok: false, unmet: ["client_review"] });
  });

  it("blocks a launch with no sequence version and no inbox", () => {
    const result = evaluateCampaignLaunch({
      clientReviewedVersionId: null,
      currentVersionId: null,
      inbox: null,
      publishedMemberCount: 0,
    });

    expect(result).toEqual({
      ok: false,
      unmet: [
        "sequence_version",
        "sending_inbox",
        "client_review",
        "published_members",
      ],
    });
  });

  it("blocks a launch from a paused inbox even when the gate operands pass", () => {
    const result = evaluateCampaignLaunch({
      clientReviewedVersionId: versionId,
      currentVersionId: versionId,
      inbox: evaluateSendingInbox(
        inbox({ warmupStatus: "paused" }),
        policy,
        now,
      ),
      publishedMemberCount: 3,
    });

    expect(result).toEqual({ ok: false, unmet: ["inbox_unusable"] });
  });
});

describe("sending names and identity", () => {
  it("normalizes a local part to its lowercase, trimmed form", () => {
    expect(normalizeInboxLocalPart("  Recruiting ")).toEqual({
      ok: true,
      value: "recruiting",
    });
  });

  // PRD V1-OUT-2, overridden: the client picks the name, so a person's name is
  // as acceptable as a function's.
  it.each(["sarah.chen", "sarah-chen", "sarah_chen", "recruiting", "hiring2"])(
    "accepts %o as an inbox local part",
    (input) => {
      expect(normalizeInboxLocalPart(input)).toEqual({
        ok: true,
        value: input,
      });
    },
  );

  // '+' is excluded because company suppression strips a plus-tag when deciding
  // whether two addresses are one mailbox, so a mailbox containing one would be
  // collapsed onto a different mailbox.
  it.each([
    "",
    "re cruiting",
    "-talent",
    ".talent",
    "talent.",
    "sarah..chen",
    "sarah+chen",
    "talent@x",
    "a".repeat(65),
  ])("refuses %o as an inbox local part", (input) => {
    expect(normalizeInboxLocalPart(input)).toMatchObject({
      error: { code: "invalid_inbox_local_part" },
      ok: false,
    });
  });

  it("proposes the lookalike pattern from the company slug", () => {
    expect(proposeLookalikeDomain("Warp")).toEqual({
      ok: true,
      value: "warpcareers.com",
    });
    expect(proposeLookalikeDomain("acme corp")).toMatchObject({
      error: { code: "invalid_sending_domain" },
      ok: false,
    });
  });

  it.each([
    "",
    "warpcareers",
    "https://warpcareers.com",
    "warp..com",
    "warp_careers.com",
  ])("refuses %o as a sending domain", (input) => {
    expect(normalizeSendingDomainName(input)).toMatchObject({
      error: { code: "invalid_sending_domain" },
      ok: false,
    });
  });

  it("composes the inbox address from its parts", () => {
    expect(composeInboxEmail("recruiting", "warpcareers.com")).toBe(
      "recruiting@warpcareers.com",
    );
  });

  // PRD V1-OUT-3: the identity defaults to the hiring manager.
  it("defaults the sending identity to the hiring manager", () => {
    expect(defaultSendingIdentity("Sarah Chen", "Warp")).toEqual({
      ok: true,
      value: {
        senderDisplayName: "Sarah Chen at Warp",
        signatureText: "Sarah Chen",
      },
    });
  });

  it("falls back to the company when no hiring manager is recorded", () => {
    expect(defaultSendingIdentity(null, "Warp")).toEqual({
      ok: true,
      value: { senderDisplayName: "Warp", signatureText: "Warp" },
    });
    expect(defaultSendingIdentity("Sarah Chen", "   ")).toMatchObject({
      error: { code: "invalid_sending_identity" },
      ok: false,
    });
  });

  it("refuses an empty or oversized edited identity", () => {
    expect(normalizeSendingIdentity("Sarah at Warp", "Sarah")).toEqual({
      ok: true,
      value: { senderDisplayName: "Sarah at Warp", signatureText: "Sarah" },
    });
    expect(normalizeSendingIdentity("  ", "Sarah")).toMatchObject({
      ok: false,
    });
    expect(normalizeSendingIdentity("Sarah", "x".repeat(2_001))).toMatchObject({
      ok: false,
    });
  });
});
