"use client";

import type { SourcingRunRouteProgress } from "@provena/contracts/browser";
import { useTranslations } from "next-intl";

/**
 * Why a route dispatches a different limit than its planned share: a company
 * cohort that matched nobody, or too few people, gives its rows to the other
 * routes before any person Search runs.
 */
export function SourcingRunRouteAllocation({
  route,
}: Readonly<{ route: SourcingRunRouteProgress }>) {
  const t = useTranslations("Product.Role.sourcing.live.routes.allocation");
  const allocation = route.allocation;
  if (allocation === null || allocation.reason === "unchanged") return null;
  const released = allocation.plannedLimit - allocation.effectiveLimit;
  const message = (() => {
    switch (allocation.reason) {
      case "released_empty_cohort":
        return t("releasedEmptyCohort", { planned: allocation.plannedLimit });
      case "released_empty_pool":
        return t("releasedEmptyPool", {
          count: allocation.personPoolTotal ?? 0,
          planned: allocation.plannedLimit,
        });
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
      data-slot="sourcing-run-route-allocation"
    >
      {message}
    </span>
  );
}
