import { describe, expect, it, vi } from "vitest";
import {
  summarizeLinkedInMemberFacts,
  type LinkedInMemberFacts,
} from "@provena/domain";
import { createLinkedInMembersRepository } from "../src/linkedin-members-repository.ts";
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const command = { roleId: id(3), membershipIds: [id(5)] };
const fact: LinkedInMemberFacts = {
  membershipId: id(5),
  baseStatus: "linkedin_only",
  admission: null,
  suppressed: false,
  replyDetected: false,
  roleActive: true,
  roleActivated: true,
  campaignPaused: false,
  enrollment: null,
};
function response() {
  return {
    outcome: "loaded",
    companyId: id(4),
    roleId: id(3),
    observedAt: "2026-01-01T12:00:00Z",
    members: [fact],
    summary: summarizeLinkedInMemberFacts([fact]),
  };
}
function setup(result: unknown = response()) {
  const execute = vi.fn<
    (
      sql: TemplateStringsArray,
      ...values: readonly unknown[]
    ) => Promise<unknown>
  >(async () => [{ result }]);
  return {
    execute,
    port: createLinkedInMembersRepository(execute, () => new Error("opaque")),
  };
}
describe("scoped LinkedIn Members facts", () => {
  it("parses complete page facts and independent full-role counts", async () => {
    const s = setup();
    const result = await s.port.loadLinkedInMemberFacts(actor, command);
    expect(result).toMatchObject({
      outcome: "loaded",
      value: {
        members: [{ membershipId: id(5), enrollment: null }],
        summary: { totalMembers: 1, stageCounts: { not_enrolled: 1 } },
      },
    });
    expect(s.execute.mock.calls[0]?.slice(1)).toEqual([
      id(1),
      id(2),
      id(3),
      [id(5)],
    ]);
  });
  it("preserves full-role aggregates for an empty or later page", async () => {
    const s = setup({ ...response(), members: [] });
    expect(
      await s.port.loadLinkedInMemberFacts(actor, {
        ...command,
        membershipIds: [],
      }),
    ).toMatchObject({
      outcome: "loaded",
      value: { members: [], summary: { totalMembers: 1 } },
    });
  });
  it.each(["actor_forbidden", "not_found", "invalid_request"])(
    "returns closed refusal %s",
    async (outcome) => {
      expect(
        await setup({ outcome }).port.loadLinkedInMemberFacts(actor, command),
      ).toEqual({ outcome });
    },
  );
  it("refuses duplicate and oversized pages before querying", async () => {
    const s = setup();
    for (const membershipIds of [
      [id(5), id(5)],
      Array.from({ length: 101 }, (_, n) => id(n + 100)),
    ])
      expect(
        await s.port.loadLinkedInMemberFacts(actor, {
          ...command,
          membershipIds,
        }),
      ).toEqual({ outcome: "invalid_request" });
    expect(s.execute).not.toHaveBeenCalled();
  });
  it.each([
    { ...response(), roleId: id(99) },
    { ...response(), members: [] },
    { ...response(), members: [{ ...fact, membershipId: id(6) }] },
    { ...response(), members: [{ ...fact, privateBody: "unrequested" }] },
    { ...response(), summary: { ...response().summary, totalMembers: 0 } },
    { ...response(), members: [{ ...fact, baseStatus: "invented" }] },
  ])("rejects inconsistent scope, membership or aggregates", async (value) => {
    await expect(
      setup(value).port.loadLinkedInMemberFacts(actor, command),
    ).rejects.toThrow("opaque");
  });
  describe("LinkedIn reply activity", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute));
    const action = (sentAt: Date | null, observedAt: Date | null = null) => ({
      state: "confirmed" as const,
      attemptedAt: sentAt,
      sentAt,
      observedAt,
      eligibleAt: null,
    });
    const replied: LinkedInMemberFacts = {
      ...fact,
      replyDetected: false,
      enrollment: {
        id: id(7),
        status: "replied",
        versionId: id(8),
        versionNumber: 1,
        senderContext: { id: id(9), firstName: "Ana", title: null },
        senderAccountId: id(10),
        senderAvailable: true,
        healthCheckedAt: at(0),
        firstEligibleAt: at(0),
        queueEnteredAt: at(0),
        request: action(at(1)),
        acceptance: { ...action(null, at(2)), attemptedAt: null },
        message: action(at(3)),
        conversationId: id(11),
        repliedAt: at(4),
        replyActivity: { lastRepliedAt: at(9), count: 3 },
      },
    };
    const repliedResponse = (enrollment: unknown) => ({
      ...response(),
      members: [{ ...replied, enrollment }],
      summary: summarizeLinkedInMemberFacts([replied]),
    });

    it("parses the earliest reply and the activity over every reply", async () => {
      const result = await setup(
        repliedResponse(replied.enrollment),
      ).port.loadLinkedInMemberFacts(actor, command);
      expect(result).toMatchObject({
        outcome: "loaded",
        value: {
          members: [
            {
              enrollment: {
                conversationId: id(11),
                repliedAt: at(4),
                replyActivity: { lastRepliedAt: at(9), count: 3 },
              },
            },
          ],
          summary: { stageCounts: { replied: 1 } },
        },
      });
    });

    it.each([
      ["activity without a reply", { conversationId: null, repliedAt: null }],
      ["a reply without activity", { replyActivity: null }],
      [
        "activity older than the first reply",
        { replyActivity: { lastRepliedAt: at(3), count: 1 } },
      ],
      ["an empty count", { replyActivity: { lastRepliedAt: at(9), count: 0 } }],
      [
        "an unrequested key",
        { replyActivity: { lastRepliedAt: at(9), count: 1, body: "x" } },
      ],
    ])("refuses %s", async (_name, patch) => {
      await expect(
        setup(
          repliedResponse({ ...replied.enrollment, ...patch }),
        ).port.loadLinkedInMemberFacts(actor, command),
      ).rejects.toThrow("opaque");
    });
  });
  it("sanitizes a database failure without serializing its cause", async () => {
    const s = setup();
    s.execute.mockRejectedValue(new Error("private upstream row"));
    try {
      await s.port.loadLinkedInMemberFacts(actor, command);
      expect.fail("expected rejection");
    } catch (error) {
      expect(error).toEqual(new Error("opaque"));
      expect(error).not.toHaveProperty("cause");
    }
  });
});
