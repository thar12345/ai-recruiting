import type {
  CampaignMembersSnapshot,
  LinkedInMemberFactsRead,
} from "@provena/application";
import {
  isLinkedInMemberRelevant,
  isLinkedInMemberPending,
  projectLinkedInMemberFacts,
  linkedInMemberStages,
  linkedInMemberHolds,
} from "@provena/domain";
import type {
  LinkedInMemberProjection,
  LinkedInMemberFacts,
  SendingEnrollmentStatus,
} from "@provena/domain";
export type LinkedInMemberView = Omit<
  LinkedInMemberProjection,
  "lastActivityAt" | "eligibleFrom"
> &
  Readonly<{
    lastActivityAt: string | null;
    eligibleFrom: string | null;
    observedAt: string;
    accountCheckedAt: string | null;
    control?: Readonly<{
      enrollmentId: string;
      status: SendingEnrollmentStatus;
    }>;
    /**
     * Present only on a Replied member: the Role conversation the first
     * attributed reply opened, and how many replies it has had since.
     */
    reply?: Readonly<{
      conversationId: string;
      count: number;
      lastRepliedAt: string;
    }>;
  }>;
export function linkedInMemberView(
  projection: LinkedInMemberProjection,
  facts: LinkedInMemberFacts,
  observedAt: Date,
): LinkedInMemberView {
  return {
    ...projection,
    lastActivityAt: projection.lastActivityAt?.toISOString() ?? null,
    eligibleFrom: projection.eligibleFrom?.toISOString() ?? null,
    observedAt: observedAt.toISOString(),
    accountCheckedAt: facts.enrollment?.healthCheckedAt.toISOString() ?? null,
    ...(facts.enrollment
      ? {
          control: {
            enrollmentId: facts.enrollment.id,
            status: facts.enrollment.status,
          },
        }
      : {}),
    ...(projection.stage === "replied" &&
    facts.enrollment?.conversationId &&
    facts.enrollment.replyActivity
      ? {
          reply: {
            conversationId: facts.enrollment.conversationId,
            count: facts.enrollment.replyActivity.count,
            lastRepliedAt:
              facts.enrollment.replyActivity.lastRepliedAt.toISOString(),
          },
        }
      : {}),
  };
}
export function unavailableLinkedInMemberView(
  observedAt: Date,
): LinkedInMemberView {
  return {
    stage: "unavailable",
    holds: [],
    reason: null,
    versionNumber: null,
    senderFirstName: null,
    senderTitle: null,
    lastActivityAt: null,
    eligibleFrom: null,
    observedAt: observedAt.toISOString(),
    accountCheckedAt: null,
  };
}

export type LinkedInMembersSummaryView =
  | Readonly<{
      status: "available";
      summary: LinkedInMemberFactsRead["summary"];
    }>
  | Readonly<{ status: "unavailable" }>;
export function projectLinkedInMembers(
  snapshot: CampaignMembersSnapshot,
  now: Date,
): Readonly<{
  members: ReadonlyMap<string, LinkedInMemberView>;
  summary: LinkedInMembersSummaryView | null;
}> {
  const unavailable = () => ({
    members: new Map(
      snapshot.base.rows
        .filter(
          (row) =>
            row.status === "linkedin_only" || row.managedLinkedIn === true,
        )
        .map((row) => [row.membershipId, unavailableLinkedInMemberView(now)]),
    ),
    summary:
      snapshot.linkedin !== undefined ||
      snapshot.base.summary.statusCounts.linkedin_only > 0 ||
      snapshot.base.rows.some((row) => row.managedLinkedIn)
        ? { status: "unavailable" as const }
        : null,
  });
  const facet = snapshot.linkedin;
  if (!facet || facet.kind !== "available") return unavailable();
  try {
    const value = facet.value;
    const base = new Map(
      snapshot.base.rows.map((row) => [row.membershipId, row]),
    );
    if (
      value.companyId !== snapshot.base.companyId ||
      value.roleId !== snapshot.base.roleId ||
      !(value.observedAt instanceof Date) ||
      !Number.isFinite(value.observedAt.getTime()) ||
      value.members.length !== base.size ||
      new Set(value.members.map((row) => row.membershipId)).size !==
        base.size ||
      value.members.some(
        (row) =>
          base.get(row.membershipId)?.status !== row.baseStatus ||
          base.get(row.membershipId)?.managedLinkedIn !==
            (row.enrollment !== null),
      )
    )
      return unavailable();
    const counts = linkedInMemberStages.map(
      (stage) => value.summary.stageCounts[stage],
    );
    if (
      !Number.isSafeInteger(value.summary.totalMembers) ||
      value.summary.totalMembers < 0 ||
      !Number.isSafeInteger(value.summary.pendingCount) ||
      value.summary.pendingCount < 0 ||
      value.summary.pendingCount > value.summary.totalMembers ||
      value.summary.totalMembers > snapshot.base.summary.totalMembers ||
      counts.some((count) => !Number.isSafeInteger(count) || count < 0) ||
      counts.reduce((a, b) => a + b, 0) !== value.summary.totalMembers ||
      linkedInMemberHolds.some(
        (hold) =>
          !Number.isSafeInteger(value.summary.holdCounts[hold]) ||
          value.summary.holdCounts[hold] < 0 ||
          value.summary.holdCounts[hold] > value.summary.totalMembers,
      )
    )
      return unavailable();
    const members = new Map(
      value.members
        .filter(isLinkedInMemberRelevant)
        .map((facts) => [
          facts.membershipId,
          linkedInMemberView(
            projectLinkedInMemberFacts(facts),
            facts,
            value.observedAt,
          ),
        ]),
    );
    if (
      members.size > value.summary.totalMembers ||
      value.members.filter(isLinkedInMemberPending).length >
        value.summary.pendingCount ||
      linkedInMemberStages.some(
        (stage) =>
          [...members.values()].filter((member) => member.stage === stage)
            .length > value.summary.stageCounts[stage],
      ) ||
      linkedInMemberHolds.some(
        (hold) =>
          [...members.values()].filter((member) => member.holds.includes(hold))
            .length > value.summary.holdCounts[hold],
      )
    )
      return unavailable();
    return {
      members,
      summary: { status: "available", summary: value.summary },
    };
  } catch {
    return unavailable();
  }
}
