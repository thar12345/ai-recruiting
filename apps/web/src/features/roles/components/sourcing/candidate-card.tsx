"use client";

import type { CandidateReviewProfile } from "@provena/application";
import { useTranslations } from "next-intl";

import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionControls } from "./candidate-decision-controls";
import { CandidateProfileCard } from "./candidate-profile-card";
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
    <CandidateProfileCard
      asOfUtc={asOfUtc}
      evidence={
        <MatchEvidence
          corrections={criterionCorrections.forRow(row)}
          requirementLabels={requirementLabels}
          row={row}
          run={run}
          t={t}
          tc={tc}
        />
      }
      footer={footer}
      fullName={row.fullName}
      headline={row.headline}
      linkedinLabel={t("results.linkedinLink", { name: row.fullName })}
      linkedinUrl={row.linkedinUrl}
      profile={profile}
    />
  );
}
