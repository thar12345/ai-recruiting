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
  type SendingInboxSnapshot,
  type SendingPolicy,
} from "../src/index.js";

const policy: SendingPolicy = Object.freeze({
  inboxDailySendCap: 15,
  minimumHealthScore: 90,
  minimumWarmupHours: 96,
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
    dailyCap: 30,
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
    warmupStartedAt: hoursBefore(500),
    warmupStatus: "ready",
    ...overrides,
  });
}

describe("sending inbox readiness", () => {
  it("is sendable when the gate opens and the cap resolves", () => {
    const readiness = evaluateSendingInbox(inbox(), policy, now);

    expect(readiness.sendable).toBe(true);
    expect(readiness.effectiveDailyCap).toBe(policy.inboxDailySendCap);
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

  // PRD V1-OUT-5, amended: the provider's cap is informational, so a mailbox it
  // has not reported one for is still sendable. What Provena will send from it
  // is the policy figure, and that exists whether or not the provider answered.
  // Provena's figure is what the mailbox may send, so it stands whether or not
  // the provider has reported one of its own.
  it("reports Provena's cap even when the provider has reported none", () => {
    const readiness = evaluateSendingInbox(
      inbox({ dailyCap: null }),
      policy,
      now,
    );

    expect(readiness.effectiveDailyCap).toBe(policy.inboxDailySendCap);
    expect(readiness.unusableReason).toBeNull();
    expect(readiness.sendable).toBe(true);
  });

  // The provider's own figure stays on the snapshot rather than becoming what
  // the mailbox may send, so a disagreement between the two is visible instead
  // of silently resolved in the provider's favour.
  // against Provena's, so a disagreement between the two is visible on the card
  // instead of being silently resolved in one direction.
  it("does not let the provider's cap override Provena's", () => {
    const readiness = evaluateSendingInbox(
      inbox({ dailyCap: 17 }),
      policy,
      now,
    );

    expect(readiness.effectiveDailyCap).toBe(policy.inboxDailySendCap);
    expect(readiness.inbox.dailyCap).toBe(17);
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

  // The campaign version no longer names a mailbox, so the primary is derived
  // rather than stored: a stored pointer could only ever be a stale subset of a
  // Role that sends across all of its mailboxes. Falling back to the first
  // mailbox lets the card report the state the CPL is waiting on instead of
  // showing nothing.
  it("prefers a sendable mailbox, then falls back to the first there is", () => {
    const warm = evaluateSendingInbox(inbox(), policy, now);
    const warming = evaluateSendingInbox(
      inbox({
        healthScore: 40,
        id: "33333333-3333-4333-8333-333333333333",
        localPart: "maya",
      }),
      policy,
      now,
    );

    expect(selectCampaignInbox([warming, warm])).toBe(warm);
    expect(selectCampaignInbox([warming])).toBe(warming);
    expect(selectCampaignInbox([])).toBeNull();
  });

  // A Role's capacity is Provena's per-mailbox figure times the mailboxes that
  // can send, not the sum of the caps the provider reported. Three warm
  // mailboxes at fifteen a day is forty-five however the provider counts them,
  // which is why the differing caps below do not move the answer.
  it("multiplies the policy cap by the mailboxes that can send", () => {
    const held = [
      inbox(),
      inbox({
        dailyCap: 20,
        id: "44444444-4444-4444-8444-444444444444",
        localPart: "maya",
      }),
      inbox({
        dailyCap: null,
        id: "55555555-5555-4555-8555-555555555555",
        localPart: "daniel",
      }),
    ].map((snapshot) => evaluateSendingInbox(snapshot, policy, now));

    expect(resolveRoleSendingCapacity(held, policy)).toBe(45);
    expect(resolveRoleSendingCapacity(held.slice(0, 1), policy)).toBe(15);
  });

  // A warming inbox has a cap on paper and cannot send today, so counting it
  // would promise throughput the gate refuses to deliver.
  it("counts only sendable inboxes towards capacity", () => {
    const warm = evaluateSendingInbox(inbox(), policy, now);
    const warming = [
      inbox({ healthScore: 40, id: "33333333-3333-4333-8333-333333333333" }),
      inbox({
        healthScore: 40,
        id: "44444444-4444-4444-8444-444444444444",
        localPart: "maya",
      }),
    ].map((snapshot) => evaluateSendingInbox(snapshot, policy, now));

    expect(resolveRoleSendingCapacity([warm, ...warming], policy)).toBe(15);
    // Nothing sendable is no capacity at all, not a capacity of zero: zero
    // would read as a real allowance that happens to be spent.
    expect(resolveRoleSendingCapacity(warming, policy)).toBeNull();
    expect(resolveRoleSendingCapacity([], policy)).toBeNull();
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
    // The Role's domain is ordered and no mailbox has been created on it yet.
    // That is not "no domain": the action the CPL needs is a mailbox, not a
    // second domain, so the two states must stay distinguishable.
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

  // PRD V1-OUT-3: the identity defaults to the hiring manager. The provider
  // addresses a person by first and last name, so the proposal is the pair
  // rather than one display string, split at the last space.
  it("proposes the hiring manager's first and last name", () => {
    expect(
      defaultSendingIdentity({
        companyName: "Warp",
        hiringManagerName: "Sarah Chen",
      }),
    ).toEqual({
      ok: true,
      value: {
        firstName: "Sarah",
        lastName: "Chen",
        signatureText: "Sarah Chen\nWarp",
      },
    });
    expect(
      defaultSendingIdentity({
        companyName: "Warp",
        hiringManagerName: "  Mary   Anne  Chen ",
      }),
    ).toMatchObject({
      ok: true,
      value: { firstName: "Mary Anne", lastName: "Chen" },
    });
  });

  // A single-token name is not split into a name and nothing; the last name
  // stays empty so the dialog asks for it instead of the order being refused.
  it("leaves the last name empty when the manager has one name", () => {
    expect(
      defaultSendingIdentity({
        companyName: "Warp",
        hiringManagerName: "Sarah",
      }),
    ).toEqual({
      ok: true,
      value: { firstName: "Sarah", lastName: "", signatureText: "Sarah\nWarp" },
    });
  });

  it("proposes nothing but the company when no hiring manager is recorded", () => {
    expect(
      defaultSendingIdentity({ companyName: "Warp", hiringManagerName: null }),
    ).toEqual({
      ok: true,
      value: { firstName: "", lastName: "", signatureText: "Warp" },
    });
    expect(
      defaultSendingIdentity({
        companyName: "   ",
        hiringManagerName: "Sarah Chen",
      }),
    ).toMatchObject({
      error: { code: "invalid_sending_identity" },
      ok: false,
    });
  });

  it("leaves a name the mailbox could not store empty", () => {
    expect(
      defaultSendingIdentity({
        companyName: "Warp",
        hiringManagerName: `${"S".repeat(61)} Chen`,
      }),
    ).toMatchObject({
      ok: true,
      value: { firstName: "", lastName: "Chen" },
    });
  });

  it("trims, collapses and bounds an edited identity", () => {
    expect(
      normalizeSendingIdentity({
        firstName: "  Sarah ",
        lastName: " Anne \t Chen",
        signatureText: " Sarah Chen\nHead of Talent, Warp ",
      }),
    ).toEqual({
      ok: true,
      value: {
        firstName: "Sarah",
        lastName: "Anne Chen",
        signatureText: "Sarah Chen\nHead of Talent, Warp",
      },
    });
  });

  it.each([
    ["a blank first name", { firstName: "  " }],
    ["a blank last name", { lastName: "" }],
    ["a blank signature", { signatureText: " " }],
    ["a first name over sixty characters", { firstName: "S".repeat(61) }],
    ["a last name over sixty characters", { lastName: "C".repeat(61) }],
    [
      "a signature over two thousand characters",
      { signatureText: "x".repeat(2_001) },
    ],
  ])("refuses an edited identity with %s", (_label, overrides) => {
    expect(
      normalizeSendingIdentity({
        firstName: "Sarah",
        lastName: "Chen",
        signatureText: "Sarah Chen",
        ...overrides,
      }),
    ).toMatchObject({ error: { code: "invalid_sending_identity" }, ok: false });
  });
});
