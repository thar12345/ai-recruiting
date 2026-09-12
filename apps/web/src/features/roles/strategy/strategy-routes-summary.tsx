"use client";

import type {
  StrategyWorkspaceGenerationRoutePoolsSnapshot,
  StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import { TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

type RoutePool =
  StrategyWorkspaceGenerationRoutePoolsSnapshot["routes"][number];

/**
 * The retrieval plan of an executable Filters V3 version: its named routes,
 * or the one whole-root route that content without routes runs as, with the
 * pool state generation recorded for each route of this exact version.
 */
export function StrategyRoutesSummary({
  routePools = null,
  version,
}: Readonly<{
  routePools?: StrategyWorkspaceGenerationRoutePoolsSnapshot | null;
  version: StrategyWorkspaceVersionSnapshot;
}>) {
  const t = useTranslations("Product.Role.sourcing.strategy.routes");
  if (version.filtersSchemaVersion !== 3 || version.content === null) {
    return null;
  }
  const filters = version.content.filters;
  const routes =
    filters.schemaVersion === 3 && filters.routes !== undefined
      ? filters.routes
      : null;
  const pools =
    routePools !== null && routePools.versionId === version.id
      ? routePools.routes
      : null;
  const poolFor = (index: number, routeId: string | null): RoutePool | null => {
    const pool = pools?.[index];
    return pool !== undefined && pool.routeId === routeId ? pool : null;
  };
  const poolText = (pool: RoutePool | null) =>
    pool === null ? null : pool.poolState === "unmeasured" ? (
      <span className="type-caption" data-pool-state="unmeasured">
        {t("pools.unmeasured")}
      </span>
    ) : (
      <span
        className="type-caption text-muted-foreground"
        data-pool-state="measured"
      >
        {t(`pools.${pool.band}`, { count: pool.totalCount })}
      </span>
    );
  const unmeasuredCount =
    pools?.filter((pool) => pool.poolState === "unmeasured").length ?? 0;

  return (
    <div className="flex flex-col gap-2" data-slot="strategy-routes">
      <h4 className="type-label text-muted-foreground">{t("title")}</h4>
      {unmeasuredCount === 0 ? null : (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {t("pools.unmeasuredTitle", { count: unmeasuredCount })}
          </AlertTitle>
          <AlertDescription>
            {t("pools.unmeasuredDescription")}
          </AlertDescription>
        </Alert>
      )}
      {routes === null ? (
        <div className="flex flex-col gap-0.5">
          <p>{t("single")}</p>
          {poolText(poolFor(0, null))}
        </div>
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
                {poolText(poolFor(index, route.childId))}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
