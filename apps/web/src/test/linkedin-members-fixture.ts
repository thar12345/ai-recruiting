import type {
  LinkedInMemberFacts,
  LinkedInMemberAction,
  LinkedInMemberStage,
  LinkedInMemberHold,
} from "@provena/domain";
import {
  linkedInMemberStages,
  linkedInMemberHolds,
  summarizeLinkedInMemberFacts,
} from "@provena/domain";
import type {
  CampaignMembersSnapshot,
  LinkedInMemberFactsRead,
} from "@provena/application";
import { memberFixture, membersSnapshot, membersNow } from "./members-fixture";
export function linkedInAction(
  overrides: Partial<LinkedInMemberAction> = {},
): LinkedInMemberAction {
  return {
    state: "waiting",
    attemptedAt: null,
    sentAt: null,
    observedAt: null,
    eligibleAt: null,
    ...overrides,
  };
}
export function linkedInFacts(
  overrides: Partial<LinkedInMemberFacts> = {},
): LinkedInMemberFacts {
  return {
    membershipId: memberFixture(1).membershipId,
    baseStatus: "linkedin_only",
    admission: null,
    suppressed: false,
    replyDetected: false,
    roleActive: true,
    roleActivated: true,
    campaignPaused: false,
    enrollment: {
      id: "00000000-0000-4000-8000-000000000101",
      status: "pending",
      versionId: "00000000-0000-4000-8000-000000000102",
      versionNumber: 1,
      senderContext: {
        id: "00000000-0000-4000-8000-000000000103",
        firstName: "Original Manager",
        title: "Engineering lead",
      },
      senderAccountId: "00000000-0000-4000-8000-000000000104",
      senderAvailable: true,
      healthCheckedAt: membersNow,
      firstEligibleAt: membersNow,
      queueEnteredAt: membersNow,
      request: linkedInAction({ state: "ready" }),
      acceptance: linkedInAction(),
      message: linkedInAction(),
      conversationId: null,
      repliedAt: null,
      replyActivity: null,
    },
    ...overrides,
  };
}
export function linkedInRead(
  snapshot: CampaignMembersSnapshot,
  facts: readonly LinkedInMemberFacts[],
  stage: LinkedInMemberStage = "queued",
  total = facts.length,
): LinkedInMemberFactsRead {
  const stageCounts: Record<LinkedInMemberStage, number> = {
    not_enrolled: 0,
    excluded: 0,
    queued: 0,
    waiting_acceptance: 0,
    followup_queued: 0,
    message_sent: 0,
    replied: 0,
    unavailable: 0,
  };
  const holdCounts: Record<LinkedInMemberHold, number> = {
    paused: 0,
    stopped: 0,
    stopping: 0,
    suppressed: 0,
    reply_detected: 0,
    sender_unavailable: 0,
    role_inactive: 0,
    attention: 0,
  };
  for (const key of linkedInMemberStages)
    stageCounts[key] = key === stage ? total : 0;
  for (const key of linkedInMemberHolds) holdCounts[key] = 0;
  return {
    companyId: snapshot.base.companyId,
    roleId: snapshot.base.roleId,
    observedAt: membersNow,
    members: facts,
    summary: {
      totalMembers: total,
      pendingCount:
        stage === "queued" ||
        stage === "waiting_acceptance" ||
        stage === "followup_queued"
          ? total
          : 0,
      stageCounts,
      holdCounts,
    },
  };
}
export function linkedInSnapshot(
  facts = linkedInFacts(),
): CampaignMembersSnapshot {
  const snapshot = membersSnapshot([
    memberFixture(1, {
      status: facts.baseStatus,
      managedLinkedIn: facts.enrollment !== null,
    }),
  ]);
  const value = linkedInRead(snapshot, [facts]);
  return {
    ...snapshot,
    linkedin: {
      kind: "available",
      value: { ...value, summary: summarizeLinkedInMemberFacts([facts]) },
    },
  };
}
