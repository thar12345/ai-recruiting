"use client";

import { useId } from "react";

import type { CandidateReviewProfile } from "@provena/application";
import { Building2Icon, ExternalLinkIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import {
  groupEmployerStints,
  personInitials,
  type CandidateCardDuration,
  type CandidateCardRole,
} from "@/features/roles/candidate-card-view-model";
import { formatCandidateReviewDate } from "@/features/roles/candidate-profile-view-model";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";

import { CandidateDecisionControls } from "./candidate-decision-controls";
import {
  useCriterionCorrections,
  type RowCriterionCorrections,
} from "./use-criterion-corrections";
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
  /** PRO-344. Where this card sits in the page, stored with a decision. */
  presentation: SourcingResultsDecisionPresentation;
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
  corrections,
  requirementLabels,
  row,
  run,
  t,
  tc,
}: Readonly<{
  corrections: RowCriterionCorrections;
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
              <WhyChips
                corrections={corrections}
                requirementLabels={requirementLabels}
                row={row}
                t={t}
              />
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

function CollectionNotes({
  evidence,
  tc,
}: Readonly<{
  evidence: readonly CandidateReviewProfile["collectionEvidence"][keyof CandidateReviewProfile["collectionEvidence"]][];
  tc: CandidateCardTranslate;
}>) {
  return (
    <>
      {evidence.map((block, index) => (
        <div key={index}>
          {block.omittedByLimitCount !== null &&
          block.omittedByLimitCount > 0 ? (
            <p className="text-sm text-muted-foreground">
              {tc("omittedHistory", { count: block.omittedByLimitCount })}
            </p>
          ) : null}
          {block.invalidWithinLimitCount !== null &&
          block.invalidWithinLimitCount > 0 ? (
            <p className="text-sm text-muted-foreground">
              {tc("invalidHistory", { count: block.invalidWithinLimitCount })}
            </p>
          ) : null}
        </div>
      ))}
    </>
  );
}

function Experience({
  asOfUtc,
  locale,
  profile,
  tc,
}: Readonly<{
  asOfUtc: string;
  locale: string;
  profile: CandidateReviewProfile;
  tc: CandidateCardTranslate;
}>) {
  const groups = groupEmployerStints(
    profile.currentEmployment,
    profile.pastEmployment,
    asOfUtc,
  );

  function durationText(duration: CandidateCardDuration | null): string | null {
    if (duration === null) return null;
    if (duration.years > 0 && duration.months > 0) {
      return tc("duration.yearsMonths", {
        months: duration.months,
        years: duration.years,
      });
    }
    if (duration.years > 0) {
      return tc("duration.years", { years: duration.years });
    }
    return tc("duration.months", { months: duration.months });
  }

  function roleRange(role: CandidateCardRole): string {
    const start =
      formatCandidateReviewDate(role.startDate, locale) ?? tc("unknownStart");
    let end: string;
    if (role.endDate !== null) {
      end = formatCandidateReviewDate(role.endDate, locale) ?? tc("unknownEnd");
    } else if (role.current) {
      end = tc("now");
    } else {
      end = tc("unknownEnd");
    }
    const duration = durationText(role.duration);
    return duration === null
      ? tc("range", { end, start })
      : tc("rangeWithDuration", { duration, end, start });
  }

  return (
    <section className="space-y-2">
      <h4 className="type-section-title">{tc("experience")}</h4>
      {groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tc("noWorkHistory")}</p>
      ) : (
        <ul className="space-y-3">
          {groups.map((group, index) => (
            <li
              className="min-w-0"
              key={`${group.employerName ?? ""}-${index}`}
            >
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted type-caption font-semibold text-muted-foreground"
                >
                  {group.initials ?? <Building2Icon className="size-3.5" />}
                </span>
                <p className="min-w-0 font-medium break-words">
                  {group.employerName ?? tc("unknownCompany")}
                </p>
              </div>
              <ul className="mt-1 ml-3 space-y-1 border-l pl-4">
                {group.roles.map((role, roleIndex) => (
                  <li
                    className="min-w-0"
                    key={`${role.title ?? ""}-${roleIndex}`}
                  >
                    <p className="break-words">
                      {role.title ?? tc("unknownTitle")}
                    </p>
                    <p className="type-caption text-muted-foreground">
                      {roleRange(role)}
                    </p>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <CollectionNotes
        evidence={[
          profile.collectionEvidence.currentEmployment,
          profile.collectionEvidence.pastEmployment,
        ]}
        tc={tc}
      />
    </section>
  );
}

function Education({
  locale,
  profile,
  tc,
}: Readonly<{
  locale: string;
  profile: CandidateReviewProfile;
  tc: CandidateCardTranslate;
}>) {
  return (
    <section className="space-y-2">
      <h4 className="type-section-title">{tc("education")}</h4>
      {profile.schools.length === 0 ? (
        <p className="text-sm text-muted-foreground">{tc("noEducation")}</p>
      ) : (
        <ul className="space-y-3">
          {profile.schools.map((school, index) => (
            <li className="min-w-0" key={`${school.name}-${index}`}>
              <p className="font-medium break-words">{school.name}</p>
              {school.startDate === null && school.endDate === null ? null : (
                <p className="type-caption text-muted-foreground">
                  {tc("range", {
                    end:
                      formatCandidateReviewDate(school.endDate, locale) ??
                      tc("unknownEnd"),
                    start:
                      formatCandidateReviewDate(school.startDate, locale) ??
                      tc("unknownStart"),
                  })}
                </p>
              )}
              {school.degree === null ? null : (
                <p className="text-sm break-words whitespace-pre-wrap">
                  {school.degree}
                </p>
              )}
              {school.location === null ? null : (
                <p className="text-sm break-words whitespace-pre-wrap text-muted-foreground">
                  {school.location}
                </p>
              )}
              {school.description === null ? null : (
                <p className="mt-1 text-sm break-words whitespace-pre-wrap">
                  {school.description}
                </p>
              )}
              {(school.degree !== null && school.degreeTruncated === true) ||
              (school.location !== null && school.locationTruncated === true) ||
              (school.description !== null &&
                school.descriptionTruncated === true) ? (
                <p className="type-caption text-muted-foreground">
                  {tc("shortenedText")}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {profile.richerDetailsSaved ? null : (
        <p className="text-sm text-muted-foreground">{tc("detailsNotSaved")}</p>
      )}
      <CollectionNotes
        evidence={[profile.collectionEvidence.schools]}
        tc={tc}
      />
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
  presentation,
  requirementLabels,
  review,
  roleId,
  row,
  run,
  t,
  threadId,
}: CandidateCardProps) {
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const locale = useLocale();
  const headingId = useId();
  const criterionCorrections = useCriterionCorrections();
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
        corrections={criterionCorrections.draftsOf(row)}
        onDecided={(decision) => {
          criterionCorrections.markDecided(row.resultId);
          onDecided?.(decision);
        }}
        presentation={presentation}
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
            corrections={criterionCorrections.forRow(row)}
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
              <Experience
                asOfUtc={asOfUtc}
                locale={locale}
                profile={profile}
                tc={tc}
              />
              <Education locale={locale} profile={profile} tc={tc} />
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
