"use client";

import type {
  StrategyWorkspaceGenerationRoutePoolsSnapshot,
  StrategyWorkspaceVersionSnapshot,
} from "@provena/application";
import {
  sourcingRunRoutePolicy,
  type StrategyCompanyCohortRouteV3,
} from "@provena/contracts/browser";
import {
  strategyRouteSharesAreHonoured,
  type StrategyRouteV3,
} from "@provena/domain";
import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { namedStrategyGenerationRefusalCode } from "@/features/roles/strategy/strategy-generation-refusal-reason";

type RoutePool =
  StrategyWorkspaceGenerationRoutePoolsSnapshot["routes"][number];

/** The smallest and largest batches a Member can request. */
const routeShareCheckBatchSizes = Object.freeze([100, 500] as const);
const rankedRouteRowMaximum = 100;

/**
 * The first requestable batch size at which the active route policy's minimum
 * or a ranked route's relevance window moves these routes off their shares,
 * with the limits it would plan and the split by share alone.
 */
function routeSharesNotFollowed(routes: readonly StrategyRouteV3[]) {
  if (routes.length < 2) return null;
  for (const batch of routeShareCheckBatchSizes) {
    const split = strategyRouteSharesAreHonoured({
      batchSize: batch,
      maximumLimits: routes.map((route) =>
        route.kind === "ranked" ? rankedRouteRowMaximum : null,
      ),
      minimumLimit: sourcingRunRoutePolicy.minimumRouteLimit,
      shares: routes.map((route) => route.share),
    });
    if (!split.honoured && split.limits !== null && split.proportional !== null)
      return Object.freeze({
        batch,
        limits: split.limits,
        proportional: split.proportional,
      });
  }
  return null;
}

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
  const strategy = useTranslations("Product.Role.sourcing.strategy");
  const refusalReason = (
    refusal: Readonly<{
      errorCode: string;
      validationErrorCode: string | null;
    }>,
  ) => {
    if (refusal.validationErrorCode === null)
      return strategy("generationRefusals.provider", {
        code: refusal.errorCode,
      });
    const named = namedStrategyGenerationRefusalCode(
      refusal.validationErrorCode,
    );
    return named === null
      ? strategy("generationRefusals.validation", {
          code: refusal.validationErrorCode,
        })
      : strategy(`generationRefusals.codes.${named}`);
  };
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
  // A company-first route's count is its person template before the Run
  // resolves the cohort, so it is an upper bound rather than the route's pool.
  const poolText = (pool: RoutePool | null, companyCohort = false) =>
    pool === null ? null : pool.poolState === "unmeasured" ? (
      <span className="type-caption" data-pool-state="unmeasured">
        {t("pools.unmeasured")}
      </span>
    ) : (
      <>
        <span
          className="type-caption text-muted-foreground"
          data-pool-state="measured"
        >
          {companyCohort
            ? t("pools.cohortUpperBound", { count: pool.totalCount })
            : t(`pools.${pool.band}`, { count: pool.totalCount })}
        </span>
        {pool.refinement === null ? null : (
          <span className="type-caption" data-pool-refinement="refused">
            {t("pools.regenerationRefused", {
              reason: refusalReason(pool.refinement),
            })}
          </span>
        )}
      </>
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
          <StrategyRouteSharesWarning routes={routes} />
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
                {poolText(
                  poolFor(index, route.childId),
                  route.kind === "company_cohort",
                )}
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

/**
 * Warns when a requestable run size would not plan these routes by their
 * shares: the active route policy's minimum or a ranked route's 100-profile
 * relevance window moves some limits off the split by share alone.
 */
function StrategyRouteSharesWarning({
  routes,
}: Readonly<{ routes: readonly StrategyRouteV3[] }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.routes");
  const format = useFormatter();
  const unfollowed = routeSharesNotFollowed(routes);
  if (unfollowed === null) return null;
  const list = (values: readonly number[]) =>
    format.list(values.map((value) => format.number(value)));
  return (
    <Alert data-slot="strategy-route-shares" variant="warning">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("sharesNotFollowedTitle")}</AlertTitle>
      <AlertDescription>
        {t("sharesNotFollowed", {
          batch: unfollowed.batch,
          limits: list(unfollowed.limits),
          minimum: sourcingRunRoutePolicy.minimumRouteLimit,
          proportional: list(unfollowed.proportional),
          shares: format.list(
            routes.map((route) => `${format.number(route.share)}%`),
          ),
        })}
      </AlertDescription>
    </Alert>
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
