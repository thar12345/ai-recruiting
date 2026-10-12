import {
  toSourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateCard } from "./candidate-card";
import { hasActiveResultsFilters } from "./results-filters";
import type { Translate } from "./results-evidence";
import { ResultsEmptyCard } from "./results-table";

/**
 * PRO-331. The loaded page's rows as profile cards, or the same empty state
 * the table shows. Everything around it (summary, tabs, filters, pagination)
 * is the shell's, shared with the table.
 */
export function CandidateCardGrid({
  query,
  roleId,
  t,
  threadId,
  view,
  requirementLabels,
  review,
  asOfUtc,
  onDecided,
}: Readonly<{
  query: SourcingResultsPageQuery;
  roleId: string;
  t: Translate;
  threadId: string | null;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  requirementLabels: Readonly<Record<string, string>>;
  review: SourcingResultsReviewRunView | null;
  asOfUtc: string;
  onDecided?: ((decision: SourcingResultsDecisionView) => void) | undefined;
}>) {
  const isChecklist = view.run.kind === "checklist";
  if (view.rows.length === 0) {
    const filtered =
      view.pagination.totalCount === 0 &&
      hasActiveResultsFilters(query, isChecklist);
    return (
      <ResultsEmptyCard
        description={
          filtered
            ? t("results.filters.noMatchesDescription")
            : isChecklist
              ? t("results.band.emptyDescription")
              : t("results.emptyAfterRunDescription")
        }
        title={
          filtered
            ? t("results.filters.noMatchesTitle")
            : isChecklist
              ? t("results.band.emptyTitle")
              : t("results.emptyAfterRunTitle")
        }
      />
    );
  }
  return (
    <ul
      aria-label={t("results.caption", {
        returnedCount: view.run.returnedCount,
      })}
      className="grid list-none gap-4 p-0 sm:grid-cols-2 xl:grid-cols-3"
    >
      {view.rows.map((row, index) => (
        <li className="min-w-0" key={row.resultId}>
          <CandidateCard
            asOfUtc={asOfUtc}
            onDecided={onDecided}
            presentation={toSourcingResultsDecisionPresentation(
              query,
              view.pagination,
              index + 1,
            )}
            requirementLabels={requirementLabels}
            review={review}
            roleId={roleId}
            row={row}
            run={view.run}
            t={t}
            threadId={threadId}
          />
        </li>
      ))}
    </ul>
  );
}
