"use client";

import type { ReactNode, Ref } from "react";

import { useTranslations } from "next-intl";

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import {
  decisionControlsShown,
  type SourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionControls } from "./candidate-decision-controls";

/**
 * PRO-370. The Focus detail pane's Reject and "Approve and next", through the
 * same controls the Cards view mounts, or the stored decision in their place.
 * It is the last thing in the pane and sticks to the bottom of the screen on a
 * phone, so a long profile never pushes the decision out of reach. Nothing
 * renders where the commands would refuse the row.
 *
 * `decision` is the receipt of a decision made here a moment ago, which the
 * refreshed page may not carry yet. The controls are keyed by candidate, so
 * each one starts with its own idempotency key and state.
 *
 * `presentation` is where the candidate sits in the Focus view and
 * `corrections` the verdicts the Member disagreed with, both stored with the
 * decision. The trigger refs are the seam for a keyboard shortcut that presses
 * Approve or Reject, which print their hint and report when a decision is
 * being saved.
 */
export function ReviewActionBar({
  approveHint,
  approveTriggerRef,
  corrections,
  decision,
  onDecided,
  onPendingChange,
  presentation,
  rejectHint,
  rejectTriggerRef,
  review,
  roleId,
  row,
  runId,
  threadId,
}: Readonly<{
  approveHint?: ReactNode;
  approveTriggerRef?: Ref<HTMLButtonElement> | undefined;
  corrections: readonly CriterionCorrectionDraft[];
  decision: SourcingResultsDecisionView | null;
  onDecided: (decision: SourcingResultsDecisionView) => void;
  onPendingChange?: ((pending: boolean) => void) | undefined;
  presentation: SourcingResultsDecisionPresentation;
  rejectHint?: ReactNode;
  rejectTriggerRef?: Ref<HTMLButtonElement> | undefined;
  review: SourcingResultsReviewRunView | null;
  roleId: string;
  row: SourcingResultsRowView;
  runId: string;
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  if (
    review === null ||
    row.review === null ||
    !decisionControlsShown(review, row)
  ) {
    return null;
  }
  return (
    <div className="sticky bottom-0 z-10 border-t bg-card py-3 lg:static lg:border-t-0 lg:py-0">
      <CandidateDecisionControls
        approveHint={approveHint}
        approveLabel={t("review.approveAndNext")}
        approveTriggerRef={approveTriggerRef}
        corrections={corrections}
        key={row.resultId}
        onDecided={onDecided}
        onPendingChange={onPendingChange}
        presentation={presentation}
        reasons={review.rejectionReasons}
        rejectHint={rejectHint}
        rejectTriggerRef={rejectTriggerRef}
        roleId={roleId}
        row={decision === null ? row.review : { ...row.review, decision }}
        runId={runId}
        threadId={threadId}
      />
    </div>
  );
}
