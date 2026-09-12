"use client";

import type { StrategyWorkspaceVersionSnapshot } from "@provena/application";
import { useTranslations } from "next-intl";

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
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
