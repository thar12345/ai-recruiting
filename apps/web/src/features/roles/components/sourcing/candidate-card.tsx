"use client";

import { useId } from "react";

import type { CandidateReviewProfile } from "@provena/application";
import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { personInitials } from "@/features/roles/candidate-card-view-model";
import type {
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";

import {
  CandidateEducation,
  CandidateExperience,
} from "./candidate-profile-sections";
import { CandidateDecisionControls } from "./candidate-decision-controls";
import {
  AlsoInStatus,
  checklistScoreText,
  eligibilityText,
  matchOrScoreColumnKey,
  matchText,
  reasonText,
  tenureText,
  tierText,
  trajectoryText,
  WhyChips,
  type Translate,
} from "./results-evidence";

export type CandidateCardProps = Readonly<{
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  review: SourcingResultsReviewRunView | null;
  requirementLabels: Readonly<Record<string, string>>;
  roleId: string;
  threadId: string | null;
  /** Today's UTC day, read once on the server (PRO-331, P-1). */
  asOfUtc: string;
  t: Translate;
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>;

type CandidateCardTranslate = ReturnType<
  typeof useTranslations<"Product.Role.sourcing.candidateCard">
>;

const termClassName = "type-caption text-muted-foreground";
const valueClassName = "min-w-0 break-words";

function MatchEvidence({
  requirementLabels,
  row,
  run,
  t,
  tc,
}: Readonly<{
  requirementLabels: Readonly<Record<string, string>>;
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  t: Translate;
  tc: CandidateCardTranslate;
}>) {
  const isChecklist = run.kind === "checklist";
  return (
    <section className="space-y-2">
      <h4 className="type-section-title">{tc("evidence")}</h4>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        {isChecklist ? (
          <>
            <dt className={termClassName}>{t(matchOrScoreColumnKey(true))}</dt>
            <dd className={valueClassName}>
              {checklistScoreText(t, row)}
              {row.notFullyScored ? (
                <span className="block type-caption text-muted-foreground">
                  {t("results.tier.notFullyScored")}
                </span>
              ) : null}
            </dd>
            <dt className={termClassName}>{t("results.columns.why")}</dt>
            <dd className="min-w-0">
              <WhyChips requirementLabels={requirementLabels} row={row} t={t} />
            </dd>
          </>
        ) : (
          <>
            <dt className={termClassName}>{t(matchOrScoreColumnKey(false))}</dt>
            <dd className={valueClassName}>{matchText(t, row)}</dd>
            <dt className={termClassName}>{t("results.columns.tier")}</dt>
            <dd className={valueClassName}>{tierText(t, row, run.status)}</dd>
            {run.judgementCriteriaCount > 0 ? (
              <>
                <dt className={termClassName}>{t("results.columns.reason")}</dt>
                <dd className={valueClassName}>
                  {reasonText(t, row, run.status)}
                </dd>
              </>
            ) : null}
          </>
        )}
        <dt className={termClassName}>{t("results.columns.trajectory")}</dt>
        <dd className={valueClassName}>{trajectoryText(t, row)}</dd>
        <dt className={termClassName}>{t("results.columns.tenure")}</dt>
        <dd className={valueClassName}>{tenureText(t, row)}</dd>
      </dl>
    </section>
  );
}

/**
 * PRO-331. One candidate of the results page as a profile card: the saved,
 * run-pinned snapshot beside the row's own match evidence, with the same
 * Approve and Reject controls the table row mounts.
 */
export function CandidateCard({
  asOfUtc,
  onDecided,
  requirementLabels,
  review,
  roleId,
  row,
  run,
  t,
  threadId,
}: CandidateCardProps) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const headingId = useId();
  const profile: CandidateReviewProfile | null =
    row.review?.profile?.status === "loaded"
      ? row.review.profile.profile
      : null;

  // A row with a stored decision always shows it; otherwise the controls
  // appear only where the commands would accept them. A row with no control
  // still says why, so the footer is never empty.
  const decisionContent =
    review !== null &&
    row.review !== null &&
    (row.review.decision !== null || row.review.reviewable) ? (
      <CandidateDecisionControls
        onDecided={onDecided}
        reasons={review.rejectionReasons}
        roleId={roleId}
        row={row.review}
        runId={run.id}
        threadId={threadId}
      />
    ) : null;
  const footer =
    decisionContent ??
    (row.alsoIn !== null ? (
      <span className="text-sm">
        <AlsoInStatus
          alsoIn={row.alsoIn}
          roleId={roleId}
          t={t}
          threadId={threadId}
        />
      </span>
    ) : (
      <span className="text-sm">
        {eligibilityText(t, row.eligibility, run.status, row.fullyScored)}
      </span>
    ));

  return (
    <article
      aria-labelledby={headingId}
      className="flex h-full min-w-0 flex-col"
    >
      <Card className="h-full min-w-0 break-words">
        <CardHeader>
          <div className="flex min-w-0 items-start gap-3">
            <Avatar size="lg">
              <AvatarImage
                alt=""
                decoding="async"
                referrerPolicy="no-referrer"
                src={profile?.photoUrl ?? undefined}
              />
              <AvatarFallback>{personInitials(row.fullName)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <h3 className="type-card-title break-words" id={headingId}>
                {row.fullName}
              </h3>
              {row.headline === null ? null : (
                <p className="type-caption break-words text-muted-foreground">
                  {row.headline}
                </p>
              )}
              {profile === null || profile.location === null ? null : (
                <p className="type-caption break-words text-muted-foreground">
                  {profile.location}
                </p>
              )}
            </div>
            {row.linkedinUrl === null ? null : (
              <a
                aria-label={t("results.linkedinLink", { name: row.fullName })}
                className={cn(
                  buttonVariants({ size: "sm", variant: "outline" }),
                  "shrink-0",
                )}
                href={row.linkedinUrl}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLinkIcon aria-hidden="true" />
                {tc("linkedin")}
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-4">
          <MatchEvidence
            requirementLabels={requirementLabels}
            row={row}
            run={run}
            t={t}
            tc={tc}
          />
          {profile === null ? (
            <p className="text-sm text-muted-foreground">
              {tc("profileUnavailable")}
            </p>
          ) : (
            <>
              <CandidateExperience asOfUtc={asOfUtc} profile={profile} />
              <CandidateEducation profile={profile} />
            </>
          )}
        </CardContent>
        {/* The default muted footer fill drops the dark-mode Rejected badge's
            contrast under 4.5:1; the card surface is where the table shows it. */}
        <CardFooter className="flex flex-wrap items-start gap-2 bg-card">
          {footer}
        </CardFooter>
      </Card>
    </article>
  );
}
