"use client";

import type { CampaignMemberSummaryBucket } from "@provena/domain";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type { MemberView, MembersCount } from "../members-view-model";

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
  const format = useFormatter();
  const variant =
    member.bucket === "blocked" ||
    member.bucket === "bounced" ||
    member.bucket === "failed"
      ? "warning"
      : member.bucket === "email_eligible"
        ? "success"
        : "secondary";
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
          {t("findingDuration", { minutes: member.findingMinutes })}
        </span>
      ) : null}
      {member.bucket === "linkedin_only" ||
      (member.bucket === "bounced" && member.exportedAt !== null) ? (
        <span className="max-w-full min-w-0 type-caption break-words text-muted-foreground">
          {member.exportedAt === null
            ? t("noVerifiedEmail")
            : t("exportedAt", {
                date: format.dateTime(new Date(member.exportedAt), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
              })}
        </span>
      ) : null}
    </div>
  );
}

const blockedKeys = {
  suppressed: "detail.suppressed",
  send_check_blocked: "detail.sendCheckBlocked",
  send_check_unavailable: "detail.sendCheckUnavailable",
  lead_rejected: "detail.leadRejected",
  email_bounced: "detail.bounced",
} as const;

export function MemberDetail({ member }: { member: MemberView }) {
  const t = useTranslations("Product.Outreach.members");
  return (
    <div className="space-y-1 type-caption text-muted-foreground">
      {member.blockedReason !== null ? (
        <p>{t(blockedKeys[member.blockedReason])}</p>
      ) : null}
      {member.detailUnavailable === "enrichment" ? (
        <p>{t("enrichmentDetailUnavailable")}</p>
      ) : null}
      {member.detailUnavailable === "sending" ? (
        <p>{t("sendingDetailUnavailable")}</p>
      ) : null}
      {member.bucket === "email_eligible" ? <p>{t("eligibleDetail")}</p> : null}
      {member.otherRoleTitle !== null ? (
        <p>{t("otherRole", { role: member.otherRoleTitle })}</p>
      ) : null}
    </div>
  );
}
