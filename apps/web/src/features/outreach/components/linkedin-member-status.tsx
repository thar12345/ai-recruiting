"use client";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { triageHref } from "@/features/triage/triage-search-params";
import type { LinkedInMemberView } from "../linkedin-member-view";
const reasonKeys = {
  email_outreach_exists: "reasons.email_outreach_exists",
  not_found: "reasons.not_found",
  not_activated: "reasons.not_activated",
  role_unavailable: "reasons.role_unavailable",
  review_required: "reasons.review_required",
  sender_unavailable: "reasons.sender_unavailable",
  not_linkedin_only: "reasons.not_linkedin_only",
  enrichment_incomplete: "reasons.enrichment_incomplete",
  personal_email_available: "reasons.personal_email_available",
  profile_unavailable: "reasons.profile_unavailable",
  suppressed: "reasons.suppressed",
  replied: "reasons.replied",
  prior_role_contact: "reasons.prior_role_contact",
  concurrent_outreach: "reasons.concurrent_outreach",
  outcome_uncertain: "reasons.outcome_uncertain",
  sender_profile_conflict: "reasons.sender_profile_conflict",
  rendering_invalid: "reasons.rendering_invalid",
} as const;
export function LinkedInMemberStatus({
  member,
}: {
  member: LinkedInMemberView;
}) {
  const t = useTranslations("Product.Outreach.members.linkedin");
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <span className="text-xs text-muted-foreground">{t("channel")}</span>
      <Badge
        variant={
          member.stage === "unavailable" || member.stage === "excluded"
            ? "warning"
            : "secondary"
        }
        className="h-auto max-w-full whitespace-normal"
      >
        <span className="min-w-0 break-words">
          {t(`stages.${member.stage}`)}
        </span>
      </Badge>
      {member.holds.map((hold) => (
        <Badge
          key={hold}
          variant="warning"
          className="h-auto max-w-full whitespace-normal"
        >
          <span className="min-w-0 break-words">{t(`holds.${hold}`)}</span>
        </Badge>
      ))}
    </div>
  );
}
export function LinkedInMemberDetail({
  member,
  triageEnabled = false,
}: {
  member: LinkedInMemberView;
  /** The Triage inbox gate. Closed, the reply is named but not linked. */
  triageEnabled?: boolean;
}) {
  const t = useTranslations("Product.Outreach.members.linkedin");
  const formatter = useFormatter();
  const date = (value: string) =>
    formatter.dateTime(new Date(value), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const reason =
    Object.entries(reasonKeys).find(([key]) => key === member.reason)?.[1] ??
    "reasons.unknown";
  return (
    <div className="min-w-0 space-y-1 text-sm break-words">
      {member.reason !== null ? <p>{t(reason)}</p> : null}
      {member.senderFirstName !== null ? (
        <p>
          {member.senderTitle
            ? t("senderWithTitle", {
                name: member.senderFirstName,
                title: member.senderTitle,
              })
            : t("sender", { name: member.senderFirstName })}
        </p>
      ) : member.versionNumber !== null ? (
        <p>{t("senderUnavailable")}</p>
      ) : null}
      {member.versionNumber !== null ? (
        <p>{t("version", { number: member.versionNumber })}</p>
      ) : null}
      {member.lastActivityAt !== null ? (
        <p>{t("lastActivity", { date: date(member.lastActivityAt) })}</p>
      ) : null}
      {member.reply ? (
        <p>
          {t("replyActivity", {
            count: member.reply.count,
            date: date(member.reply.lastRepliedAt),
          })}
        </p>
      ) : null}
      {member.reply && triageEnabled ? (
        <p>
          <Link
            className="underline underline-offset-2"
            href={triageHref({ threadId: member.reply.conversationId })}
          >
            {t("openInTriage")}
          </Link>
        </p>
      ) : null}
      {member.eligibleFrom !== null ? (
        <p>{t("eligibleFrom", { date: date(member.eligibleFrom) })}</p>
      ) : null}
      {member.accountCheckedAt !== null ? (
        <p className="text-xs text-muted-foreground">
          {t("accountChecked", { date: date(member.accountCheckedAt) })}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {t("observed", { date: date(member.observedAt) })}
      </p>
    </div>
  );
}
