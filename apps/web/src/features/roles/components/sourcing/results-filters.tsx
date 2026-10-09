import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type {
  SourcingResultsPageQuery,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import type { Translate } from "./results-evidence";

/** Whether any filter narrows the run's rows: the Clear control and the
 * "no matching candidates" empty state both read this one answer. The legacy
 * Tier filter is hidden for a checklist run, which has Match/Near-miss tabs. */
export function hasActiveResultsFilters(
  query: SourcingResultsPageQuery,
  hideTier: boolean,
): boolean {
  return (
    query.company !== null ||
    (!hideTier && query.tier !== "all") ||
    query.score !== "all" ||
    query.review !== "all"
  );
}

export function ResultsFilters({
  query,
  view,
  navigate,
  t,
  busy,
  hideTier,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
  /** S1 (PRO-300): a checklist run's own Match/Near-miss tabs replace the
   * legacy Tier filter, which the database also refuses alongside a band. */
  hideTier: boolean;
}>) {
  const companyOptions = [...view.companyOptions];
  if (
    query.company !== null &&
    !companyOptions.some((item) => item.value === query.company)
  ) {
    companyOptions.push({
      value: query.company,
      label: t("results.filters.unknownSelectedCompany"),
    });
  }
  const change = (patch: Partial<SourcingResultsPageQuery>) =>
    navigate({ ...query, ...patch, page: 1 });
  const hasFilters = hasActiveResultsFilters(query, hideTier);
  const companyItems = [
    { value: "all", label: t("results.filters.all") },
    ...companyOptions.map((option) => ({
      value: option.value,
      label:
        option.value === "unknown"
          ? t("results.filters.companyNotRecorded")
          : option.label,
    })),
  ];
  const tierItems = [
    { value: "all", label: t("results.filters.all") },
    ...([1, 2, 3] as const).map((tier) => ({
      value: String(tier),
      label: t("results.tier.value", { tier }),
    })),
    { value: "not_fully_scored", label: t("results.tier.notFullyScored") },
  ];
  const scoreItems = [
    { value: "all", label: t("results.filters.all") },
    { value: "80_plus", label: t("results.filters.score80Plus") },
    { value: "50_to_80", label: t("results.filters.score50To80") },
    { value: "below_50", label: t("results.filters.scoreBelow50") },
  ];
  const reviewItems = [
    { value: "all", label: t("results.filters.all") },
    { value: "undecided", label: t("results.filters.decisionUndecided") },
    { value: "approved", label: t("results.filters.decisionApproved") },
    { value: "rejected", label: t("results.filters.decisionRejected") },
  ];
  const pageSizeItems = ([25, 50, 100] as const).map((size) => ({
    value: String(size),
    label: String(size),
  }));
  return (
    <div
      className="flex flex-wrap items-end gap-3"
      role="group"
      aria-label={t("results.filters.title")}
    >
      <div className="min-w-40 flex-1 space-y-1 sm:max-w-64">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-company"
        >
          {t("results.filters.company")}
        </label>
        <Select
          disabled={busy}
          items={companyItems}
          value={query.company ?? "all"}
          onValueChange={(value) =>
            change({ company: value === "all" ? null : value })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-company"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {companyItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {hideTier ? null : (
        <div className="min-w-36 space-y-1">
          <label
            className="type-label font-medium"
            htmlFor="sourcing-results-tier"
          >
            {t("results.filters.tier")}
          </label>
          <Select
            disabled={busy}
            items={tierItems}
            value={query.tier}
            onValueChange={(value) =>
              change({ tier: value as SourcingResultsPageQuery["tier"] })
            }
          >
            <SelectTrigger
              className="w-full"
              id="sourcing-results-tier"
              size="sm"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {tierItems.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <div className="min-w-40 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-score"
        >
          {t("results.filters.score")}
        </label>
        <Select
          disabled={busy}
          items={scoreItems}
          value={query.score}
          onValueChange={(value) =>
            change({ score: value as SourcingResultsPageQuery["score"] })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-score"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {scoreItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-36 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-review"
        >
          {t("results.filters.decision")}
        </label>
        <Select
          disabled={busy}
          items={reviewItems}
          value={query.review}
          onValueChange={(value) =>
            change({ review: value as SourcingResultsPageQuery["review"] })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-review"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {reviewItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-32 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-size"
        >
          {t("results.filters.pageSize")}
        </label>
        <Select
          disabled={busy}
          items={pageSizeItems}
          value={String(query.pageSize)}
          onValueChange={(value) =>
            change({
              pageSize: Number(value) as SourcingResultsPageQuery["pageSize"],
            })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-size"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageSizeItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {hasFilters ? (
        <Button
          disabled={busy}
          onClick={() =>
            change({ company: null, tier: "all", score: "all", review: "all" })
          }
          size="sm"
          type="button"
          variant="outline"
        >
          {t("results.filters.clear")}
        </Button>
      ) : null}
    </div>
  );
}
