"use client";

import { memo } from "react";

import { useTranslations } from "next-intl";

import {
  candidateStatus,
  reviewCandidateItemKey,
  type SourcingResultsDecisionView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionRefusalCaption } from "./candidate-decision-refusal";
import {
  useCandidateDecisionSaves,
  type CandidateDecisionRefusal,
} from "./candidate-decision-saves";
import {
  CandidateStatus,
  CandidateStatusIcon,
  checklistScoreText,
  matchText,
} from "./results-evidence";

const currentItemAriaValue = "true" as const;

type ReviewCandidateItemProps = Readonly<{
  decision: SourcingResultsDecisionView | null;
  describedBy: string | undefined;
  isChecklist: boolean;
  isSelected: boolean;
  isTabStop: boolean;
  onSelect: (resultId: string) => void;
  refusal: CandidateDecisionRefusal | null;
  roleId: string;
  row: SourcingResultsRowView;
  runStatus: string;
  threadId: string | null;
}>;

function sameItem(
  previous: ReviewCandidateItemProps,
  next: ReviewCandidateItemProps,
): boolean {
  return (
    previous.describedBy === next.describedBy &&
    previous.isChecklist === next.isChecklist &&
    previous.isSelected === next.isSelected &&
    previous.isTabStop === next.isTabStop &&
    previous.onSelect === next.onSelect &&
    previous.roleId === next.roleId &&
    previous.runStatus === next.runStatus &&
    previous.threadId === next.threadId &&
    reviewCandidateItemKey(
      previous.row,
      previous.decision,
      previous.refusal,
    ) === reviewCandidateItemKey(next.row, next.decision, next.refusal)
  );
}

/** One candidate's button. A page holds up to 100 and a decision, a choice or
 * a save touches one or two, so the others are compared by value and left
 * alone. */
const ReviewCandidateItem = memo(function ReviewCandidateItem({
  decision,
  describedBy,
  isChecklist,
  isSelected,
  isTabStop,
  onSelect,
  refusal,
  roleId,
  row,
  runStatus,
  threadId,
}: ReviewCandidateItemProps) {
  const t = useTranslations("Product.Role.sourcing");
  const status = candidateStatus(row, decision);
  return (
    <li>
      <button
        aria-current={isSelected ? currentItemAriaValue : undefined}
        aria-describedby={isSelected ? describedBy : undefined}
        className="flex min-h-11 w-full items-start justify-between gap-3 rounded-lg border-2 border-transparent px-3 py-2 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-muted"
        data-slot="review-candidate-item"
        onClick={() => onSelect(row.resultId)}
        tabIndex={isTabStop ? 0 : -1}
        type="button"
      >
        <span className="min-w-0 flex-1">
          <span className="block font-medium break-words">{row.fullName}</span>
          <span className="flex items-start gap-1.5 type-caption text-muted-foreground">
            <span className="mt-0.5">
              <CandidateStatusIcon status={status} />
            </span>
            <span className="min-w-0 break-words">
              <CandidateStatus
                fullyScored={row.fullyScored}
                linked={false}
                roleId={roleId}
                runStatus={runStatus}
                status={status}
                t={t}
                threadId={threadId}
              />
            </span>
          </span>
          {refusal === null ? null : (
            <CandidateDecisionRefusalCaption refusal={refusal} />
          )}
        </span>
        <span className="shrink-0 type-caption text-muted-foreground">
          {isChecklist ? checklistScoreText(t, row) : matchText(t, row)}
        </span>
      </button>
    </li>
  );
}, sameItem);

/**
 * PRO-370. The Focus view's candidates, one button per row: name, status in
 * words beside its icon, and score. The selected row is `aria-current`, which
 * a screen reader announces and the border and fill show; the status never
 * rests on colour. A decision the Member just confirmed shows at once, and one
 * the server refused says so under the candidate's status (PRO-430).
 *
 * An Also-in status keeps its words but not its link: the row is the button,
 * and the detail pane carries the link.
 *
 * PRO-371. The list is one Tab stop: the selected row (the first when none is)
 * is in the tab order and the others are reached with J and K or the arrow
 * keys, which move the selection. `describedBy` names the shortcut
 * description the selected row is announced with.
 */
export function ReviewCandidateList({
  describedBy,
  onSelect,
  roleId,
  rows,
  run,
  selectedId,
  threadId,
}: Readonly<{
  describedBy?: string | undefined;
  /** Called with the chosen candidate. It should keep its identity from one
   * render to the next, or every item draws again. */
  onSelect: (resultId: string) => void;
  roleId: string;
  rows: readonly SourcingResultsRowView[];
  run: SourcingResultsRunView;
  selectedId: string | null;
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const saves = useCandidateDecisionSaves();
  const tabStopId = rows.some((row) => row.resultId === selectedId)
    ? selectedId
    : (rows[0]?.resultId ?? null);
  return (
    <section aria-label={t("review.listLabel")}>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => (
          <ReviewCandidateItem
            decision={saves.decisionFor(row.resultId)}
            describedBy={describedBy}
            isChecklist={run.kind === "checklist"}
            isSelected={row.resultId === selectedId}
            isTabStop={row.resultId === tabStopId}
            key={row.resultId}
            onSelect={onSelect}
            refusal={saves.refusalFor(row.resultId)}
            roleId={roleId}
            row={row}
            runStatus={run.status}
            threadId={threadId}
          />
        ))}
      </ul>
    </section>
  );
}
