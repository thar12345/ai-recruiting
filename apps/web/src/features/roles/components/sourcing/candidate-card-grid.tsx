import {
  toSourcingResultsDecisionPresentation,
  type SourcingResultsDecisionView,
  type SourcingResultsPageQuery,
  type SourcingResultsReviewRunView,
  type SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import { CandidateCard } from "./candidate-card";
import type { Translate } from "./results-evidence";
import { ResultsPageEmpty } from "./results-empty";

/**
 * PRO-331. The loaded page's rows as profile cards, or the same empty state
 * the Focus view shows. Everything around it (summary, tabs, filters,
 * pagination) is the shell's, shared with the Focus view.
 */
export function CandidateCardGrid({
  focusHref,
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
  /** The Focus view with one candidate selected. */
  focusHref: (resultId: string) => string;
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
  if (view.rows.length === 0) {
    return <ResultsPageEmpty query={query} t={t} view={view} />;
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
            focusHref={focusHref(row.resultId)}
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
