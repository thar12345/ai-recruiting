"use client";

import type { SourcingRunRouteProgress } from "@provena/contracts/browser";
import { useTranslations } from "next-intl";

/**
 * Why a route dispatches a different limit than its planned share: a company
 * cohort that matched nobody, or too few people, gives its rows to the other
 * routes before any person Search runs. When the cohort condition alone was
 * also counted, the message says whether the cohort itself had too few people
 * or the route's own filters excluded them.
 */
export function SourcingRunRouteAllocation({
  route,
}: Readonly<{ route: SourcingRunRouteProgress }>) {
  const t = useTranslations("Product.Role.sourcing.live.routes.allocation");
  const allocation = route.allocation;
  if (allocation === null || allocation.reason === "unchanged") return null;
  const released = allocation.plannedLimit - allocation.effectiveLimit;
  const recentlyLeftMonths =
    route.cohortPlan?.employment === "recently_left"
      ? route.cohortPlan.leftWithinMonths
      : null;
  const message = (() => {
    switch (allocation.reason) {
      case "released_empty_cohort":
        return t("releasedEmptyCohort", { planned: allocation.plannedLimit });
      case "released_empty_pool": {
        const values = {
          cohort: allocation.cohortPoolTotal ?? 0,
          count: allocation.personPoolTotal ?? 0,
          minimum: allocation.minimumLimit,
          months: recentlyLeftMonths ?? 0,
          planned: allocation.plannedLimit,
        };
        switch (allocation.emptyPoolCause) {
          case "cohort_pool_below_minimum":
            return recentlyLeftMonths === null
              ? t("cohortBelowMinimumCurrent", values)
              : t("cohortBelowMinimumRecentlyLeft", values);
          case "template_excludes_cohort":
            return recentlyLeftMonths === null
              ? t("templateExcludesCohortCurrent", values)
              : t("templateExcludesCohortRecentlyLeft", values);
          case null:
            return t("releasedEmptyPool", values);
        }
        return t("releasedEmptyPool", values);
      }
      case "trimmed_to_pool":
        return t("trimmedToPool", {
          count: allocation.personPoolTotal ?? 0,
          effective: allocation.effectiveLimit,
          released,
        });
      case "received_share":
        return t("receivedShare", { received: -released });
    }
  })();
  return (
    <span
      className="type-caption text-muted-foreground"
      data-empty-pool-cause={
        allocation.reason === "released_empty_pool"
          ? (allocation.emptyPoolCause ?? "unmeasured")
          : undefined
      }
      data-slot="sourcing-run-route-allocation"
    >
      {message}
    </span>
  );
}
