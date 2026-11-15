import { describe, expect, it } from "vitest";

import {
  parseSendingMemberFacets,
  parseSendingMemberFacetsQuery,
  parseRoleContactCounts,
  parseRoleContactCountsQuery,
} from "../src/sending-member-facets.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const query = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  campaignId: id(3),
  pageMembershipIds: [id(10)],
};
const facet = {
  outcome: "loaded",
  schemaVersion: 1,
  companyId: id(4),
  roleId: id(5),
  campaignId: id(3),
  observedAt: "2026-09-10T12:00:00.000Z",
  pageMembershipIds: [id(10)],
  members: [
    {
      membershipId: id(10),
      baseStatus: "enrolled",
      campaignPaused: false,
      candidateFirstName: "Casey",
      anyMailboxReleasable: true,
      summary: { baseStatus: "enrolled", bucket: "in_sequence" },
      enrollment: {
        enrollmentId: id(20),
        state: "paused",
        createdAt: "2026-09-09T12:00:00.000Z",
        sendingInboxId: id(30),
        mailboxEmail: "sender@example.com",
        senderFirstName: "Sam",
        senderLastName: "Sender",
        candidateFirstName: "Casey",
        campaignPaused: false,
        mailboxReleasable: true,
        stepPosition: 2,
        stepCount: 3,
        repliedOnOtherRoleTitle: "Platform Engineer",
        reassignedFromEnrollmentId: id(19),
        successorEnrollmentId: null,
        activeHolds: [
          {
            holdId: id(40),
            cause: "mailbox_unusable",
            appliedAt: "2026-09-10T10:00:00.000Z",
          },
        ],
        latestControl: {
          transitionId: id(50),
          kind: "resume",
          cause: "mailbox_unusable",
          state: "ambiguous",
          failureCode: null,
          createdAt: "2026-09-10T11:00:00.000Z",
          settledAt: null,
          actorDisplayName: "Taylor",
        },
        pendingAttribution: true,
        identityConflict: false,
        reply: {
          messageId: id(60),
          matchStatus: "matched",
          triageStatus: "unread",
          receivedAt: "2026-09-10T11:30:00.000Z",
          handoffState: "pending",
        },
        triageOutcome: null as Record<string, unknown> | null,
      },
    },
  ],
  summaryMembers: [
    {
      membershipId: id(10),
      baseStatus: "enrolled",
      summary: { baseStatus: "enrolled", bucket: "in_sequence" },
    },
  ],
  summary: {
    unmatchedReplyCount: 2,
    pendingAttributionCount: 1,
    pendingHandoffCount: 1,
    identityConflictCount: 0,
    notSendingReason: null,
  },
};

describe("Sending member facet boundary", () => {
  it.each([true, false])(
    "parses explicit reply review state (%s)",
    (reviewPending) => {
      const source = structuredClone(facet);
      Object.assign(source.members[0]!.enrollment.activeHolds[0]!, {
        cause: "reply_ownership_ambiguous",
        reviewPending,
      });
      expect(
        parseSendingMemberFacets(source, query)?.members[0]?.enrollment
          ?.activeHolds[0],
      ).toMatchObject({
        cause: { kind: "known", value: "reply_ownership_ambiguous" },
        reviewPending,
      });
    },
  );

  it.each(["false", null, 0])(
    "rejects malformed reply review state (%s)",
    (reviewPending) => {
      const source = structuredClone(facet);
      Object.assign(source.members[0]!.enrollment.activeHolds[0]!, {
        cause: "reply_ownership_ambiguous",
        reviewPending,
      });
      expect(parseSendingMemberFacets(source, query)).toBeNull();
    },
  );

  it("rejects review state on unrelated hold causes", () => {
    const source = structuredClone(facet);
    Object.assign(source.members[0]!.enrollment.activeHolds[0]!, {
      reviewPending: false,
    });
    expect(parseSendingMemberFacets(source, query)).toBeNull();
  });

  it.each([
    null,
    [{ membershipId: id(10), baseStatus: "enrolled", summary: null }],
    [
      {
        membershipId: id(10),
        baseStatus: "completed",
        summary: { baseStatus: "completed", bucket: "replied" },
      },
    ],
    [
      {
        membershipId: id(10),
        baseStatus: "enrolled",
        summary: { baseStatus: "enrolled", bucket: "in_sequence" },
        fullName: "Unexpected personal data",
      },
    ],
    [...facet.summaryMembers, ...facet.summaryMembers],
  ])(
    "refuses malformed or page-inconsistent whole-campaign refinements %#",
    (summaryMembers) => {
      expect(
        parseSendingMemberFacets({ ...facet, summaryMembers }, query),
      ).toBeNull();
    },
  );

  it("retains complete status operands when the personal-detail page is empty", () => {
    expect(
      parseSendingMemberFacets(
        { ...facet, members: [], pageMembershipIds: [] },
        { ...query, pageMembershipIds: [] },
      ),
    ).toMatchObject({ members: [], summaryMembers: facet.summaryMembers });
  });

  it("keeps schema-v1 compatibility while requiring exact delivery evidence on schema-v2", () => {
    expect(
      parseSendingMemberFacets(facet, query)?.members[0]?.clientDelivery,
    ).toBeNull();
    const clientDelivery = {
      submissionId: id(70),
      conversationId: id(80),
      status: "pending",
      holdReason: null,
      errorCode: null,
      companyName: "Example Company",
      postRequestedAt: "2026-09-10T11:30:00.000Z",
      postedAt: "2026-09-10T11:35:00.000Z",
      withdrawnAt: null,
    };
    const current = {
      ...facet,
      schemaVersion: 2,
      members: facet.members.map((row) => ({ ...row, clientDelivery })),
    };
    expect(
      parseSendingMemberFacets(current, query)?.members[0]?.clientDelivery,
    ).toEqual(clientDelivery);
    expect(
      parseSendingMemberFacets({ ...facet, schemaVersion: 2 }, query),
    ).toBeNull();
    expect(
      parseSendingMemberFacets(
        {
          ...current,
          members: current.members.map((row) => ({
            ...row,
            clientDelivery: { ...clientDelivery, conversationId: "untrusted" },
          })),
        },
        query,
      ),
    ).toBeNull();
    expect(
      parseSendingMemberFacets({ ...current, schemaVersion: 1 }, query),
    ).toBeNull();
  });

  it("carries reply classification evidence and rejects malformed values", () => {
    const source = structuredClone(facet);
    Object.assign(source.members[0]!.enrollment.reply, {
      classificationState: "requested",
    });
    expect(
      parseSendingMemberFacets(source, query)?.members[0]?.enrollment?.reply
        ?.classificationState,
    ).toEqual({ kind: "known", value: "requested" });
    Object.assign(source.members[0]!.enrollment.reply, {
      classificationState: 42,
    });
    expect(parseSendingMemberFacets(source, query)).toBeNull();
  });
  it("accepts exact protected page scope only", () => {
    expect(parseSendingMemberFacetsQuery(query)).toEqual(query);
    expect(
      parseSendingMemberFacetsQuery({
        ...query,
        pageMembershipIds: [id(10), id(10)],
      }),
    ).toBeNull();
    expect(
      parseSendingMemberFacetsQuery({ ...query, providerCampaignId: id(99) }),
    ).toBeNull();
  });

  it("parses current enrollment controls, holds and pending truth", () => {
    const parsed = parseSendingMemberFacets(facet, query);
    expect(parsed).toMatchObject({
      campaignId: id(3),
      summary: {
        unmatchedReplyCount: 2,
        pendingAttributionCount: 1,
        pendingHandoffCount: 1,
      },
      members: [
        {
          membershipId: id(10),
          enrollment: {
            state: { kind: "known", value: "paused" },
            activeHolds: [
              {
                cause: { kind: "known", value: "mailbox_unusable" },
              },
            ],
            latestControl: {
              state: { kind: "known", value: "ambiguous" },
            },
            pendingAttribution: true,
            reply: {
              handoffState: { kind: "known", value: "pending" },
            },
          },
        },
      ],
    });
    expect(Object.isFrozen(parsed)).toBe(true);
  });

  it.each(["all_mailboxes_halted", "provider_disconnected"] as const)(
    "parses the persisted whole-Role Not sending reason %s",
    (notSendingReason) => {
      expect(
        parseSendingMemberFacets(
          { ...facet, summary: { ...facet.summary, notSendingReason } },
          query,
        )?.summary.notSendingReason,
      ).toBe(notSendingReason);
    },
  );

  it("preserves future stored states as explicit unknowns", () => {
    const future = structuredClone(facet);
    future.members[0]!.enrollment!.state = "provider_delayed";
    future.members[0]!.enrollment!.activeHolds[0]!.cause = "future_hold";
    const parsed = parseSendingMemberFacets(future, query);
    expect(parsed?.members[0]?.enrollment).toMatchObject({
      state: { kind: "unknown", raw: "provider_delayed" },
      activeHolds: [{ cause: { kind: "unknown", raw: "future_hold" } }],
    });
  });

  it("parses the Triage outcome of the enrollment's thread", () => {
    const declined = structuredClone(facet);
    declined.members[0]!.enrollment!.triageOutcome = {
      outcome: "declined",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: "too_senior",
      reasonSource: "chip",
    };
    expect(
      parseSendingMemberFacets(declined, query)?.members[0]?.enrollment
        ?.triageOutcome,
    ).toEqual({
      outcome: { kind: "known", value: "declined" },
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: "too_senior",
      reasonSource: { kind: "known", value: "chip" },
    });

    const future = structuredClone(facet);
    future.members[0]!.enrollment!.triageOutcome = {
      outcome: "withdrawn",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: null,
      reasonSource: null,
    };
    expect(
      parseSendingMemberFacets(future, query)?.members[0]?.enrollment
        ?.triageOutcome,
    ).toEqual({
      outcome: { kind: "unknown", raw: "withdrawn" },
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: null,
      reasonSource: null,
    });
  });

  it.each([
    {
      outcome: "submitted",
      handledAt: "later",
      reasonSummary: null,
      reasonSource: null,
    },
    {
      outcome: "declined",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: "too_senior",
      reasonSource: null,
    },
    {
      outcome: "declined",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: "",
      reasonSource: "text",
    },
    {
      outcome: "",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: null,
      reasonSource: null,
    },
    {
      outcome: "submitted",
      handledAt: "2026-09-10T12:00:00.000Z",
      reasonSummary: null,
      reasonSource: null,
      closedBy: "Taylor",
    },
  ])("fails closed on a malformed Triage outcome %#", (triageOutcome) => {
    const malformed = structuredClone(facet);
    malformed.members[0]!.enrollment!.triageOutcome = triageOutcome;
    expect(parseSendingMemberFacets(malformed, query)).toBeNull();
  });

  it("parses confirmed-send Role counts without accepting export-shaped extras", () => {
    const countQuery = {
      actorMemberId: id(1),
      actorAuthUserId: id(2),
      roleId: id(5),
    };
    expect(parseRoleContactCountsQuery(countQuery)).toEqual(countQuery);
    expect(
      parseRoleContactCounts(
        {
          outcome: "loaded",
          roleId: id(5),
          contactedCount: 3,
          inSequenceCount: 2,
        },
        countQuery,
      ),
    ).toEqual({ roleId: id(5), contactedCount: 3, inSequenceCount: 2 });
    expect(
      parseRoleContactCounts(
        {
          outcome: "loaded",
          roleId: id(5),
          contactedCount: 3,
          inSequenceCount: 2,
          exportedCount: 10,
        },
        countQuery,
      ),
    ).toBeNull();
  });

  it.each([
    { ...facet, campaignId: id(99) },
    { ...facet, pageMembershipIds: [] },
    { ...facet, privateClaimToken: id(90) },
    {
      ...facet,
      members: [facet.members[0], facet.members[0]],
    },
    {
      ...facet,
      summary: { ...facet.summary, notSendingReason: "page_inferred" },
    },
    {
      ...facet,
      members: [
        {
          ...facet.members[0],
          enrollment: {
            ...facet.members[0]!.enrollment,
            reply: {
              ...facet.members[0]!.enrollment!.reply,
              handoffState: "",
            },
          },
        },
      ],
    },
  ])("fails closed on malformed or foreign payload %#", (value) => {
    expect(parseSendingMemberFacets(value, query)).toBeNull();
  });
});
