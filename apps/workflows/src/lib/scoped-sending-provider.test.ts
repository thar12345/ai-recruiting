import { createHash } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import type {
  SendingCampaignPort,
  ProviderCallContext,
  SendingLeadSnapshot,
  ProviderCampaignSerialization,
} from "@provena/application";
import {
  bindScopedSendingProvider,
  type ScopedProviderScope,
  type ScopedProviderScopeStore,
} from "./scoped-sending-provider";
const sequences: ProviderCampaignSerialization["sequences"] = [
  {
    steps: [0, 1, 2].map((position) => ({
      type: "email" as const,
      delay: position === 2 ? 0 : 1,
      delay_unit: "days" as const,
      variants: [
        { subject: position === 0 ? "Synthetic" : "", body: "<p>Test</p>" },
      ] as const,
    })),
  },
];
const scope: Extract<ScopedProviderScope, { outcome: "ready" }> = {
  outcome: "ready",
  grantId: "grant",
  campaignId: "campaign",
  providerCampaignId: "provider",
  sendingInboxId: "inbox",
  providerConnectionId: "connection",
  sourceVersionId: "version",
  payloadSha256: createHash("sha256")
    .update(JSON.stringify(sequences))
    .digest("hex"),
  externalCampaignId: "external",
  mailboxEmail: "sender@example.test",
  members: [
    {
      campaignMembershipId: "member",
      contactMethodId: "contact",
      contactValue: "recipient@example.test",
      enrollmentId: "enrollment",
      externalLeadId: "lead",
    },
  ],
};
const lead: SendingLeadSnapshot = {
  id: "lead",
  campaignId: "external",
  email: "recipient@example.test",
  enrollmentId: "enrollment",
  rawStatus: 1,
  status: "active",
  replyCount: 0,
  interestStatus: null,
  lastStep: null,
};
const context: ProviderCallContext = {
  providerConnectionId: "connection",
  idempotencyKey: "effect",
  correlationId: "correlation",
  reconciliationTag: "tag",
  deadline: new Date(2000),
};
function h() {
  let now = 1000;
  const provider = {
    readCampaign: vi.fn(async () => ({
      outcome: "accepted",
      value: {
        id: "external",
        name: "provena:campaign:inbox",
        mailboxEmails: [scope.mailboxEmail],
        evergreen: false,
        sequences,
      },
    })),
    listCampaignSubsequences: vi.fn(async () => ({
      outcome: "accepted",
      value: { items: [], nextCursor: null, pagination: "exhausted" },
    })),
    listCampaignLeads: vi.fn(async () => ({
      outcome: "accepted",
      value: { items: [lead], nextCursor: null, pagination: "exhausted" },
    })),
    activateCampaign: vi.fn(async () => ({
      outcome: "accepted",
      value: { id: "external" },
    })),
    resumeLead: vi.fn(),
  } as unknown as SendingCampaignPort;
  const store = {
    loadScopedSendingProviderScope: vi.fn<
      ScopedProviderScopeStore["loadScopedSendingProviderScope"]
    >(async () => scope),
    recordScopedSendingFailure: vi.fn(async () => "recorded" as const),
  };
  return {
    provider,
    store,
    advance: () => {
      now = 2000;
    },
    bound: bindScopedSendingProvider(provider, {
      grantId: "grant",
      providerCredentialSha256: "digest",
      store,
      now: () => now,
    }),
  };
}
describe("scoped activation inventory", () => {
  it("requires full exact owned inventory then activates once", async () => {
    const t = h();
    await expect(
      t.bound.activateCampaign("external", context),
    ).resolves.toMatchObject({ outcome: "accepted" });
    expect(t.provider.activateCampaign).toHaveBeenCalledTimes(1);
  });
  it.each([4, 5])("admits at most four scoped contacts (%s)", async (count) => {
    const t = h();
    const members = [
      scope.members[0]!,
      ...Array.from({ length: count - 1 }, (_, i) => ({
        campaignMembershipId: `member-${i}`,
        contactMethodId: `contact-${i}`,
        contactValue: `recipient-${i}@example.test`,
        enrollmentId: null,
        externalLeadId: null,
      })),
    ];
    t.store.loadScopedSendingProviderScope.mockResolvedValue({
      ...scope,
      members,
    });
    const result = await t.bound.activateCampaign("external", context);
    expect(result.outcome).toBe(count === 4 ? "accepted" : "not_dispatched");
    expect(t.provider.activateCampaign).toHaveBeenCalledTimes(
      count === 4 ? 1 : 0,
    );
  });
  it.each([undefined, null, true])(
    "refuses evergreen %s without guessing false",
    async (evergreen) => {
      const t = h();
      vi.mocked(t.provider.readCampaign).mockResolvedValue({
        outcome: "accepted",
        value: {
          id: "external",
          name: "provena:campaign:inbox",
          mailboxEmails: [scope.mailboxEmail],
          evergreen,
        },
      } as never);
      expect(
        (await t.bound.activateCampaign("external", context)).outcome,
      ).toBe("not_dispatched");
      expect(t.provider.activateCampaign).not.toHaveBeenCalled();
    },
  );
  it("refuses a child sequence before activating", async () => {
    const t = h();
    vi.mocked(t.provider.listCampaignSubsequences!).mockResolvedValue({
      outcome: "accepted",
      value: {
        items: [{ id: "child", parentCampaignId: "external" }],
        nextCursor: null,
        pagination: "exhausted",
      },
    });
    await t.bound.activateCampaign("external", context);
    expect(t.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it.each([
    { ...lead, id: "other" },
    { ...lead, email: "other@example.test" },
    { ...lead, enrollmentId: "other" },
    { ...lead, campaignId: "other" },
  ])("refuses changed lead binding", async (changed) => {
    const t = h();
    vi.mocked(t.provider.listCampaignLeads!).mockResolvedValue({
      outcome: "accepted",
      value: { items: [changed], nextCursor: null, pagination: "exhausted" },
    });
    await t.bound.activateCampaign("external", context);
    expect(t.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("does not treat incomplete pages as empty or retry failed reads", async () => {
    const t = h();
    vi.mocked(t.provider.listCampaignLeads!).mockResolvedValue({
      outcome: "rejected",
      kind: "rate_limited",
      retryable: true,
      errorCode: "limited",
    });
    await t.bound.activateCampaign("external", context);
    expect(t.provider.listCampaignLeads).toHaveBeenCalledTimes(1);
    expect(t.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("rechecks deadline after inventory await", async () => {
    const t = h();
    vi.mocked(t.provider.listCampaignLeads!).mockImplementation(async () => {
      t.advance();
      return {
        outcome: "accepted",
        value: { items: [lead], nextCursor: null, pagination: "exhausted" },
      };
    });
    await t.bound.activateCampaign("external", context);
    expect(t.provider.activateCampaign).not.toHaveBeenCalled();
  });
  it("never dispatches individual resume", async () => {
    const t = h();
    await expect(
      t.bound.resumeLead(
        { campaignId: "external", email: scope.members[0]!.contactValue },
        context,
      ),
    ).resolves.toMatchObject({ outcome: "not_dispatched" });
    expect(t.provider.resumeLead).not.toHaveBeenCalled();
  });
});

it("refuses revoked or changed protected scope after provider inventory waits", async () => {
  const changes: ScopedProviderScope[] = [
    { outcome: "unavailable" },
    { ...scope, payloadSha256: "b".repeat(64) },
    {
      ...scope,
      members: [{ ...scope.members[0]!, contactValue: "changed@example.test" }],
    },
  ];
  for (const changed of changes) {
    const t = h();
    t.store.loadScopedSendingProviderScope
      .mockResolvedValueOnce(scope)
      .mockResolvedValueOnce(changed);
    await expect(
      t.bound.activateCampaign("external", context),
    ).resolves.toMatchObject({ outcome: "not_dispatched" });
    expect(t.provider.activateCampaign).not.toHaveBeenCalled();
  }
});

it("records immediate durable cleanup for unsafe owned inventory without reporting pause", async () => {
  const t = h();
  vi.mocked(t.provider.listCampaignLeads!).mockResolvedValue({
    outcome: "accepted",
    value: {
      items: [{ ...lead, email: "outsider@example.test" }],
      nextCursor: null,
      pagination: "exhausted",
    },
  });
  await expect(
    t.bound.activateCampaign("external", context),
  ).resolves.toMatchObject({ outcome: "not_dispatched" });
  expect(t.store.recordScopedSendingFailure).toHaveBeenCalledExactlyOnceWith({
    grantId: "grant",
    providerCredentialSha256: "digest",
    correlationId: context.correlationId,
  });
  expect(t.provider.activateCampaign).not.toHaveBeenCalled();
});

it("refuses changed provider copy even when all identities still match", async () => {
  const t = h();
  const read = await t.provider.readCampaign("external", context);
  if (read.outcome !== "accepted") throw new Error("fixture");
  vi.mocked(t.provider.readCampaign).mockResolvedValue({
    outcome: "accepted",
    value: { ...read.value, sequences: [{ steps: [] }] } as never,
  });
  await expect(
    t.bound.activateCampaign("external", context),
  ).resolves.toMatchObject({ outcome: "not_dispatched" });
  expect(t.store.recordScopedSendingFailure).toHaveBeenCalledTimes(1);
  expect(t.provider.activateCampaign).not.toHaveBeenCalled();
});

describe("scoped add transport boundary", () => {
  const request = {
    campaignId: "external",
    leads: [
      {
        enrollmentId: "enrollment",
        email: "recipient@example.test",
        firstName: "Synthetic",
        lastName: null,
      },
    ],
  };
  const pending: typeof scope = {
    ...scope,
    members: [{ ...scope.members[0]!, externalLeadId: null }],
  };

  it("dispatches once when the marked add retains its exact live scope", async () => {
    const t = h();
    t.store.loadScopedSendingProviderScope.mockResolvedValue(pending);
    const transport = vi.fn();
    t.provider.addLeads = vi.fn<SendingCampaignPort["addLeads"]>(
      async (_request, _context, boundary) => {
        const marked = await boundary();
        if (marked.outcome === "not_started")
          return { outcome: "not_dispatched", reasonCode: marked.reasonCode };
        transport();
        return {
          outcome: "accepted",
          value: { requested: 1, uploaded: 1, skipped: 0, created: [] },
        };
      },
    );
    const boundary = vi.fn(async () => ({ outcome: "marked" as const }));
    await expect(
      t.bound.addLeads(request, context, boundary),
    ).resolves.toMatchObject({
      outcome: "accepted",
    });
    expect(boundary).toHaveBeenCalledTimes(1);
    expect(t.store.loadScopedSendingProviderScope).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(["revoked", "changed", "expired"] as const)(
    "refuses %s scope after the durable dispatch marker awaited",
    async (change) => {
      const t = h();
      const transport = vi.fn();
      t.store.loadScopedSendingProviderScope.mockResolvedValue(pending);
      t.provider.addLeads = vi.fn<SendingCampaignPort["addLeads"]>(
        async (_request, _context, boundary) => {
          const result = await boundary!();
          if (result.outcome === "not_started")
            return { outcome: "not_dispatched", reasonCode: result.reasonCode };
          transport();
          return {
            outcome: "accepted",
            value: { requested: 1, uploaded: 1, skipped: 0, created: [] },
          };
        },
      );
      const boundary = vi.fn(async () => {
        if (change === "expired") t.advance();
        else
          t.store.loadScopedSendingProviderScope.mockResolvedValue(
            change === "revoked"
              ? { outcome: "unavailable" }
              : {
                  ...pending,
                  members: [
                    {
                      ...pending.members[0]!,
                      contactValue: "changed@example.test",
                    },
                  ],
                },
          );
        return { outcome: "marked" as const };
      });
      await expect(
        t.bound.addLeads(request, context, boundary),
      ).resolves.toMatchObject({ outcome: "not_dispatched" });
      expect(boundary).toHaveBeenCalledTimes(1);
      expect(transport).not.toHaveBeenCalled();
    },
  );
});

it("records no safe outcome when durable failure capture is unavailable", async () => {
  const t = h();
  vi.mocked(t.provider.listCampaignSubsequences!).mockResolvedValue({
    outcome: "accepted",
    value: {
      items: [{ id: "child", parentCampaignId: "external" }],
      nextCursor: null,
      pagination: "exhausted",
    },
  });
  t.store.recordScopedSendingFailure.mockRejectedValue(
    new Error("database unavailable"),
  );
  await expect(t.bound.activateCampaign("external", context)).rejects.toThrow(
    "database unavailable",
  );
  expect(t.provider.activateCampaign).not.toHaveBeenCalled();
});

it("bounds a non-exhausting inventory at three pages without activating", async () => {
  const t = h();
  let page = 0;
  vi.mocked(t.provider.listCampaignSubsequences!).mockImplementation(
    async () => ({
      outcome: "accepted",
      value: { items: [], nextCursor: `page-${++page}`, pagination: "more" },
    }),
  );
  await expect(
    t.bound.activateCampaign("external", context),
  ).resolves.toMatchObject({ outcome: "not_dispatched" });
  expect(t.provider.listCampaignSubsequences).toHaveBeenCalledTimes(3);
  expect(t.provider.listCampaignLeads).not.toHaveBeenCalled();
  expect(t.store.recordScopedSendingFailure).toHaveBeenCalledTimes(1);
  expect(t.provider.activateCampaign).not.toHaveBeenCalled();
});

it("refuses repeated inventory rows instead of treating them as complete", async () => {
  const t = h();
  vi.mocked(t.provider.listCampaignLeads!).mockResolvedValueOnce({
    outcome: "accepted",
    value: { items: [lead], nextCursor: "next", pagination: "more" },
  });
  await expect(
    t.bound.activateCampaign("external", context),
  ).resolves.toMatchObject({ outcome: "not_dispatched" });
  expect(t.provider.listCampaignLeads).toHaveBeenCalledTimes(2);
  expect(t.provider.activateCampaign).not.toHaveBeenCalled();
});

it("checks the actual update payload rather than trusting its declared digest", async () => {
  const t = h();
  t.provider.updateCampaignSequence = vi.fn();
  const copy: ProviderCampaignSerialization = {
    serializerVersion: "sending-copy-v1",
    sourceVersionId: scope.sourceVersionId,
    payloadSha256: scope.payloadSha256,
    senderSnapshot: {
      inboxId: scope.sendingInboxId,
      firstName: "Synthetic",
      lastName: "Sender",
      title: "Recruiter",
      companyName: "Example",
    },
    roleTitle: "Engineer",
    sourceSteps: [0, 1, 2].map((position) => ({
      sourceStepId: `step-${position}`,
      position: position + 1,
      dayOffset: position,
    })),
    sequences: [
      {
        steps: sequences[0].steps.map((step) => ({
          ...step,
          variants: [{ subject: "Changed", body: "<p>Unapproved copy</p>" }],
        })),
      },
    ],
  };
  await expect(
    t.bound.updateCampaignSequence({ campaignId: "external", copy }, context),
  ).resolves.toMatchObject({ outcome: "not_dispatched" });
  expect(t.provider.updateCampaignSequence).not.toHaveBeenCalled();
});
