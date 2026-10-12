"use client";

import { useTranslations } from "next-intl";

import {
  candidateStatus,
  type SourcingResultsDecisionView,
  type SourcingResultsRowView,
  type SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";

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
 * rests on colour. `decisions` holds receipts of decisions made here, which
 * win over the stored one until the refreshed page carries it.
 *
 * An Also-in status keeps its words but not its link: the row is the button,
 * and the detail pane carries the link.
 */
export function ReviewCandidateList({
  decisions,
  onSelect,
  roleId,
  rows,
  run,
  selectedId,
  threadId,
}: Readonly<{
  decisions: ReadonlyMap<string, SourcingResultsDecisionView>;
  onSelect: (resultId: string) => void;
  roleId: string;
  rows: readonly SourcingResultsRowView[];
  run: SourcingResultsRunView;
  selectedId: string | null;
  threadId: string | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const isChecklist = run.kind === "checklist";
  return (
    <section aria-label={t("review.listLabel")}>
      <ul className="flex flex-col gap-1">
        {rows.map((row) => {
          const status = candidateStatus(
            row,
            decisions.get(row.resultId) ?? row.review?.decision ?? null,
          );
          return (
            <li key={row.resultId}>
              <button
                aria-current={
                  row.resultId === selectedId ? currentItemAriaValue : undefined
                }
                className="flex min-h-11 w-full items-start justify-between gap-3 rounded-lg border-2 border-transparent px-3 py-2 text-left hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-muted"
                onClick={() => onSelect(row.resultId)}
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
