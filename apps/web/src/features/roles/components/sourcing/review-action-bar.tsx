"use client";

import { useTranslations } from "next-intl";

import {
  decisionControlsShown,
  type SourcingResultsDecisionView,
  type SourcingResultsReviewRunView,
  type SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";

import {
  CandidateDecisionControls,
  type CandidateDecisionShortcuts,
} from "./candidate-decision-controls";

/**
 * PRO-370. The Focus detail pane's Reject and "Approve and next", through the
 * same controls the Cards view mounts, or the stored decision in their place.
 * It is the last thing in the pane and sticks to the bottom of the screen on a
 * phone, so a long profile never pushes the decision out of reach. Nothing
 * renders where the commands would refuse the row.
 *
 * `decision` is the receipt of a decision made here a moment ago, which the
 * refreshed page may not carry yet. The controls are keyed by candidate, so
 * each one starts with its own idempotency key and state. `shortcuts` hands the
 * Focus view's keyboard shortcuts what they act on, and the hints to print.
 */
export function ReviewActionBar({
  decision,
  onDecided,
  review,
  roleId,
  row,
  runId,
  shortcuts,
  threadId,
}: Readonly<{
  decision: SourcingResultsDecisionView | null;
  onDecided: (decision: SourcingResultsDecisionView) => void;
  review: SourcingResultsReviewRunView | null;
  roleId: string;
  row: SourcingResultsRowView;
  runId: string;
  shortcuts?: CandidateDecisionShortcuts | undefined;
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
        approveLabel={t("review.approveAndNext")}
        key={row.resultId}
        onDecided={onDecided}
        reasons={review.rejectionReasons}
        roleId={roleId}
        row={decision === null ? row.review : { ...row.review, decision }}
        runId={runId}
        shortcuts={shortcuts}
        threadId={threadId}
      />
    </div>
  );
}
