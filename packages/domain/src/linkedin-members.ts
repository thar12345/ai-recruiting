import type { CampaignMembershipStatus } from "./campaign-membership.ts";

export const linkedInMemberStages = [
  "not_enrolled",
  "excluded",
  "queued",
  "waiting_acceptance",
  "followup_queued",
  "message_sent",
  "replied",
  "unavailable",
] as const;
export type LinkedInMemberStage = (typeof linkedInMemberStages)[number];
export const linkedInMemberHolds = [
  "paused",
  "stopped",
  "stopping",
  "suppressed",
  "reply_detected",
  "sender_unavailable",
  "role_inactive",
  "attention",
] as const;
export type LinkedInMemberHold = (typeof linkedInMemberHolds)[number];
export type LinkedInMemberActionState =
  | "waiting"
  | "ready"
  | "confirmed"
  | "skipped"
  | "held"
  | "unknown"
  | "stopped";
export type LinkedInMemberAction = Readonly<{
  state: LinkedInMemberActionState;
  attemptedAt: Date | null;
  sentAt: Date | null;
  observedAt: Date | null;
  eligibleAt: Date | null;
}>;
export type LinkedInMemberFacts = Readonly<{
  membershipId: string;
  baseStatus: CampaignMembershipStatus;
  admission: Readonly<{ reason: string | null; observedAt: Date }> | null;
  suppressed: boolean;
  replyDetected: boolean;
  roleActive: boolean;
  roleActivated: boolean;
  campaignPaused: boolean;
  enrollment: Readonly<{
    id: string;
    status:
      | "pending"
      | "active"
      | "paused"
      | "stopping"
      | "stopped"
      | "completed_no_response"
      | "replied"
      | "bounced"
      | "suppressed"
      | "failed";
    versionId: string;
    versionNumber: number;
    senderContext: Readonly<{
      id: string;
      firstName: string;
      title: string | null;
    }>;
    senderAccountId: string;
    senderAvailable: boolean;
    healthCheckedAt: Date;
    firstEligibleAt: Date;
    queueEnteredAt: Date;
    request: LinkedInMemberAction | null;
    acceptance: LinkedInMemberAction | null;
    message: LinkedInMemberAction | null;
    conversationId: string | null;
    repliedAt: Date | null;
    /** Every attributed reply on the enrollment; null exactly when none. */
    replyActivity: Readonly<{ lastRepliedAt: Date; count: number }> | null;
  }> | null;
}>;
export type LinkedInMemberProjection = Readonly<{
  stage: LinkedInMemberStage;
  holds: readonly LinkedInMemberHold[];
  reason: string | null;
  versionNumber: number | null;
  senderFirstName: string | null;
  senderTitle: string | null;
  lastActivityAt: Date | null;
  eligibleFrom: Date | null;
}>;

/** Confirmed contact requires its positive timestamp. Provider progress and
 * independent holds never promote each other into a delivered recruiting touch. */
export function projectLinkedInMemberFacts(
  facts: LinkedInMemberFacts,
): LinkedInMemberProjection {
  const enrollment = facts.enrollment;
  const holds: LinkedInMemberHold[] = [];
  if (facts.campaignPaused || enrollment?.status === "paused")
    holds.push("paused");
  if (enrollment?.status === "stopped") holds.push("stopped");
  if (enrollment?.status === "stopping") holds.push("stopping");
  if (facts.suppressed || enrollment?.status === "suppressed")
    holds.push("suppressed");
  if (
    facts.replyDetected ||
    (enrollment?.status === "replied" && enrollment.repliedAt === null)
  )
    holds.push("reply_detected");
  if (!facts.roleActive) holds.push("role_inactive");
  if (
    (enrollment && !enrollment.senderAvailable) ||
    (!enrollment && facts.admission?.reason === "sender_unavailable")
  )
    holds.push("sender_unavailable");
  const result = (
    stage: LinkedInMemberStage,
    lastActivityAt: Date | null = null,
    eligibleFrom: Date | null = null,
  ): LinkedInMemberProjection => ({
    stage,
    holds,
    reason: facts.admission?.reason ?? null,
    versionNumber: enrollment?.versionNumber ?? null,
    senderFirstName: enrollment?.senderContext.firstName ?? null,
    senderTitle: enrollment?.senderContext.title ?? null,
    lastActivityAt,
    eligibleFrom,
  });
  if (!enrollment)
    return result(
      facts.admission?.reason &&
        ![
          "not_activated",
          "role_unavailable",
          "review_required",
          "sender_unavailable",
          "enrichment_incomplete",
        ].includes(facts.admission.reason)
        ? "excluded"
        : "not_enrolled",
      facts.admission?.observedAt ?? null,
    );
  const { request, acceptance, message } = enrollment;
  if (!request || !acceptance || !message) return result("unavailable");
  const terminalMissingMessageProof =
    ["completed_no_response", "bounced"].includes(enrollment.status) &&
    message.sentAt === null;
  if (
    terminalMissingMessageProof ||
    [request, acceptance, message].some(
      (action) => action.state === "unknown" || action.state === "held",
    ) ||
    enrollment.status === "failed" ||
    enrollment.status === "bounced"
  )
    holds.push("attention");
  if (
    terminalMissingMessageProof ||
    (request.state === "confirmed" && request.sentAt === null) ||
    (message.state === "confirmed" && message.sentAt === null) ||
    (acceptance.state === "confirmed" && acceptance.observedAt === null) ||
    (request.sentAt && request.state !== "confirmed") ||
    (message.sentAt && message.state !== "confirmed") ||
    (acceptance.observedAt && acceptance.state !== "confirmed") ||
    (message.sentAt && !acceptance.observedAt) ||
    (message.eligibleAt && !acceptance.observedAt) ||
    (enrollment.conversationId === null) !== (enrollment.repliedAt === null)
  )
    return result("unavailable");
  if (enrollment.repliedAt && enrollment.conversationId)
    return result("replied", enrollment.repliedAt);
  if (message.sentAt) return result("message_sent", message.sentAt);
  if (acceptance.observedAt && message.eligibleAt)
    return result("followup_queued", acceptance.observedAt, message.eligibleAt);
  if (acceptance.observedAt) return result("queued", acceptance.observedAt);
  if (request.sentAt) return result("waiting_acceptance", request.sentAt);
  return result("queued", enrollment.queueEnteredAt);
}

/** Historical admission observations never assign a member's current channel. */
export function isLinkedInMemberRelevant(facts: LinkedInMemberFacts): boolean {
  return facts.enrollment !== null || facts.baseStatus === "linkedin_only";
}

/** Poll only canonical work that can progress without another local edit.
 * Acceptance can arrive while automated sending is paused. */
export function isLinkedInMemberPending(facts: LinkedInMemberFacts): boolean {
  if (
    !isLinkedInMemberRelevant(facts) ||
    !facts.roleActive ||
    facts.suppressed ||
    facts.replyDetected
  )
    return false;
  const e = facts.enrollment;
  if (!e)
    return (
      facts.roleActivated &&
      !facts.campaignPaused &&
      [
        null,
        "sender_unavailable",
        "enrichment_incomplete",
        "concurrent_outreach",
      ].includes(facts.admission?.reason ?? null)
    );
  if (
    [
      "stopped",
      "replied",
      "suppressed",
      "bounced",
      "failed",
      "completed_no_response",
    ].includes(e.status)
  )
    return false;
  const projection = projectLinkedInMemberFacts(facts);
  if (projection.stage === "replied") return false;
  if (e.status === "stopping") return true;
  if (projection.stage === "waiting_acceptance") return true;
  if (facts.campaignPaused || e.status === "paused") return false;
  return ["queued", "followup_queued", "unavailable"].includes(
    projection.stage,
  );
}

export function summarizeLinkedInMemberFacts(
  members: readonly LinkedInMemberFacts[],
): Readonly<{
  totalMembers: number;
  pendingCount: number;
  stageCounts: Readonly<Record<LinkedInMemberStage, number>>;
  holdCounts: Readonly<Record<LinkedInMemberHold, number>>;
}> {
  const stageCounts = {
    not_enrolled: 0,
    excluded: 0,
    queued: 0,
    waiting_acceptance: 0,
    followup_queued: 0,
    message_sent: 0,
    replied: 0,
    unavailable: 0,
  };
  const holdCounts = {
    paused: 0,
    stopped: 0,
    stopping: 0,
    suppressed: 0,
    reply_detected: 0,
    sender_unavailable: 0,
    role_inactive: 0,
    attention: 0,
  };
  let totalMembers = 0;
  let pendingCount = 0;
  for (const member of members) {
    if (!isLinkedInMemberRelevant(member)) continue;
    const projection = projectLinkedInMemberFacts(member);
    totalMembers += 1;
    if (isLinkedInMemberPending(member)) pendingCount += 1;
    stageCounts[projection.stage] += 1;
    for (const hold of projection.holds) holdCounts[hold] += 1;
  }
  return { totalMembers, pendingCount, stageCounts, holdCounts };
}
