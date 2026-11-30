"use client";
import {
  LinkedInMemberStatus,
  LinkedInMemberDetail,
} from "./linkedin-member-status";

import {
  slackFixedPassReasonLabels,
  type CampaignMemberSummaryBucket,
} from "@provena/domain";
import type {
  SendingMemberClientDelivery,
  SendingMemberClientDecisionDelivery,
} from "@provena/application";
import type { Route } from "next";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type {
  EnrichmentFailureReason,
  EnrichmentMissReason,
} from "../enrichment-facet";
import type { MemberView, MembersCount } from "../members-view-model";
import type {
  SendingMemberTriageLine,
  SendingMemberView,
} from "../sending-member-view";

const statusKeys = {
  email_eligible: "status.emailEligible",
  still_finding: "status.stillFinding",
  failed: "status.failed",
  linkedin_only: "status.linkedinOnly",
  blocked: "status.blocked",
  bounced: "status.bounced",
  queued: "status.queued",
  in_sequence: "status.inSequence",
  replied: "status.replied",
  no_response: "status.noResponse",
  stopped: "status.stopped",
  status_unavailable: "status.unavailable",
} as const satisfies Record<CampaignMemberSummaryBucket, string>;
const countKeys = {
  email_eligible: "counts.emailEligible",
  still_finding: "counts.stillFinding",
  failed: "counts.failed",
  linkedin_only: "counts.linkedinOnly",
  blocked: "counts.blocked",
  bounced: "counts.bounced",
  queued: "counts.queued",
  in_sequence: "counts.inSequence",
  replied: "counts.replied",
  no_response: "counts.noResponse",
  stopped: "counts.stopped",
  status_unavailable: "counts.unavailable",
} as const satisfies Record<CampaignMemberSummaryBucket, string>;

export function MembersCounts({ counts }: { counts: readonly MembersCount[] }) {
  const t = useTranslations("Product.Outreach.members");
  return (
    <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 type-body text-muted-foreground">
      {counts.map(({ bucket, count }) => (
        <li key={bucket}>{t(countKeys[bucket], { count })}</li>
      ))}
    </ul>
  );
}

export function MemberStatus({ member }: { member: MemberView }) {
  const t = useTranslations("Product.Outreach.members");
  const sendingT = useTranslations("Product.Outreach.sending.memberRows");
  if (member.linkedin) return <LinkedInMemberStatus member={member.linkedin} />;
  if (member.managedLinkedIn) return <p>{t("linkedin.stages.unavailable")}</p>;
  if (member.clientDelivery != null) {
    return <Badge variant="secondary">{sendingT("status.replied")}</Badge>;
  }
  if (member.sending.kind !== "unavailable") {
    const status =
      member.sending.kind === "queued"
        ? member.sending.reason === "no_first_name"
          ? sendingT("status.needsAttention")
          : sendingT("status.queued")
        : member.sending.kind === "replied" &&
            member.sending.outcome?.kind === "not_interested"
          ? sendingT("status.notInterested")
          : member.sending.kind === "replied" &&
              (member.sending.outcome?.kind === "declined" ||
                member.sending.outcome?.kind === "submitted") &&
              member.sending.triage !== "processing" &&
              member.sending.triage !== "pending" &&
              (member.sending.receivedAt === null ||
                Date.parse(member.sending.receivedAt) <=
                  Date.parse(member.sending.outcome.handledAt))
            ? sendingT(`status.${member.sending.outcome.kind}`)
            : member.sending.kind === "replied" &&
                (member.sending.outcome === null ||
                  member.sending.triage === "processing" ||
                  member.sending.triage === "pending") &&
                member.sending.triage !== "accepted"
              ? member.sending.triage === "processing" ||
                member.sending.triage === "pending"
                ? sendingT("status.processingReply")
                : member.sending.triage === "needs_review"
                  ? sendingT("status.replyNeedsReview")
                  : sendingT("status.replyReceived")
              : member.sending.kind === "resuming"
                ? sendingT("status.starting")
                : sendingT(`status.${member.sending.kind}`);
    const warning =
      member.sending.kind === "waiting" ||
      member.sending.kind === "unknown" ||
      (member.sending.kind === "queued" &&
        member.sending.reason === "no_first_name");
    return (
      <div className="flex min-w-0 flex-col items-start gap-1">
        <Badge
          variant={warning ? "warning" : "secondary"}
          className="h-auto max-w-full shrink break-words whitespace-normal motion-reduce:transition-none"
        >
          <span className="min-w-0 break-words whitespace-normal">
            {status}
          </span>
        </Badge>
      </div>
    );
  }
  const variant =
    member.bucket === "blocked" ||
    member.bucket === "bounced" ||
    member.bucket === "failed"
      ? "warning"
      : member.bucket === "email_eligible"
        ? "success"
        : "secondary";
  // One catalogue string carries the whole line, separator included: the
  // slowness half is PS19 only, from the stored policy threshold, and a
  // separator assembled here would be copy outside the catalogue.
  const findingKey = member.slowPending
    ? "findingDurationSlow"
    : "findingDuration";
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <Badge
        variant={variant}
        className="h-auto max-w-full shrink break-words whitespace-normal motion-reduce:transition-none"
      >
        <span className="min-w-0 break-words whitespace-normal">
          {t(statusKeys[member.bucket])}
        </span>
      </Badge>
      {member.findingMinutes !== null ? (
        <span className="max-w-full min-w-0 type-caption break-words text-muted-foreground">
          {t(findingKey, { minutes: member.findingMinutes })}
        </span>
      ) : null}
      {member.bucket === "failed" ? (
        <span className="max-w-full min-w-0 type-caption break-words text-muted-foreground">
          {t("enrichmentFailed")}
        </span>
      ) : null}
      {member.bucket === "linkedin_only" ? (
        <span className="max-w-full min-w-0 type-caption break-words text-muted-foreground">
          {t("noVerifiedEmail")}
        </span>
      ) : null}
    </div>
  );
}

const holdKeys = {
  suppression: "holds.suppression",
  manual: "holds.manual",
  archive: "holds.archive",
  mailbox_unusable: "holds.mailboxUnusable",
  mailbox_health: "holds.mailboxHealth",
  replied_on_other_role: "holds.repliedOnOtherRole",
  reply_ownership_ambiguous: "holds.replyOwnership",
} as const;

function knownHoldKey(code: string) {
  return Object.hasOwn(holdKeys, code)
    ? holdKeys[code as keyof typeof holdKeys]
    : null;
}

function TriageOutcomeLine({ outcome }: { outcome: SendingMemberTriageLine }) {
  const t = useTranslations("Product.Outreach.sending.memberRows.reply");
  const format = useFormatter();
  const date = format.dateTime(new Date(outcome.handledAt), {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  if (outcome.kind === "submitted") return <p>{t("submitted", { date })}</p>;
  if (outcome.kind === "not_interested")
    return <p>{t("notInterested", { date })}</p>;
  if (outcome.reason === null) return <p>{t("declinedNoReason", { date })}</p>;
  return (
    <p>
      {t("declined", {
        date,
        reason:
          outcome.reason.kind === "chip"
            ? t(`declineReasons.${outcome.reason.code}`)
            : outcome.reason.text,
      })}
    </p>
  );
}

function ClientDeliveryLine({
  delivery,
  observedAt,
}: {
  delivery: SendingMemberClientDelivery | SendingMemberClientDecisionDelivery;
  observedAt: string | undefined;
}) {
  const t = useTranslations("Product.Outreach.sending.memberRows.client");
  const format = useFormatter();
  const date = (value: string) => format.dateTime(new Date(value), "dayMonth");
  let line: string;
  const decision = "decision" in delivery ? delivery.decision : null;
  const correction = "correction" in delivery ? delivery.correction : null;
  if (correction !== null && correction !== undefined) {
    line =
      correction.decision === "approve"
        ? t("approved", { date: date(correction.occurredAt) })
        : t("passedNoReason", { date: date(correction.occurredAt) });
  } else if (decision !== null && decision !== undefined) {
    line =
      decision.decision === "approve"
        ? t("approved", { date: date(decision.occurredAt) })
        : decision.reasonLabels[0] === undefined
          ? t("passedNoReason", { date: date(decision.occurredAt) })
          : t("passed", {
              date: date(decision.occurredAt),
              reason:
                decision.reasonCodes[0] !== undefined &&
                Object.hasOwn(
                  slackFixedPassReasonLabels,
                  decision.reasonCodes[0],
                )
                  ? decision.reasonLabels[0].charAt(0).toLocaleLowerCase("en") +
                    decision.reasonLabels[0].slice(1)
                  : decision.reasonLabels[0],
            });
  } else if (delivery.status === "withdrawn" && delivery.withdrawnAt !== null)
    line = t("withdrawn", { date: date(delivery.withdrawnAt) });
  else if (delivery.status === "post_failed")
    line = t("failed", { date: date(delivery.postRequestedAt) });
  else if (
    delivery.status === "pending" &&
    delivery.postedAt !== null &&
    observedAt !== undefined
  )
    line = t("pending", {
      company: delivery.companyName,
      count: String(
        Math.max(
          0,
          Math.floor(
            (Date.parse(observedAt) - Date.parse(delivery.postedAt)) /
              86_400_000,
          ),
        ),
      ),
    });
  else if (
    delivery.status === "awaiting_delivery" &&
    delivery.holdReason === "gate_off"
  )
    line = t("gateOff", { date: date(delivery.postRequestedAt) });
  else if (
    delivery.status === "awaiting_delivery" &&
    delivery.holdReason !== null
  )
    line = t("held", {
      date: date(delivery.postRequestedAt),
      company: delivery.companyName,
    });
  else if (
    delivery.status === "awaiting_delivery" ||
    delivery.status === "posting"
  )
    line = t("posting", { date: date(delivery.postRequestedAt) });
  else return null;
  return (
    <p>
      {delivery.conversationId === null ? (
        line
      ) : (
        <Link
          className="underline underline-offset-2"
          href={`/triage?thread=${delivery.conversationId}` as Route}
        >
          {line}
        </Link>
      )}
    </p>
  );
}

function SendingDetail({ sending }: { sending: SendingMemberView }) {
  const t = useTranslations("Product.Outreach.sending.memberRows");
  const format = useFormatter();
  if (sending.kind === "unavailable") return null;
  if (sending.kind === "queued") return <p>{t(`queued.${sending.reason}`)}</p>;
  if (sending.kind === "starting")
    return (
      <>
        <p>
          {sending.mailbox === null
            ? t("starting.mailboxUnavailable")
            : t("starting.adding", { mailbox: sending.mailbox })}
        </p>
        {sending.detail !== null ? (
          <p>{t(`starting.${sending.detail}`)}</p>
        ) : null}
      </>
    );
  if (sending.kind === "in_sequence")
    return (
      <>
        <p>
          {sending.stepPosition !== null && sending.stepCount !== null
            ? sending.mailbox === null
              ? t("sequence.step", {
                  position: sending.stepPosition,
                  count: sending.stepCount,
                })
              : t("sequence.stepFrom", {
                  position: sending.stepPosition,
                  count: sending.stepCount,
                  mailbox: sending.mailbox,
                })
            : sending.mailbox === null
              ? t("sequence.progressUnavailable")
              : t("sequence.from", { mailbox: sending.mailbox })}
        </p>
        {sending.campaignPaused ? <p>{t("sequence.campaignPaused")}</p> : null}
      </>
    );
  if (sending.kind === "waiting") {
    const reason =
      sending.reason === "reply_ownership_pending"
        ? t("waiting.replyOwnershipPending")
        : sending.reason === "reply_ownership_reviewed"
          ? t("waiting.replyOwnershipReviewed")
          : sending.reason === "mailbox_unusable"
            ? sending.mailbox === null
              ? t("waiting.mailboxUnavailable")
              : t("waiting.mailboxUnusable", { mailbox: sending.mailbox })
            : sending.reason === "mailbox_health"
              ? sending.mailbox === null
                ? t("waiting.healthUnavailable")
                : t("waiting.health", { mailbox: sending.mailbox })
              : sending.reason === "replied_on_other_role"
                ? sending.otherRoleTitle === null
                  ? t("waiting.replyRoleUnavailable")
                  : t("waiting.replyRole", { role: sending.otherRoleTitle })
                : t("waiting.other");
    return (
      <>
        <p>{reason}</p>
        {sending.holdCodes.length > 1 ? (
          <p>
            {t("waiting.multipleHolds", { count: sending.holdCodes.length })}
          </p>
        ) : null}
        {sending.holdCodes.map((code) => {
          const key = knownHoldKey(code);
          return (
            <p key={code}>
              {key === null ? t("unknownHold", { code }) : t(key)}
            </p>
          );
        })}
        {sending.unknownCodes.map((code) => (
          <p key={`unknown-${code}`}>{t("unknownCode", { code })}</p>
        ))}
      </>
    );
  }
  if (sending.kind === "stopping") return <p>{t("stopping.detail")}</p>;
  if (sending.kind === "resuming")
    return (
      <p>
        {sending.mailbox === null
          ? t("resuming.mailboxUnavailable")
          : t("resuming.detail", { mailbox: sending.mailbox })}
      </p>
    );
  if (sending.kind === "replied")
    return (
      <>
        {sending.receivedAt !== null ? (
          <p>
            {t("reply.received", {
              date: format.dateTime(new Date(sending.receivedAt), {
                dateStyle: "medium",
                timeStyle: "short",
                timeZone: "UTC",
              }),
            })}
          </p>
        ) : null}
        {sending.outcome === null ? (
          <p>
            {sending.triage === "pending"
              ? t("reply.triagePending")
              : sending.triage === "processing"
                ? t("reply.triageProcessing")
                : sending.triage === "needs_review"
                  ? t("reply.triageNeedsReview")
                  : sending.triage === "accepted"
                    ? t("reply.triageAccepted")
                    : t("reply.triageUnavailable")}
          </p>
        ) : (
          <TriageOutcomeLine outcome={sending.outcome} />
        )}
        {sending.unknownCodes.map((code) => (
          <p key={code}>{t("unknownCode", { code })}</p>
        ))}
      </>
    );
  if (sending.kind === "completed") return <p>{t("completed.detail")}</p>;
  if (sending.kind === "stopped")
    return (
      <>
        <p>
          {sending.actorName !== null && sending.settledAt !== null
            ? t("stopped.byAt", {
                name: sending.actorName,
                date: format.dateTime(new Date(sending.settledAt), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
              })
            : sending.actorName !== null
              ? t("stopped.by", { name: sending.actorName })
              : sending.cause === "archive"
                ? t("stopped.archived")
                : t("stopped.detail")}
        </p>
        {sending.unknownCodes.map((code) => (
          <p key={code}>{t("unknownCode", { code })}</p>
        ))}
      </>
    );
  return (
    <>
      <p>{t("unknownState", { code: sending.rawCode })}</p>
      {sending.unknownCodes
        .filter((code) => code !== sending.rawCode)
        .map((code) => (
          <p key={code}>{t("unknownCode", { code })}</p>
        ))}
    </>
  );
}

function SendingEvidenceDetail({ sending }: { sending: SendingMemberView }) {
  const t = useTranslations("Product.Outreach.sending.memberRows");
  return "evidence" in sending && sending.evidence !== null ? (
    <p>{t(`evidence.${sending.evidence}`)}</p>
  ) : null;
}

/** Enrichment's failure vocabulary, shared by the row line and the batch halt line. */
export const failureKeys = {
  provider_not_configured: "reason.providerNotConfigured",
  provider_not_entitled: "reason.providerNotEntitled",
  provider_authentication_failed: "reason.providerAuthenticationFailed",
  provider_credits_exhausted: "reason.providerCreditsExhausted",
  provider_rate_limited: "reason.providerRateLimited",
  provider_unavailable: "reason.providerUnavailable",
  provider_timeout: "reason.providerTimeout",
  provider_response_malformed: "reason.providerResponseMalformed",
  provider_invalid_request: "reason.providerInvalidRequest",
  provider_discovery_billed: "reason.providerDiscoveryBilled",
  ambiguous: "reason.ambiguous",
  retries_exhausted: "reason.retriesExhausted",
  identifier_missing: "reason.missingIdentifier",
  role_inactive: "reason.roleInactive",
  dispatch_failed: "reason.dispatchFailed",
} as const satisfies Record<EnrichmentFailureReason, string>;
const missKeys = {
  not_found: "miss.notFound",
  work_only: "miss.workOnly",
  unverified: "miss.unverified",
  invalid: "miss.invalid",
  identity_uncertain: "miss.identityUncertain",
} as const satisfies Record<EnrichmentMissReason, string>;

const blockedKeys = {
  suppressed: "detail.suppressed",
  send_check_blocked: "detail.sendCheckBlocked",
  send_check_unavailable: "detail.sendCheckUnavailable",
  lead_rejected: "detail.leadRejected",
  email_bounced: "detail.bounced",
} as const;

export function MemberDetail({
  member,
  triageEnabled = false,
}: {
  member: MemberView;
  triageEnabled?: boolean;
}) {
  const t = useTranslations("Product.Outreach.members");
  const enrichmentT = useTranslations("Product.Outreach.enrichment");
  if (member.linkedin)
    return (
      <LinkedInMemberDetail
        member={member.linkedin}
        triageEnabled={triageEnabled}
      />
    );
  if (member.managedLinkedIn) return <p>{t("linkedin.unavailable")}</p>;
  return (
    <div className="space-y-1 type-caption text-muted-foreground">
      {member.clientDelivery == null ? (
        <SendingDetail sending={member.sending} />
      ) : (
        <ClientDeliveryLine
          delivery={member.clientDelivery}
          observedAt={member.clientDeliveryObservedAt}
        />
      )}
      <SendingEvidenceDetail sending={member.sending} />
      {member.blockedReason !== null ? (
        <p>{t(blockedKeys[member.blockedReason])}</p>
      ) : null}
      {/* Enrichment's own line, verbatim. A failure the facet proved but did not
          explain says so rather than borrowing a neighbouring reason. */}
      {member.bucket === "failed" ? (
        <p>
          {member.failureReason === null
            ? enrichmentT("reasonUnavailable")
            : enrichmentT(failureKeys[member.failureReason], {
                count: member.failureAttempts,
              })}
        </p>
      ) : null}
      {member.bucket === "linkedin_only" && member.missReason !== null ? (
        <p>{enrichmentT(missKeys[member.missReason])}</p>
      ) : null}
      {member.detailUnavailable === "enrichment" ? (
        <p>{t("enrichmentDetailUnavailable")}</p>
      ) : null}
      {member.detailUnavailable === "sending" ? (
        <p>{t("sendingDetailUnavailable")}</p>
      ) : null}
      {member.clientDelivery == null &&
      member.bucket === "email_eligible" &&
      member.sending.kind === "unavailable" ? (
        <p>{t("eligibleDetail")}</p>
      ) : null}
      {member.otherRoleTitle !== null ? (
        <p>{t("otherRole", { role: member.otherRoleTitle })}</p>
      ) : null}
    </div>
  );
}
