import { describe, expect, it } from "vitest";
import { summarizeLinkedInMemberFacts } from "@provena/domain";
import {
  memberFixture,
  membersSnapshot,
  membersNow,
} from "@/test/members-fixture";
import {
  linkedInFacts,
  linkedInRead,
  linkedInSnapshot,
} from "@/test/linkedin-members-fixture";
import { toMembersView } from "./members-view-model";
import { projectLinkedInMembers } from "./linkedin-member-view";
describe("LinkedIn Members view boundary", () => {
  it("does not infer an invitation or queued enrollment from enrichment classification", () => {
    const snapshot = membersSnapshot([
      memberFixture(1, { status: "linkedin_only" }),
    ]);
    const view = toMembersView(
      snapshot,
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    expect(view.rows[0]?.linkedin?.stage).toBe("unavailable");
    expect(view.rows[0]?.linkedin?.lastActivityAt).toBeNull();
  });
  it("keeps original sender/version and queue facts independently of email launch", () => {
    const snapshot = linkedInSnapshot();
    const view = toMembersView(
      snapshot,
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    expect(view.preLaunch).toBe(true);
    expect(view.rows[0]?.linkedin).toMatchObject({
      stage: "queued",
      versionNumber: 1,
      senderFirstName: "Original Manager",
      senderTitle: "Engineering lead",
      lastActivityAt: membersNow.toISOString(),
    });
  });
  it("keeps ordinary email row behavior after an obsolete LinkedIn exclusion", () => {
    const snapshot = membersSnapshot([
      memberFixture(1, { status: "email_eligible" }),
    ]);
    const facts = linkedInFacts({
      baseStatus: "email_eligible",
      enrollment: null,
      admission: { reason: "profile_unavailable", observedAt: membersNow },
    });
    const value = {
      ...linkedInRead(snapshot, [facts]),
      summary: summarizeLinkedInMemberFacts([facts]),
    };
    const baseline = toMembersView(
      snapshot,
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    const actual = toMembersView(
      { ...snapshot, linkedin: { kind: "available", value } },
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    expect(actual.rows).toEqual(baseline.rows);
    expect(actual.linkedinSummary).toMatchObject({
      status: "available",
      summary: { totalMembers: 0 },
    });
  });
  it("retains full-role counts and exact page order without deriving counts from visible rows", () => {
    const rows = Array.from({ length: 51 }, (_, i) =>
      memberFixture(i + 1, { status: "linkedin_only", managedLinkedIn: true }),
    );
    const snapshot = membersSnapshot(rows);
    const page = {
      ...snapshot,
      base: {
        ...snapshot.base,
        rows: [rows[50]!],
        summary: { ...snapshot.base.summary, offset: 50 },
      },
    };
    const facts = linkedInFacts({ membershipId: rows[50]!.membershipId });
    const value = linkedInRead(page, [facts], "queued", 51);
    const view = toMembersView(
      { ...page, linkedin: { kind: "available", value } },
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    expect(view.rows.map((row) => row.id)).toEqual([rows[50]!.membershipId]);
    expect(view.linkedinSummary).toMatchObject({
      status: "available",
      summary: { totalMembers: 51, stageCounts: { queued: 51 } },
    });
  });
  it("fails unavailable on cross-role, duplicate, stale base-state or incoherent aggregate facts", () => {
    const snapshot = linkedInSnapshot();
    if (snapshot.linkedin?.kind !== "available")
      throw new Error("Missing fixture");
    const value = snapshot.linkedin.value;
    for (const malformed of [
      { ...value, roleId: "other-role" },
      { ...value, members: [...value.members, ...value.members] },
      { ...value, members: [linkedInFacts({ baseStatus: "blocked" })] },
      { ...value, summary: { ...value.summary, totalMembers: 2 } },
    ]) {
      const projected = projectLinkedInMembers(
        { ...snapshot, linkedin: { kind: "available", value: malformed } },
        membersNow,
      );
      expect(projected.summary).toEqual({ status: "unavailable" });
      expect(projected.members.get(memberFixture(1).membershipId)?.stage).toBe(
        "unavailable",
      );
    }
  });
  it.each(["completed", "blocked"] as const)(
    "keeps proven LinkedIn identity when %s facts are unavailable",
    (status) => {
      const snapshot = membersSnapshot([
        memberFixture(1, {
          status,
          blockedReason: status === "blocked" ? "email_bounced" : null,
          managedLinkedIn: true,
        }),
      ]);
      const view = toMembersView(
        { ...snapshot, linkedin: { kind: "unavailable" } },
        { outcome: "unavailable" },
        membersNow,
        null,
      );
      expect(view.rows[0]?.managedLinkedIn).toBe(true);
      expect(view.rows[0]?.linkedin?.stage).toBe("unavailable");
      expect(view.linkedinSummary).toEqual({ status: "unavailable" });
    },
  );
  it("rejects a sibling facet assigning managed outreach to an unbound base member", () => {
    const snapshot = linkedInSnapshot();
    const projected = projectLinkedInMembers(
      {
        ...snapshot,
        base: {
          ...snapshot.base,
          rows: snapshot.base.rows.map((row) => ({
            ...row,
            managedLinkedIn: false,
          })),
        },
      },
      membersNow,
    );
    expect(projected.summary).toEqual({ status: "unavailable" });
    expect(projected.members.get(memberFixture(1).membershipId)?.stage).toBe(
      "unavailable",
    );
  });
  it("uses canonical full-role pendingCount rather than final historical stage totals", () => {
    const facts = linkedInFacts();
    if (!facts.enrollment) throw new Error("Missing fixture");
    const stopped = linkedInSnapshot({
      ...facts,
      enrollment: { ...facts.enrollment, status: "stopped" },
    });
    const view = toMembersView(
      stopped,
      { outcome: "unavailable" },
      membersNow,
      null,
    );
    expect(view.pending).toBe(false);
    expect(view.rows[0]?.linkedin?.holds).toContain("stopped");
  });
});
