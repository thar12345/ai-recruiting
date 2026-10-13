"use client";

import { useCallback, useState } from "react";

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type { SourcingResultsRowView } from "@/features/roles/sourcing-results-view-model";

/** What a row's verdict chips need to offer a correction and show one. */
export type RowCriterionCorrections = Readonly<{
  /** The chips offer "Disagree" only while the row can still be decided. */
  editable: boolean;
  drafts: ReadonlyMap<string, CriterionCorrectionDraft>;
  onChange: (
    criterionEvaluationId: string,
    draft: CriterionCorrectionDraft | null,
  ) => void;
}>;

/**
 * PRO-347. The verdicts a Member has disagreed with, by criterion, until
 * Approve or Reject sends them. A criterion id belongs to one row, so one map
 * serves every candidate the view shows. A row decided from this screen stops
 * being editable at once, before the refreshed page shows what was stored.
 */
export function useCriterionCorrections() {
  const [drafts, setDrafts] = useState<
    ReadonlyMap<string, CriterionCorrectionDraft>
  >(() => new Map());
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());

  const change = useCallback(
    (criterionEvaluationId: string, draft: CriterionCorrectionDraft | null) =>
      setDrafts((previous) => {
        const next = new Map(previous);
        if (draft === null) next.delete(criterionEvaluationId);
        else next.set(criterionEvaluationId, draft);
        return next;
      }),
    [],
  );
  const markDecided = useCallback(
    (resultId: string) =>
      setDecided((previous) => new Set(previous).add(resultId)),
    [],
  );

  /** The row's chips, or null when it has none to correct. */
  const forRow = (row: SourcingResultsRowView): RowCriterionCorrections => ({
    drafts,
    editable:
      row.review !== null &&
      row.review.reviewable &&
      row.review.decision === null &&
      !decided.has(row.resultId),
    onChange: change,
  });

  /** The row's drafts in criterion order, for Approve or Reject to send. */
  const draftsOf = (row: SourcingResultsRowView) =>
    (row.review?.criteria ?? []).flatMap((criterion) => {
      const draft = drafts.get(criterion.criterionEvaluationId);
      return draft === undefined ? [] : [draft];
    });

  return { draftsOf, forRow, markDecided };
}
