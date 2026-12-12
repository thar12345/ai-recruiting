import { describe, expect, it } from "vitest";
import {
  isLinkedInMemberRelevant,
  isLinkedInMemberPending,
  summarizeLinkedInMemberFacts,
  projectLinkedInMemberFacts,
  type LinkedInMemberAction,
  type LinkedInMemberFacts,
} from "../src/linkedin-members.ts";

const at = new Date("2026-01-01T12:00:00Z");
const action = (
  patch: Partial<LinkedInMemberAction> = {},
): LinkedInMemberAction => ({
  state: "waiting",
  attemptedAt: null,
  sentAt: null,
  observedAt: null,
  eligibleAt: null,
  ...patch,
});
const enrollment: NonNullable<LinkedInMemberFacts["enrollment"]> = {
  id: "enrollment",
  status: "pending",
  versionId: "version",
  versionNumber: 1,
  senderContext: {
    id: "context",
    firstName: "Historical manager",
    title: "Manager",
  },
  senderAccountId: "account",
  senderAvailable: true,
  healthCheckedAt: at,
  firstEligibleAt: at,
  queueEnteredAt: at,
  request: action(),
  acceptance: action(),
  message: action(),
  conversationId: null,
  repliedAt: null,
  replyActivity: null,
};
function facts(
  patch: Partial<NonNullable<LinkedInMemberFacts["enrollment"]>> = {},
): LinkedInMemberFacts {
  return {
    membershipId: "member",
    baseStatus: "linkedin_only",
    admission: null,
    suppressed: false,
    replyDetected: false,
    roleActive: true,
    roleActivated: true,
    campaignPaused: false,
    enrollment: { ...enrollment, ...patch },
  };
}
describe("LinkedIn Members evidence projection", () => {
  it("keeps linkedin_only without an enrollment distinct from queued provider work", () => {
    expect(
      projectLinkedInMemberFacts({ ...facts(), enrollment: null }).stage,
    ).toBe("not_enrolled");
    expect(projectLinkedInMemberFacts(facts()).stage).toBe("queued");
  });
  it("requires positive request contact while preserving an independent pause", () => {
    expect(
      projectLinkedInMemberFacts(
        facts({ request: action({ state: "confirmed" }) }),
      ).stage,
    ).toBe("unavailable");
    const projected = projectLinkedInMemberFacts(
      facts({
        status: "paused",
        request: action({ state: "confirmed", sentAt: at }),
      }),
    );
    expect(projected.stage).toBe("waiting_acceptance");
    expect(projected.holds).toEqual(["paused"]);
  });
  it("requires observed acceptance and eligibility before promising a queued follow-up", () => {
    expect(
      projectLinkedInMemberFacts(
        facts({
          request: action({ state: "skipped" }),
          acceptance: action({ state: "confirmed", observedAt: at }),
        }),
      ).stage,
    ).toBe("queued");
    const projected = projectLinkedInMemberFacts(
      facts({
        request: action({ state: "skipped" }),
        acceptance: action({ state: "confirmed", observedAt: at }),
        message: action({ state: "ready", eligibleAt: at }),
      }),
    );
    expect(projected.stage).toBe("followup_queued");
    expect(projected.eligibleFrom).toEqual(at);
    expect(
      projectLinkedInMemberFacts(facts({ message: action({ eligibleAt: at }) }))
        .stage,
    ).toBe("unavailable");
  });
  it("does not promote completion or unclassified reply into confirmed LinkedIn contact", () => {
    expect(
      projectLinkedInMemberFacts(facts({ status: "completed_no_response" }))
        .stage,
    ).toBe("unavailable");
    const projected = projectLinkedInMemberFacts({
      ...facts({ status: "replied" }),
      replyDetected: true,
    });
    expect(projected.stage).toBe("queued");
    expect(projected.holds).toContain("reply_detected");
  });
  it("keeps original sender and confirmed message across independent health/suppression holds", () => {
    const projected = projectLinkedInMemberFacts({
      ...facts({
        senderAvailable: false,
        acceptance: action({ state: "confirmed", observedAt: at }),
        message: action({ state: "confirmed", sentAt: at }),
      }),
      suppressed: true,
    });
    expect(projected.stage).toBe("message_sent");
    expect(projected.holds).toEqual(["suppressed", "sender_unavailable"]);
    expect(projected.senderFirstName).toBe("Historical manager");
  });
  it("does not substitute a confirmed state for timestamp or an unrelated conversation", () => {
    expect(
      projectLinkedInMemberFacts(
        facts({ message: action({ state: "confirmed" }) }),
      ).stage,
    ).toBe("unavailable");
    expect(projectLinkedInMemberFacts(facts({ request: null })).stage).toBe(
      "unavailable",
    );
    expect(projectLinkedInMemberFacts(facts({ repliedAt: at })).stage).toBe(
      "unavailable",
    );
    expect(
      projectLinkedInMemberFacts(
        facts({ repliedAt: at, conversationId: "thread" }),
      ).stage,
    ).toBe("replied");
  });
  it("preserves unknown attempts as attention rather than sent evidence", () => {
    const projected = projectLinkedInMemberFacts(
      facts({ request: action({ state: "unknown", attemptedAt: at }) }),
    );
    expect(projected.stage).toBe("queued");
    expect(projected.holds).toContain("attention");
  });
  it.each([
    "not_activated",
    "role_unavailable",
    "review_required",
    "sender_unavailable",
    "enrichment_incomplete",
  ])(
    "retains prerequisite %s as not enrolled rather than an exclusion",
    (reason) => {
      expect(
        projectLinkedInMemberFacts({
          ...facts(),
          enrollment: null,
          admission: { reason, observedAt: at },
        }).stage,
      ).toBe("not_enrolled");
    },
  );
  it("uses canonical per-row intersections for the refresh owner", () => {
    expect(
      isLinkedInMemberPending({
        ...facts(),
        enrollment: null,
        roleActivated: false,
        admission: { reason: "not_activated", observedAt: at },
      }),
    ).toBe(false);
    expect(isLinkedInMemberPending({ ...facts(), enrollment: null })).toBe(
      true,
    );
    expect(
      isLinkedInMemberPending({
        ...facts({
          request: action({ state: "confirmed", sentAt: at }),
          status: "paused",
        }),
        campaignPaused: true,
      }),
    ).toBe(true);
    expect(
      isLinkedInMemberPending({
        ...facts({ request: action({ state: "confirmed", sentAt: at }) }),
        roleActive: false,
      }),
    ).toBe(false);
    expect(isLinkedInMemberPending({ ...facts(), replyDetected: true })).toBe(
      false,
    );
    expect(isLinkedInMemberPending(facts({ status: "stopped" }))).toBe(false);
    expect(
      isLinkedInMemberPending({
        ...facts(),
        enrollment: null,
        admission: { reason: "prior_role_contact", observedAt: at },
      }),
    ).toBe(false);
  });
  it("does not show requested stop as a confirmed stop", () => {
    const f = facts({ status: "stopping" });
    expect(projectLinkedInMemberFacts(f).holds).toContain("stopping");
    expect(projectLinkedInMemberFacts(f).holds).not.toContain("attention");
    expect(projectLinkedInMemberFacts(f).holds).not.toContain("stopped");
    expect(isLinkedInMemberPending(f)).toBe(true);
  });
  it("retains enrollment suppression after a separate current DNC is cleared", () => {
    const projected = projectLinkedInMemberFacts({
      ...facts({ status: "suppressed" }),
      suppressed: false,
    });
    expect(projected.holds).toContain("suppressed");
    expect(
      isLinkedInMemberPending({
        ...facts({ status: "suppressed" }),
        suppressed: false,
      }),
    ).toBe(false);
  });
  it.each(["completed_no_response", "bounced"] as const)(
    "holds contradictory terminal %s without positive message proof",
    (status) => {
      const projected = projectLinkedInMemberFacts(facts({ status }));
      expect(projected.stage).toBe("unavailable");
      expect(projected.holds).toContain("attention");
    },
  );
  it("keeps an independent unknown outcome visible alongside a pending stop", () => {
    const projected = projectLinkedInMemberFacts(
      facts({
        status: "stopping",
        request: action({ state: "unknown", attemptedAt: at }),
      }),
    );
    expect(projected.holds).toContain("stopping");
    expect(projected.holds).toContain("attention");
    expect(projected.holds).not.toContain("stopped");
  });
  it.each(["email_eligible", "enrolled"] as const)(
    "does not assign channel from stale exclusions after becoming %s",
    (baseStatus) => {
      for (const reason of ["profile_unavailable", "concurrent_outreach"]) {
        const f = {
          ...facts(),
          baseStatus,
          enrollment: null,
          admission: { reason, observedAt: at },
        };
        expect(isLinkedInMemberRelevant(f)).toBe(false);
        expect(summarizeLinkedInMemberFacts([f]).totalMembers).toBe(0);
        expect(summarizeLinkedInMemberFacts([f]).pendingCount).toBe(0);
      }
    },
  );
  it("counts stages and independent holds across the whole relevant population", () => {
    const summary = summarizeLinkedInMemberFacts([
      facts({
        status: "paused",
        request: action({ state: "confirmed", sentAt: at }),
      }),
      { ...facts(), baseStatus: "email_eligible", enrollment: null },
      {
        ...facts(),
        enrollment: null,
        admission: { reason: "prior_role_contact", observedAt: at },
      },
    ]);
    expect(summary.totalMembers).toBe(2);
    expect(summary.stageCounts.waiting_acceptance).toBe(1);
    expect(summary.stageCounts.excluded).toBe(1);
    expect(summary.holdCounts.paused).toBe(1);
    expect(
      Object.values(summary.stageCounts).reduce((sum, value) => sum + value, 0),
    ).toBe(2);
  });
  it("does not claim ordinary email refusals as LinkedIn membership", () => {
    const ordinary = {
      ...facts(),
      baseStatus: "email_eligible" as const,
      enrollment: null,
      admission: { reason: "not_activated", observedAt: at },
    };
    expect(isLinkedInMemberRelevant(ordinary)).toBe(false);
    expect(
      isLinkedInMemberRelevant({
        ...ordinary,
        admission: { reason: "prior_role_contact", observedAt: at },
      }),
    ).toBe(false);
    expect(
      projectLinkedInMemberFacts({
        ...ordinary,
        baseStatus: "linkedin_only",
        admission: { reason: "prior_role_contact", observedAt: at },
      }).stage,
    ).toBe("excluded");
  });
});
