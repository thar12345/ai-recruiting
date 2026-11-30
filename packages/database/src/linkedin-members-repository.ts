import type {
  LinkedInMembersPort,
  LinkedInMemberFactsRead,
} from "@provena/application";
import {
  campaignMembershipStatuses,
  isLinkedInMemberRelevant,
  isLinkedInMemberPending,
  linkedInMemberStages,
  linkedInMemberHolds,
  projectLinkedInMemberFacts,
  type LinkedInMemberAction,
  type LinkedInMemberActionState,
  type LinkedInMemberFacts,
} from "@provena/domain";
import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";
import {
  publicationKeys as keys,
  publicationRows as rows,
  publicationUuid as uuid,
  publicationCount as count,
  publicationString as text,
  publicationBoolean as flag,
  publicationDate as date,
  publicationNullable as nullable,
} from "./publication-values.ts";

function enumeration<T extends string>(
  value: unknown,
  allowed: readonly T[],
): T {
  const found = allowed.find((item) => item === value);
  if (found === undefined)
    throw new TypeError("Invalid LinkedIn Members enum.");
  return found;
}
const actionStates: readonly LinkedInMemberActionState[] = [
  "waiting",
  "ready",
  "confirmed",
  "skipped",
  "held",
  "unknown",
  "stopped",
];
function action(value: unknown): LinkedInMemberAction {
  const row = keys(value, [
    "state",
    "attemptedAt",
    "sentAt",
    "observedAt",
    "eligibleAt",
  ]);
  return {
    state: enumeration(row.state, actionStates),
    attemptedAt: nullable(row.attemptedAt, date),
    sentAt: nullable(row.sentAt, date),
    observedAt: nullable(row.observedAt, date),
    eligibleAt: nullable(row.eligibleAt, date),
  };
}
function member(value: unknown): LinkedInMemberFacts {
  const row = keys(value, [
    "membershipId",
    "baseStatus",
    "admission",
    "suppressed",
    "replyDetected",
    "roleActive",
    "roleActivated",
    "campaignPaused",
    "enrollment",
  ]);
  const admission = nullable(row.admission, (value) => {
    const a = keys(value, ["reason", "observedAt"]);
    return { reason: nullable(a.reason, text), observedAt: date(a.observedAt) };
  });
  const enrollment = nullable(row.enrollment, (value) => {
    const e = keys(value, [
      "id",
      "status",
      "versionId",
      "versionNumber",
      "senderContext",
      "senderAccountId",
      "senderAvailable",
      "healthCheckedAt",
      "firstEligibleAt",
      "queueEnteredAt",
      "request",
      "acceptance",
      "message",
      "conversationId",
      "repliedAt",
      "replyActivity",
    ]);
    const sender = keys(e.senderContext, ["id", "firstName", "title"]);
    const versionNumber = count(e.versionNumber);
    if (versionNumber < 1 || !text(sender.firstName).trim())
      throw new TypeError("Invalid LinkedIn sender snapshot.");
    const repliedAt = nullable(e.repliedAt, date);
    const replyActivity = nullable(e.replyActivity, (value) => {
      const activity = keys(value, ["lastRepliedAt", "count"]);
      return {
        lastRepliedAt: date(activity.lastRepliedAt),
        count: count(activity.count),
      };
    });
    // The earliest attributed reply and the activity over every reply are
    // read from one set, so they exist together and agree in order.
    if (
      (replyActivity === null) !== (repliedAt === null) ||
      (replyActivity !== null &&
        repliedAt !== null &&
        (replyActivity.count < 1 ||
          replyActivity.lastRepliedAt.getTime() < repliedAt.getTime()))
    )
      throw new TypeError("Incoherent LinkedIn reply activity.");
    return {
      id: uuid(e.id),
      status: enumeration(e.status, [
        "pending",
        "active",
        "stopping",
        "paused",
        "completed_no_response",
        "replied",
        "bounced",
        "suppressed",
        "stopped",
        "failed",
      ] as const),
      versionId: uuid(e.versionId),
      versionNumber,
      senderContext: {
        id: uuid(sender.id),
        firstName: text(sender.firstName),
        title: nullable(sender.title, text),
      },
      senderAccountId: uuid(e.senderAccountId),
      senderAvailable: flag(e.senderAvailable),
      healthCheckedAt: date(e.healthCheckedAt),
      firstEligibleAt: date(e.firstEligibleAt),
      queueEnteredAt: date(e.queueEnteredAt),
      request: nullable(e.request, action),
      acceptance: nullable(e.acceptance, action),
      message: nullable(e.message, action),
      conversationId: nullable(e.conversationId, uuid),
      repliedAt,
      replyActivity,
    };
  });
  return {
    membershipId: uuid(row.membershipId),
    baseStatus: enumeration(row.baseStatus, campaignMembershipStatuses),
    admission,
    suppressed: flag(row.suppressed),
    replyDetected: flag(row.replyDetected),
    roleActive: flag(row.roleActive),
    roleActivated: flag(row.roleActivated),
    campaignPaused: flag(row.campaignPaused),
    enrollment,
  };
}
function stageCounts(
  value: unknown,
): LinkedInMemberFactsRead["summary"]["stageCounts"] {
  const r = keys(value, linkedInMemberStages);
  return {
    not_enrolled: count(r.not_enrolled),
    excluded: count(r.excluded),
    queued: count(r.queued),
    waiting_acceptance: count(r.waiting_acceptance),
    followup_queued: count(r.followup_queued),
    message_sent: count(r.message_sent),
    replied: count(r.replied),
    unavailable: count(r.unavailable),
  };
}
function holdCounts(
  value: unknown,
): LinkedInMemberFactsRead["summary"]["holdCounts"] {
  const r = keys(value, linkedInMemberHolds);
  return {
    paused: count(r.paused),
    stopped: count(r.stopped),
    stopping: count(r.stopping),
    suppressed: count(r.suppressed),
    reply_detected: count(r.reply_detected),
    sender_unavailable: count(r.sender_unavailable),
    role_inactive: count(r.role_inactive),
    attention: count(r.attention),
  };
}
export function createLinkedInMembersRepository(
  execute: CampaignPublicationQueryExecutor,
  createError: () => Error = () =>
    new Error("LinkedIn Members read unavailable."),
): LinkedInMembersPort {
  return {
    async loadLinkedInMemberFacts(actor, command) {
      try {
        uuid(actor.actorMemberId);
        uuid(actor.actorAuthUserId);
        uuid(command.roleId);
        if (
          command.membershipIds.length > 100 ||
          new Set(command.membershipIds).size !== command.membershipIds.length
        )
          return { outcome: "invalid_request" };
        command.membershipIds.forEach(uuid);
        const response = rows(
          await execute`select private.load_linkedin_member_facts(${actor.actorMemberId}::uuid,${actor.actorAuthUserId}::uuid,${command.roleId}::uuid,${command.membershipIds}::uuid[]) as result`,
        );
        if (response.length !== 1)
          throw new TypeError("Invalid LinkedIn Members response.");
        const envelope = keys(response[0], ["result"]);
        const raw = envelope.result;
        if (typeof raw !== "object" || raw === null || !("outcome" in raw))
          throw new TypeError("Invalid LinkedIn Members response.");
        if (raw.outcome !== "loaded") {
          const refusal = keys(raw, ["outcome"]);
          return {
            outcome: enumeration(refusal.outcome, [
              "actor_forbidden",
              "not_found",
              "invalid_request",
            ] as const),
          };
        }
        const read = keys(raw, [
          "outcome",
          "companyId",
          "roleId",
          "observedAt",
          "members",
          "summary",
        ]);
        if (uuid(read.roleId) !== command.roleId)
          throw new TypeError("Unscoped LinkedIn Members response.");
        const members = rows(read.members).map(member);
        if (
          members.length !== command.membershipIds.length ||
          new Set(members.map((row) => row.membershipId)).size !==
            members.length ||
          members.some(
            (row) => !command.membershipIds.includes(row.membershipId),
          )
        )
          throw new TypeError("Incomplete LinkedIn Members response.");
        const summary = keys(read.summary, [
          "totalMembers",
          "pendingCount",
          "stageCounts",
          "holdCounts",
        ]);
        const pendingCount = count(summary.pendingCount);
        const stages = stageCounts(summary.stageCounts),
          holds = holdCounts(summary.holdCounts),
          totalMembers = count(summary.totalMembers);
        if (
          pendingCount > totalMembers ||
          members.filter(isLinkedInMemberPending).length > pendingCount
        )
          throw new TypeError("Invalid LinkedIn pending count.");
        if (
          Object.values(stages).reduce((sum, value) => sum + value, 0) !==
            totalMembers ||
          Object.values(holds).some((value) => value > totalMembers)
        )
          throw new TypeError("Invalid LinkedIn Members aggregates.");
        for (const stage of linkedInMemberStages)
          if (
            members.filter(
              (row) =>
                isLinkedInMemberRelevant(row) &&
                projectLinkedInMemberFacts(row).stage === stage,
            ).length > stages[stage]
          )
            throw new TypeError("Incoherent LinkedIn Members aggregate.");
        const value: LinkedInMemberFactsRead = {
          companyId: uuid(read.companyId),
          roleId: command.roleId,
          observedAt: date(read.observedAt),
          members,
          summary: {
            totalMembers,
            pendingCount,
            stageCounts: stages,
            holdCounts: holds,
          },
        };
        return { outcome: "loaded", value };
      } catch {
        throw createError();
      }
    },
  };
}
