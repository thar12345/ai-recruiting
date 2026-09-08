"use client";

import type { CampaignMemberSummaryBucket } from "@provena/domain";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import type {
  EnrichmentFailureReason,
  EnrichmentMissReason,
} from "../enrichment-facet";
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
  missing_identifier: "reason.missingIdentifier",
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

export function MemberDetail({ member }: { member: MemberView }) {
  const t = useTranslations("Product.Outreach.members");
  const enrichmentT = useTranslations("Product.Outreach.enrichment");
  return (
    <div className="space-y-1 type-caption text-muted-foreground">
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
      {member.bucket === "email_eligible" ? <p>{t("eligibleDetail")}</p> : null}
      {member.otherRoleTitle !== null ? (
        <p>{t("otherRole", { role: member.otherRoleTitle })}</p>
      ) : null}
    </div>
  );
}
