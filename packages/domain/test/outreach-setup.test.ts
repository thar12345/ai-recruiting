import { describe, expect, it } from "vitest";

import {
  classifySendingFailure,
  countOutreachMembers,
  composeInboxEmail,
  deriveOutreachSetupState,
  deriveSendingDomainState,
  evaluateCampaignLaunch,
  evaluateSendingInbox,
  normalizeInboxLocalPart,
  normalizeSendingDomainName,
  normalizeSendingIdentity,
  outreachSetupStates,
  parseOutreachMemberCounts,
  proposeLookalikeDomain,
  proposeSenderName,
  resolveRoleSendingCapacity,
  selectCampaignInbox,
  sendingDomainStatuses,
  sendingFailureCodes,
  type SendingDomainState,
  type SendingDomainStatus,
  type SendingFailureKind,
  type SendingInboxSnapshot,
  type SendingPolicy,
} from "../src/index.js";

const emptyMemberCounts = Object.freeze({
  pending: 0,
  eligible: 0,
  linkedinOnly: 0,
  blocked: 0,
  enrolled: 0,
  completed: 0,
});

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
    warmupEnabled: true,
    warmupInboxCount: 118,
    warmupSentCount: 123,
    warmupStartedAt: hoursBefore(500),
    warmupStatus: "ready",
    ...overrides,
  });
}

describe("sending inbox readiness", () => {
  it.each(["pending", "mismatch"] as const)(
    "blocks a warm mailbox with %s sender identity",
    (identityStatus) => {
      const readiness = evaluateSendingInbox(
        inbox({ identityStatus }),
        policy,
        now,
      );
      expect(readiness.gate.ready).toBe(true);
      expect(readiness.unusableReason).toBeNull();
      expect(readiness.sendable).toBe(false);
      expect(
        evaluateCampaignLaunch({
          unusableRecipientNameCount: 0,
          clientReviewedVersionId: "current",
          currentVersionId: "current",
          inbox: readiness,
          memberCounts: { ...emptyMemberCounts, eligible: 1 },
          sequenceIsSendable: true,
        }),
      ).toEqual({ ok: false, unmet: ["sender_identity"] });
    },
  );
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

  // The sample counts behind the health score are for review, not for the
  // gate: a mailbox the provider has not reported them for is judged on the
  // score and the clock alone.
  it("does not read the sample counts as gate operands", () => {
    const readiness = evaluateSendingInbox(
      inbox({ warmupInboxCount: null, warmupSentCount: null }),
      policy,
      now,
    );

    expect(readiness.effectiveDailyCap).toBe(policy.inboxDailySendCap);
    expect(readiness.unusableReason).toBeNull();
    expect(readiness.sendable).toBe(true);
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
  // can send. Three warm mailboxes at fifteen a day is forty-five whatever the
  // provider has reported about each of them.
  it("multiplies the policy cap by the mailboxes that can send", () => {
    const held = [
      inbox(),
      inbox({
        id: "44444444-4444-4444-8444-444444444444",
        localPart: "maya",
        warmupInboxCount: 40,
        warmupSentCount: 41,
      }),
      inbox({
        id: "55555555-5555-4555-8555-555555555555",
        localPart: "daniel",
        warmupInboxCount: null,
        warmupSentCount: null,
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

  it("covers exactly the eleven states the tab renders", () => {
    expect(outreachSetupStates).toEqual([
      "no_domain",
      "ordering",
      "provisioning",
      "order_failed",
      "no_inbox",
      "warming",
      "ready",
      "published",
      "live",
      "paused",
      "stopped",
    ]);
  });

  it.each([
    [
      "no_domain",
      {
        campaignStatus: null,
        domainStatus: null,
        inboxes: [],
        memberCounts: emptyMemberCounts,
      },
    ],
    // Setup names the mailboxes with the order, so an ordering domain already
    // carries mailboxes with no warm-up clock. Their absence of a clock is not
    // "warming" and not "no inbox": the provider has not accepted the order.
    [
      "ordering",
      {
        campaignStatus: "draft",
        domainStatus: "requested",
        inboxes: [
          evaluateSendingInbox(
            inbox({
              healthScore: null,
              warmupStartedAt: null,
              warmupStatus: "not_started",
            }),
            policy,
            now,
          ),
        ],
        memberCounts: emptyMemberCounts,
      },
    ],
    [
      "provisioning",
      {
        campaignStatus: "draft",
        domainStatus: "provisioning",
        inboxes: [cold()],
        memberCounts: emptyMemberCounts,
      },
    ],
    [
      "order_failed",
      {
        campaignStatus: "draft",
        domainStatus: "failed",
        inboxes: [cold()],
        memberCounts: emptyMemberCounts,
      },
    ],
    // The Role's domain is ordered and no mailbox has been created on it yet.
    // That is not "no domain": the action the CPL needs is a mailbox, not a
    // second domain, so the two states must stay distinguishable.
    [
      "no_inbox",
      {
        campaignStatus: "draft",
        domainStatus: "warming",
        inboxes: [],
        memberCounts: emptyMemberCounts,
      },
    ],
    [
      "warming",
      {
        campaignStatus: "draft",
        domainStatus: "warming",
        inboxes: [cold()],
        memberCounts: emptyMemberCounts,
      },
    ],
    // The provider calling the domain ready does not make a mailbox sendable:
    // the warm-up gate is Provena's, and it is still shut here.
    [
      "warming",
      {
        campaignStatus: "draft",
        domainStatus: "ready",
        inboxes: [cold()],
        memberCounts: emptyMemberCounts,
      },
    ],
    [
      "ready",
      {
        campaignStatus: "draft",
        domainStatus: "ready",
        inboxes: [cold(), warm()],
        memberCounts: emptyMemberCounts,
      },
    ],
    [
      "published",
      {
        campaignStatus: "ready",
        domainStatus: "ready",
        inboxes: [warm()],
        memberCounts: { ...emptyMemberCounts, eligible: 22 },
      },
    ],
    [
      "live",
      {
        campaignStatus: "launched",
        domainStatus: "ready",
        inboxes: [warm()],
        memberCounts: { ...emptyMemberCounts, eligible: 22 },
      },
    ],
    [
      "paused",
      {
        campaignStatus: "paused",
        domainStatus: "ready",
        inboxes: [cold()],
        memberCounts: { ...emptyMemberCounts, eligible: 22 },
      },
    ],
    // `roles_archive_stops_campaign` archives the campaign of an archived
    // Role, so this is what an archived Role's Outreach tab reads. Reporting
    // it as ready or published would offer a launch the database refuses.
    [
      "stopped",
      {
        campaignStatus: "archived",
        domainStatus: "ready",
        inboxes: [warm()],
        memberCounts: { ...emptyMemberCounts, eligible: 22 },
      },
    ],
  ] as const)("renders %s from data alone", (expected, input) => {
    expect(deriveOutreachSetupState(input)).toBe(expected);
  });

  // Every stored domain status against every mailbox mix. The pre-warm-up
  // statuses decide the state on their own; from warming onward the mailboxes
  // decide, which is what keeps a provider's "ready" from opening the gate.
  type InboxMix = Readonly<{
    anySendable: boolean;
    inboxCount: number;
    label: string;
  }>;
  const inboxMixes: readonly InboxMix[] = [
    { anySendable: false, inboxCount: 0, label: "no mailbox" },
    { anySendable: false, inboxCount: 2, label: "mailboxes still warming" },
    { anySendable: true, inboxCount: 2, label: "a sendable mailbox" },
  ];

  const expectedDomainStates: Readonly<
    Record<SendingDomainStatus | "none", readonly SendingDomainState[]>
  > = Object.freeze({
    failed: ["order_failed", "order_failed", "order_failed"],
    none: ["no_domain", "no_domain", "no_domain"],
    provisioning: ["provisioning", "provisioning", "provisioning"],
    ready: ["no_inbox", "warming", "ready"],
    requested: ["ordering", "ordering", "ordering"],
    retired: ["no_domain", "no_domain", "no_domain"],
    warming: ["no_inbox", "warming", "ready"],
  });

  type DomainStateCase = readonly [
    statusLabel: string,
    mixLabel: string,
    domainStatus: SendingDomainStatus | null,
    mix: InboxMix,
    expected: SendingDomainState,
  ];
  const domainStateCases: DomainStateCase[] = [
    null,
    ...sendingDomainStatuses,
  ].flatMap((domainStatus): DomainStateCase[] =>
    inboxMixes.map((mix, index): DomainStateCase => {
      const expected = expectedDomainStates[domainStatus ?? "none"][index];
      if (expected === undefined) throw new Error("Every mix is expected.");
      return [
        domainStatus ?? "no domain",
        mix.label,
        domainStatus,
        mix,
        expected,
      ];
    }),
  );

  it.each(domainStateCases)(
    "derives the domain state for a %s domain with %s",
    (_statusLabel, _mixLabel, domainStatus, mix, expected) => {
      expect(
        deriveSendingDomainState({
          anySendable: mix.anySendable,
          domainStatus,
          inboxCount: mix.inboxCount,
        }),
      ).toBe(expected);
    },
  );
});

describe("who can act on a failed order", () => {
  // The split is by who holds the fix, not by how bad the failure is: a CPL
  // can pick another name, and only Provena can pay or configure a provider.
  const expectedKinds: Readonly<Record<string, SendingFailureKind>> =
    Object.freeze({
      domain_invalid: "cpl_fixable",
      domain_restricted: "cpl_fixable",
      domain_unavailable: "cpl_fixable",
      mailbox_invalid: "cpl_fixable",
      payment_failed: "provena_ops",
      provider_not_configured: "provena_ops",
      provider_unavailable: "provena_ops",
    });

  it("covers every code on the closed list", () => {
    expect(Object.keys(expectedKinds).sort()).toEqual(
      [...sendingFailureCodes].sort(),
    );
  });

  it.each(sendingFailureCodes)("classifies %s", (code) => {
    expect(classifySendingFailure(code)).toBe(expectedKinds[code]);
  });

  // A failure the card cannot name is not one it may tell a CPL to fix.
  it("hands an unrecorded or unknown code to Provena", () => {
    expect(classifySendingFailure(null)).toBe("provena_ops");
    expect(classifySendingFailure("registrar_exploded")).toBe("provena_ops");
  });
});

describe("the protected outreach member counts", () => {
  it("preserves each status and computes only the publication total", () => {
    const value = {
      pending: 2,
      eligible: 3,
      linkedinOnly: 4,
      blocked: 5,
      enrolled: 6,
      completed: 7,
    };
    expect(parseOutreachMemberCounts(value)).toEqual(value);
    expect(countOutreachMembers(value)).toBe(27);
    expect(Object.isFrozen(parseOutreachMemberCounts(value))).toBe(true);
  });

  it.each([
    null,
    [],
    {},
    3,
    "3",
    { ...emptyMemberCounts, extra: 1 },
    { ...emptyMemberCounts, pending: undefined },
    { ...emptyMemberCounts, eligible: -1 },
    { ...emptyMemberCounts, blocked: 0.5 },
    { ...emptyMemberCounts, linkedinOnly: "2" },
    { ...emptyMemberCounts, enrolled: Infinity },
    { ...emptyMemberCounts, completed: NaN },
    { ...emptyMemberCounts, eligible: Number.MAX_SAFE_INTEGER + 1 },
    { ...emptyMemberCounts, pending: Number.MAX_SAFE_INTEGER, eligible: 1 },
  ])("refuses malformed or imprecise counts %#", (value) => {
    expect(parseOutreachMemberCounts(value)).toBeNull();
  });
});

describe("the campaign launch decision", () => {
  const warm = () => evaluateSendingInbox(inbox(), policy, now);

  it.each([
    "pending",
    "linkedinOnly",
    "blocked",
    "enrolled",
    "completed",
  ] as const)(
    "%s members remain published but do not open the verified-email gate",
    (status) => {
      const memberCounts = { ...emptyMemberCounts, [status]: 3 };
      expect(
        deriveOutreachSetupState({
          campaignStatus: "draft",
          domainStatus: "ready",
          inboxes: [warm()],
          memberCounts,
        }),
      ).toBe("published");
      expect(
        evaluateCampaignLaunch({
          unusableRecipientNameCount: 0,
          clientReviewedVersionId: versionId,
          currentVersionId: versionId,
          inbox: warm(),
          memberCounts,
          sequenceIsSendable: true,
        }),
      ).toEqual({ ok: false, unmet: ["published_members"] });
    },
  );

  it.each([1, -1, Number.NaN])(
    "blocks launch with an unusable name count of %s",
    (unusableRecipientNameCount) => {
      expect(
        evaluateCampaignLaunch({
          unusableRecipientNameCount,
          clientReviewedVersionId: versionId,
          currentVersionId: versionId,
          inbox: warm(),
          memberCounts: { ...emptyMemberCounts, eligible: 2 },
          sequenceIsSendable: true,
        }),
      ).toEqual({ ok: false, unmet: ["published_members"] });
    },
  );

  it("opens the member gate for one eligible member in a mixed campaign", () => {
    expect(
      evaluateCampaignLaunch({
        unusableRecipientNameCount: 0,
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: warm(),
        memberCounts: {
          pending: 2,
          eligible: 1,
          linkedinOnly: 3,
          blocked: 4,
          enrolled: 5,
          completed: 6,
        },
        sequenceIsSendable: true,
      }),
    ).toEqual({ ok: true });
  });

  it("does not treat an invalid eligible count as a satisfied gate", () => {
    expect(
      evaluateCampaignLaunch({
        unusableRecipientNameCount: 0,
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: warm(),
        memberCounts: { ...emptyMemberCounts, eligible: NaN },
        sequenceIsSendable: true,
      }),
    ).toEqual({ ok: false, unmet: ["published_members"] });
  });

  it("passes only when every independent precondition is met", () => {
    expect(
      evaluateCampaignLaunch({
        unusableRecipientNameCount: 0,
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: warm(),
        memberCounts: { ...emptyMemberCounts, eligible: 3 },
        sequenceIsSendable: true,
      }),
    ).toEqual({ ok: true });
  });

  // The sample counts are review data, not a launch precondition.
  it("launches a mailbox whose sample counts the provider has not reported", () => {
    expect(
      evaluateCampaignLaunch({
        unusableRecipientNameCount: 0,
        clientReviewedVersionId: versionId,
        currentVersionId: versionId,
        inbox: evaluateSendingInbox(
          inbox({ warmupInboxCount: null, warmupSentCount: null }),
          policy,
          now,
        ),
        memberCounts: { ...emptyMemberCounts, eligible: 3 },
        sequenceIsSendable: true,
      }),
    ).toEqual({ ok: true });
  });

  // PRD V1-OUT-4 is a hard block, and PRD V1-OUT-28/16 are separate blocks. A
  // refusal that named only the warm-up gate would misdescribe the situation.
  it("names every unmet gate, not only the warm-up one", () => {
    const result = evaluateCampaignLaunch({
      unusableRecipientNameCount: 0,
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
      memberCounts: emptyMemberCounts,
      sequenceIsSendable: true,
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
      unusableRecipientNameCount: 0,
      clientReviewedVersionId: null,
      currentVersionId: null,
      inbox: warm(),
      memberCounts: { ...emptyMemberCounts, eligible: 3 },
      sequenceIsSendable: false,
    });

    expect(result).toEqual({
      ok: false,
      unmet: ["sequence_version", "client_review"],
    });
  });

  it("blocks a launch when the reviewed version is not the current one", () => {
    const result = evaluateCampaignLaunch({
      unusableRecipientNameCount: 0,
      clientReviewedVersionId: "44444444-4444-4444-8444-444444444444",
      currentVersionId: versionId,
      inbox: warm(),
      memberCounts: { ...emptyMemberCounts, eligible: 3 },
      sequenceIsSendable: true,
    });

    expect(result).toEqual({ ok: false, unmet: ["client_review"] });
  });

  it("blocks a launch with no sequence version and no inbox", () => {
    const result = evaluateCampaignLaunch({
      unusableRecipientNameCount: 0,
      clientReviewedVersionId: null,
      currentVersionId: null,
      inbox: null,
      memberCounts: emptyMemberCounts,
      sequenceIsSendable: false,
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

  // CS1 made `private.launch_campaign` read the steps rather than the pointer
  // at them. This is the twin of that gate, and until a sequence could be
  // written the two agreed only because no step row had ever existed.
  it("blocks a campaign whose current version holds no sendable sequence", () => {
    const result = evaluateCampaignLaunch({
      unusableRecipientNameCount: 0,
      clientReviewedVersionId: versionId,
      currentVersionId: versionId,
      inbox: warm(),
      memberCounts: { ...emptyMemberCounts, eligible: 3 },
      sequenceIsSendable: false,
    });

    expect(result).toEqual({ ok: false, unmet: ["sequence_version"] });
  });

  it("blocks a launch from a paused inbox even when the gate operands pass", () => {
    const result = evaluateCampaignLaunch({
      unusableRecipientNameCount: 0,
      clientReviewedVersionId: versionId,
      currentVersionId: versionId,
      inbox: evaluateSendingInbox(
        inbox({ warmupStatus: "paused" }),
        policy,
        now,
      ),
      memberCounts: { ...emptyMemberCounts, eligible: 3 },
      sequenceIsSendable: true,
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

  // PRD V1-OUT-3: the mailbox's name defaults to the hiring manager. The
  // provider addresses a person by first and last name, so the proposal is the
  // pair rather than one display string, split at the last space.
  it("proposes the hiring manager's first and last name", () => {
    expect(proposeSenderName("Sarah Chen")).toEqual({
      firstName: "Sarah",
      lastName: "Chen",
    });
    expect(proposeSenderName("  Mary   Anne  Chen ")).toEqual({
      firstName: "Mary Anne",
      lastName: "Chen",
    });
  });

  // A single-token name is not split into a name and nothing; the last name
  // stays empty so the dialog asks for it instead of the order being refused.
  it("leaves the last name empty when the manager has one name", () => {
    expect(proposeSenderName("Sarah")).toEqual({
      firstName: "Sarah",
      lastName: "",
    });
  });

  it("proposes nothing when no hiring manager is recorded", () => {
    expect(proposeSenderName(null)).toBeNull();
    expect(proposeSenderName("   ")).toBeNull();
  });

  it("leaves a name the mailbox could not store empty", () => {
    expect(proposeSenderName(`${"S".repeat(61)} Chen`)).toEqual({
      firstName: "",
      lastName: "Chen",
    });
  });

  it("trims, collapses and bounds an edited identity", () => {
    expect(
      normalizeSendingIdentity({
        firstName: "  Sarah ",
        lastName: " Anne \t Chen",
        title: " Head  of \t Talent ",
      }),
    ).toEqual({
      ok: true,
      value: {
        firstName: "Sarah",
        lastName: "Anne Chen",
        title: "Head of Talent",
      },
    });
  });

  it.each([
    ["a blank first name", { firstName: "  " }],
    ["a blank last name", { lastName: "" }],
    ["a blank title", { title: " " }],
    ["a first name over sixty characters", { firstName: "S".repeat(61) }],
    ["a last name over sixty characters", { lastName: "C".repeat(61) }],
    ["a title over sixty characters", { title: "T".repeat(61) }],
  ])("refuses an edited identity with %s", (_label, overrides) => {
    expect(
      normalizeSendingIdentity({
        firstName: "Sarah",
        lastName: "Chen",
        title: "Head of Talent",
        ...overrides,
      }),
    ).toMatchObject({ error: { code: "invalid_sending_identity" }, ok: false });
  });
});

describe("connected inbox readiness", () => {
  const connectedPolicy = { ...policy, inboxDailySendCap: 150 };
  function connected(overrides: Partial<SendingInboxSnapshot> = {}) {
    return inbox({
      origin: "client_connected",
      clientConnectionStatus: "connected",
      lastHealthSyncAt: now,
      warmupEnabled: false,
      slowRampEnabled: false,
      warmupStartedAt: null,
      healthScore: null,
      providerReportedDailyCap: 75,
      ...overrides,
    });
  }

  it("can send immediately without a warmup clock or score", () => {
    const result = evaluateSendingInbox(connected(), connectedPolicy, now);
    expect(result.sendable).toBe(true);
    expect(result.effectiveDailyCap).toBe(75);
    expect(result.gate).toEqual({
      ready: true,
      healthScore: null,
      elapsedHours: null,
      safeToSendAt: null,
      unmet: [],
    });
  });

  it.each([null, 0, -1, 1.5, NaN, Infinity, 32768])(
    "refuses invalid provider cap %s",
    (providerReportedDailyCap) => {
      const result = evaluateSendingInbox(
        connected({ providerReportedDailyCap }),
        connectedPolicy,
        now,
      );
      expect(result.sendable).toBe(false);
      expect(result.effectiveDailyCap).toBe(0);
      expect(result.unusableReason).toBe("provider_capacity_unknown");
    },
  );

  it.each([
    "unknown",
    "connection_error",
    "maintenance",
    "paused",
    "setup_pending",
    "sending_error",
    "soft_bounce_error",
  ])("refuses account health %s", (healthStatus) => {
    expect(
      evaluateSendingInbox(connected({ healthStatus }), connectedPolicy, now)
        .sendable,
    ).toBe(false);
  });

  it.each([null, new Date(NaN)])(
    "requires a recorded provider observation",
    (lastHealthSyncAt) => {
      expect(
        evaluateSendingInbox(
          connected({ lastHealthSyncAt }),
          connectedPolicy,
          now,
        ).sendable,
      ).toBe(false);
    },
  );

  it.each([
    [-30 * 60_000, true],
    [-30 * 60_000 - 1, false],
    [60_000, true],
    [60_000 + 1, false],
  ])("bounds observation age and clock skew (%s ms)", (offset, sendable) => {
    expect(
      evaluateSendingInbox(
        connected({
          lastHealthSyncAt: new Date(now.getTime() + offset),
        }),
        connectedPolicy,
        now,
      ).sendable,
    ).toBe(sendable);
  });

  it.each([null, "disconnecting", "disconnected"] as const)(
    "refuses lifecycle connection status %s",
    (clientConnectionStatus) => {
      expect(
        evaluateSendingInbox(
          connected({ clientConnectionStatus }),
          connectedPolicy,
          now,
        ).sendable,
      ).toBe(false);
    },
  );

  it.each(["not_started", "warming", "paused", "failed", "retired"] as const)(
    "refuses lifecycle status %s",
    (warmupStatus) => {
      expect(
        evaluateSendingInbox(connected({ warmupStatus }), connectedPolicy, now)
          .sendable,
      ).toBe(false);
    },
  );

  it.each(["pending", "mismatch"] as const)(
    "requires verified identity: %s",
    (identityStatus) => {
      expect(
        evaluateSendingInbox(
          connected({ identityStatus }),
          connectedPolicy,
          now,
        ).sendable,
      ).toBe(false);
    },
  );

  it.each(["client_connected", "provisioned"] as const)(
    "refuses a halted %s mailbox even with a ready observation",
    (origin) => {
      const result = evaluateSendingInbox(
        inbox({ origin, haltedAt: now, providerReportedDailyCap: 75 }),
        connectedPolicy,
        now,
      );
      expect(result.sendable).toBe(false);
      expect(result.unusableReason).toBe("halted");
    },
  );

  it("refuses a retired mailbox even if its last observation was ready", () => {
    expect(
      evaluateSendingInbox(connected({ retiredAt: now }), connectedPolicy, now)
        .sendable,
    ).toBe(false);
  });

  it("honors provider and policy ceilings and preserves provisioned capacity", () => {
    expect(
      evaluateSendingInbox(
        connected({ providerReportedDailyCap: 200 }),
        connectedPolicy,
        now,
      ).effectiveDailyCap,
    ).toBe(75);
    expect(
      evaluateSendingInbox(
        connected({ providerReportedDailyCap: 20 }),
        connectedPolicy,
        now,
      ).effectiveDailyCap,
    ).toBe(20);
    expect(
      evaluateSendingInbox(connected(), policy, now).effectiveDailyCap,
    ).toBe(15);
    const ready = [
      evaluateSendingInbox(connected(), connectedPolicy, now),
      evaluateSendingInbox(inbox(), connectedPolicy, now),
    ];
    expect(resolveRoleSendingCapacity(ready, connectedPolicy)).toBe(225);
  });

  it.each([
    null,
    "requested",
    "provisioning",
    "warming",
    "failed",
    "retired",
  ] as const)("can send while the purchased domain is %s", (domainStatus) => {
    const input = {
      campaignStatus: null,
      domainStatus,
      inboxes: [evaluateSendingInbox(connected(), connectedPolicy, now)],
      memberCounts: emptyMemberCounts,
    };
    expect(deriveOutreachSetupState(input)).toBe("ready");
    expect(
      deriveOutreachSetupState({
        ...input,
        memberCounts: { ...emptyMemberCounts, eligible: 1 },
      }),
    ).toBe("published");
  });
});
