import { UsersIcon } from "lucide-react";

import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";

import type {
  SourcingResultsPageQuery,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import type { Translate } from "./results-evidence";
import { hasActiveResultsFilters } from "./results-filters";

export function ResultsEmptyCard({
  description,
  title,
}: Readonly<{ description: string; title: string }>) {
  return (
    <Empty className="min-h-36 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UsersIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

/**
 * The page with no rows, in both review views: filters that match nothing, a
 * band with no candidates, or a run that returned none. Filters and Clear stay
 * in the toolbar above it.
 */
export function ResultsPageEmpty({
  query,
  t,
  view,
}: Readonly<{
  query: SourcingResultsPageQuery;
  t: Translate;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
}>) {
  const isChecklist = view.run.kind === "checklist";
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
