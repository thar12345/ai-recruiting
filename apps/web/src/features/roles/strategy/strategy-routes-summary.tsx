"use client";

import type { StrategyWorkspaceVersionSnapshot } from "@provena/application";
import type { StrategyCompanyCohortRouteV3 } from "@provena/contracts/browser";
import { useFormatter, useTranslations } from "next-intl";

/**
 * The retrieval plan of an executable Filters V3 version: its named routes,
 * or the one whole-root route that content without routes runs as.
 */
export function StrategyRoutesSummary({
  version,
}: Readonly<{ version: StrategyWorkspaceVersionSnapshot }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.routes");
  if (version.filtersSchemaVersion !== 3 || version.content === null) {
    return null;
  }
  const filters = version.content.filters;
  const routes =
    filters.schemaVersion === 3 && filters.routes !== undefined
      ? filters.routes
      : null;

  return (
    <div className="flex flex-col gap-2" data-slot="strategy-routes">
      <h4 className="type-label text-muted-foreground">{t("title")}</h4>
      {routes === null ? (
        <p>{t("single")}</p>
      ) : (
        <>
          <p className="type-caption text-muted-foreground">
            {t("description")}
          </p>
          <ol className="flex flex-col gap-2">
            {routes.map((route, index) => (
              <li
                className="flex flex-col gap-0.5 rounded-md border px-3 py-2"
                data-route-kind={route.kind}
                key={route.childId}
              >
                <span className="font-medium">
                  {t("routeHeading", {
                    intent: route.intent,
                    number: index + 1,
                  })}
                </span>
                <span className="type-caption text-muted-foreground">
                  {route.kind === "ranked"
                    ? t("rankedDetail", {
                        child: route.childId,
                        query: route.query,
                        share: route.share,
                      })
                    : t("detail", {
                        child: route.childId,
                        share: route.share,
                        sort: t(`sorts.${route.sort}`),
                      })}
                </span>
                {route.kind === "company_cohort" ? (
                  <StrategyCompanyCohortDetail route={route} />
                ) : null}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

/** The provider-neutral company query a company-first route resolves per Run. */
function StrategyCompanyCohortDetail({
  route,
}: Readonly<{ route: StrategyCompanyCohortRouteV3 }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.routes.cohort");
  const format = useFormatter();
  const query = route.companyQuery;
  const list = (values: readonly string[]) =>
    format.list(values, { type: "disjunction" });
  const lines: string[] = [];
  if (query.companyNames.length > 0)
    lines.push(t("names", { names: list(query.companyNames) }));
  if (query.companyDomains.length > 0)
    lines.push(t("domains", { domains: list(query.companyDomains) }));
  if (query.industries.length > 0)
    lines.push(t("industries", { industries: list(query.industries) }));
  if (query.headcountTotal?.minimum != null)
    lines.push(t("headcountMinimum", { count: query.headcountTotal.minimum }));
  if (query.headcountTotal?.maximum != null)
    lines.push(t("headcountMaximum", { count: query.headcountTotal.maximum }));
  if (query.headcountGrowth !== null)
    lines.push(
      t(
        query.headcountGrowth.comparison === "gte"
          ? "growthAtLeast"
          : "growthAtMost",
        {
          percent: query.headcountGrowth.percent,
          window: t(`windows.${query.headcountGrowth.window}`),
        },
      ),
    );
  if (query.acquisitionStatus === "acquired") lines.push(t("acquired"));
  if (query.lastFundraiseBeforeMonths !== null)
    lines.push(
      t("fundraiseBefore", { months: query.lastFundraiseBeforeMonths }),
    );

  return (
    <div
      className="flex flex-col gap-0.5 type-caption text-muted-foreground"
      data-slot="strategy-route-company-cohort"
    >
      <span className="font-medium text-foreground">{t("label")}</span>
      <span>
        {route.employment === "current"
          ? t("variantCurrent", { limit: query.companyLimit })
          : t("variantRecentlyLeft", {
              limit: query.companyLimit,
              months: route.leftWithinMonths ?? 0,
            })}
      </span>
      <ul className="flex flex-col gap-0.5">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
}
