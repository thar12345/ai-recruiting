import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

import type {
  SourcingResultsPageQuery,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";

import type { Translate } from "./results-evidence";

/** S1 (PRO-300). The Matches / Near-misses tabs above a checklist run's own
 * candidates: `band` is already resolved (never "all") by the caller, and
 * counts come from the run summary, independent of the requested band or
 * visible page. */
export function ResultsBandTabs({
  band,
  busy,
  navigate,
  query,
  t,
  view,
}: Readonly<{
  band: "match" | "near_miss";
  busy: boolean;
  navigate: (next: SourcingResultsPageQuery) => void;
  query: SourcingResultsPageQuery;
  t: Translate;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
}>) {
  return (
    <Tabs
      value={band}
      onValueChange={(value) =>
        navigate({
          ...query,
          band: value as "match" | "near_miss",
          page: 1,
          tier: "all",
        })
      }
    >
      <TabsList aria-label={t("results.band.tabsLabel")}>
        <TabsTrigger value="match" disabled={busy} className="px-3">
          {t("results.band.matchWithCount", { count: view.run.matchCount })}
        </TabsTrigger>
        <TabsTrigger value="near_miss" disabled={busy} className="px-3">
          {t("results.band.nearMissWithCount", {
            count: view.run.nearMissCount,
          })}
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
}
