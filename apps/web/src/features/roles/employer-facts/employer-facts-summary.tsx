import { useTranslations } from "next-intl";

import type { EmployerFactsSummaryView } from "./employer-facts-summary-data";

/** Reads persisted request rows only; nothing here is inferred or estimated. */
export function EmployerFactsSummary({
  view,
}: Readonly<{ view: EmployerFactsSummaryView }>) {
  const t = useTranslations("Product.Role.sourcing.employerFacts");
  if (view.status === "none") return null;
  if (view.status === "unavailable")
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        {t("unavailable")}
      </p>
    );
  const { counts } = view;
  const unresolved = counts.notFoundCount + counts.skippedBudgetCount;
  return (
    <section
      aria-label={t("label")}
      className="flex min-w-0 flex-col gap-1 rounded-md border p-4 text-sm"
    >
      <p className="font-medium wrap-anywhere">
        {t("loaded", {
          loaded: counts.factsLoadedCount,
          run: view.runNumber,
          total: counts.employerCount,
        })}
      </p>
      {counts.enrichRequestedCount > 0 ? (
        <p className="text-muted-foreground">
          {t("enrich", {
            loaded: counts.enrichLoadedCount,
            requested: counts.enrichRequestedCount,
          })}
        </p>
      ) : null}
      {counts.pendingCount > 0 ? (
        <p className="text-muted-foreground">
          {t("pending", { count: counts.pendingCount })}
        </p>
      ) : null}
      {counts.failedCount > 0 ? (
        <p className="text-muted-foreground">
          {t("failed", { count: counts.failedCount })}
        </p>
      ) : null}
      {unresolved > 0 ? (
        <p className="text-muted-foreground">
          {t("unresolved", { count: unresolved })}
        </p>
      ) : null}
    </section>
  );
}
