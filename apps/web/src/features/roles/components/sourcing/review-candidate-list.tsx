"use client";

import { useTranslations } from "next-intl";

import {
  candidateStatus,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateDecisionRefusalCaption } from "./candidate-decision-refusal";
import { useCandidateDecisionSaves } from "./candidate-decision-saves";
import {
  CandidateStatus,
  CandidateStatusIcon,
  checklistScoreText,
  matchText,
} from "./results-evidence";

const currentItemAriaValue = "true" as const;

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
  onSelect: (resultId: string) => void;
  roleId: string;
  rows: readonly SourcingResultsRowView[];
  run: SourcingResultsRunView;
  selectedId: string | null;
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const saves = useCandidateDecisionSaves();
  const isChecklist = run.kind === "checklist";
  const tabStopId = rows.some((row) => row.resultId === selectedId)
    ? selectedId
    : (rows[0]?.resultId ?? null);
  return (
    <section aria-label={t("review.listLabel")}>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => {
          const status = candidateStatus(row, saves.decisionFor(row.resultId));
          const refusal = saves.refusalFor(row.resultId);
          const isSelected = row.resultId === selectedId;
          return (
            <li key={row.resultId}>
              <button
                aria-current={isSelected ? currentItemAriaValue : undefined}
                aria-describedby={isSelected ? describedBy : undefined}
                className="flex min-h-11 w-full items-start justify-between gap-3 rounded-lg border-2 border-transparent px-3 py-2 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-muted"
                data-slot="review-candidate-item"
                onClick={() => onSelect(row.resultId)}
                tabIndex={row.resultId === tabStopId ? 0 : -1}
                type="button"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium break-words">
                    {row.fullName}
                  </span>
                  <span className="flex items-start gap-1.5 type-caption text-muted-foreground">
                    <span className="mt-0.5">
                      <CandidateStatusIcon status={status} />
                    </span>
                    <span className="min-w-0 break-words">
                      <CandidateStatus
                        fullyScored={row.fullyScored}
                        linked={false}
                        roleId={roleId}
                        runStatus={run.status}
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
        })}
      </ul>
    </section>
  );
}
