"use client";

import type { ReactNode, Ref } from "react";

import type { CandidateReviewProfile } from "@provena/application";
import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { personInitials } from "@/features/roles/candidate-card-view-model";
import {
  candidateStatus,
  type SourcingResultsDecisionView,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";

import {
  CandidateEducation,
  CandidateExperience,
} from "./candidate-profile-sections";
import {
  CandidateStatus,
  CandidateStatusIcon,
  ChecklistEvidenceList,
  checklistScoreText,
  matchOrScoreColumnKey,
  matchText,
  reasonText,
  tenureText,
  tierText,
  trajectoryText,
} from "./results-evidence";
import type { CandidateDecisionShortcuts } from "./candidate-decision-controls";
import { ReviewActionBar } from "./review-action-bar";

/** PRO-371. Previous and Next beside Back: the same move J and K make. They
 * stop at the ends of the page, and wait while a decision is being saved. */
export type ReviewDetailStepper = Readonly<{
  disabled: boolean;
  hasNext: boolean;
  hasPrevious: boolean;
  nextHint: ReactNode;
  onStep: (step: 1 | -1) => void;
  previousHint: ReactNode;
}>;

const termClassName = "type-caption text-muted-foreground";
const valueClassName = "min-w-0 break-words";

/**
 * PRO-370. The Focus view's selected candidate: who they are, the score, how
 * they stand against the checklist (or, for a run with no checklist, Match,
 * Tier and Reason), their saved experience and education, and the decision
 * controls last. The heading takes focus when a decision moves the Member to
 * the next candidate. The Back button only shows where the list and this pane
 * stack, on a phone.
 *
 * PRO-371. Previous and Next step through the page. `shortcuts` reaches the
 * decision controls, which print the Focus view's keyboard hints.
 */
export function ReviewCandidateDetail({
  asOfUtc,
  decision,
  headingRef,
  notOnPage,
  onBack,
  onDecided,
  requirementLabels,
  review,
  roleId,
  row,
  run,
  shortcuts,
  stepper,
  threadId,
}: Readonly<{
  asOfUtc: string;
  decision: SourcingResultsDecisionView | null;
  headingRef: Ref<HTMLHeadingElement>;
  notOnPage: boolean;
  onBack: () => void;
  onDecided: (decision: SourcingResultsDecisionView) => void;
  requirementLabels: Readonly<Record<string, string>>;
  review: SourcingResultsReviewRunView | null;
  roleId: string;
  row: SourcingResultsRowView;
  run: SourcingResultsRunView;
  shortcuts?: CandidateDecisionShortcuts | undefined;
  stepper: ReviewDetailStepper;
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const tc = useTranslations("Product.Role.sourcing.candidateCard");
  const isChecklist = run.kind === "checklist";
  const profile: CandidateReviewProfile | null =
    row.review?.profile?.status === "loaded"
      ? row.review.profile.profile
      : null;
  const stored = decision ?? row.review?.decision ?? null;
  const status = candidateStatus(row, stored);

  return (
    <section
      aria-label={t("review.detailLabel")}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="lg:hidden"
          onClick={onBack}
          size="sm"
          type="button"
          variant="ghost"
        >
          <ArrowLeftIcon aria-hidden="true" data-icon="inline-start" />
          {t("review.back")}
        </Button>
        <div className="ml-auto flex items-center gap-2">
          <Button
            disabled={stepper.disabled || !stepper.hasPrevious}
            onClick={() => stepper.onStep(-1)}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("review.previous")}
            {stepper.previousHint}
          </Button>
          <Button
            disabled={stepper.disabled || !stepper.hasNext}
            onClick={() => stepper.onStep(1)}
            size="sm"
            type="button"
            variant="outline"
          >
            {t("review.next")}
            {stepper.nextHint}
          </Button>
        </div>
      </div>
      {notOnPage ? (
        <p className="type-caption text-muted-foreground">
          {t("review.notOnPage")}
        </p>
      ) : null}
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
          <h3
            className="type-card-title break-words outline-none"
            ref={headingRef}
            tabIndex={-1}
          >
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
      {stored === null ? (
        <p className="flex items-start gap-2">
          <span className="mt-0.5">
            <CandidateStatusIcon status={status} />
          </span>
          <span className="min-w-0 break-words">
            <CandidateStatus
              fullyScored={row.fullyScored}
              roleId={roleId}
              runStatus={run.status}
              status={status}
              t={t}
              threadId={threadId}
            />
          </span>
        </p>
      ) : null}
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
        <dt className={termClassName}>
          {t(matchOrScoreColumnKey(isChecklist))}
        </dt>
        <dd className={valueClassName}>
          {isChecklist ? checklistScoreText(t, row) : matchText(t, row)}
          {isChecklist && row.notFullyScored ? (
            <span className="block type-caption text-muted-foreground">
              {t("results.tier.notFullyScored")}
            </span>
          ) : null}
        </dd>
        <dt className={termClassName}>{t("results.columns.trajectory")}</dt>
        <dd className={valueClassName}>{trajectoryText(t, row)}</dd>
        <dt className={termClassName}>{t("results.columns.tenure")}</dt>
        <dd className={valueClassName}>{tenureText(t, row)}</dd>
      </dl>
      {isChecklist ? (
        <section className="space-y-2">
          <h4 className="type-section-title">{t("review.againstChecklist")}</h4>
          <ChecklistEvidenceList
            requirementLabels={requirementLabels}
            row={row}
            t={t}
          />
        </section>
      ) : (
        <section className="space-y-2">
          <h4 className="type-section-title">{tc("evidence")}</h4>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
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
          </dl>
        </section>
      )}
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
      <ReviewActionBar
        decision={decision}
        onDecided={onDecided}
        review={review}
        roleId={roleId}
        row={row}
        runId={run.id}
        shortcuts={shortcuts}
        threadId={threadId}
      />
    </section>
  );
}
