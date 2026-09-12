"use client";

import { useActionState } from "react";

import {
  classifyStrategyPoolSize,
  strategyPoolProbePolicyV1,
  type StrategyPoolProbeRouteResult,
} from "@provena/contracts/browser";
import { TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { estimateStrategyPoolSizeAction } from "@/features/roles/strategy/strategy-pool-probe-actions";

const resultMessageKeys = Object.freeze({
  estimated: "poolProbe.results.unavailable",
  forbidden: "poolProbe.results.forbidden",
  stale: "poolProbe.results.stale",
  unavailable: "poolProbe.results.unavailable",
  waiting: "poolProbe.results.waiting",
} as const);

function RoutePoolList({
  routes,
}: Readonly<{ routes: readonly StrategyPoolProbeRouteResult[] }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.execution");
  return (
    <ol className="flex flex-col gap-1">
      {routes.map((route, index) => {
        const band =
          route.totalCount === null
            ? null
            : classifyStrategyPoolSize(route.totalCount);
        return (
          <li className="flex flex-col" key={route.routeId ?? index}>
            <span>
              {route.totalCount === null
                ? t("poolProbe.routes.routeNotEstimated", {
                    intent: route.intent ?? "",
                    number: index + 1,
                  })
                : t("poolProbe.routes.routeEstimated", {
                    count: route.totalCount,
                    intent: route.intent ?? "",
                    number: index + 1,
                  })}
            </span>
            {band === "too_broad" || band === "too_narrow" ? (
              <span className="flex items-center gap-1 text-muted-foreground">
                <TriangleAlertIcon aria-hidden="true" className="size-3" />
                {band === "too_broad"
                  ? t("poolProbe.routes.tooBroad", {
                      threshold: strategyPoolProbePolicyV1.broadPoolAbove,
                    })
                  : t("poolProbe.routes.tooNarrow", {
                      threshold: strategyPoolProbePolicyV1.narrowPoolBelow,
                    })}
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Explicit, identifier-only estimate of the exact Strategy version's pool. */
export function StrategyPoolProbeForm({
  roleId,
  strategyVersionId,
}: Readonly<{ roleId: string; strategyVersionId: string }>) {
  const t = useTranslations("Product.Role.sourcing.strategy.execution");
  const format = useFormatter();
  const [state, action, pending] = useActionState(
    estimateStrategyPoolSizeAction,
    null,
  );
  const namedRoutes =
    state !== null &&
    (state.routes.length > 1 ||
      state.routes.some((route) => route.routeId !== null))
      ? state.routes
      : null;
  const estimate =
    state?.outcome === "estimated" &&
    state.totalCount !== null &&
    state.observedAt !== null
      ? { observedAt: state.observedAt, totalCount: state.totalCount }
      : null;
  const band =
    estimate === null || namedRoutes !== null
      ? null
      : classifyStrategyPoolSize(estimate.totalCount);

  return (
    <form
      action={action}
      className="flex flex-col items-start gap-2"
      data-slot="strategy-pool-probe"
    >
      <input name="roleId" type="hidden" value={roleId} />
      <input name="strategyVersionId" type="hidden" value={strategyVersionId} />
      <p className="type-label">{t("poolProbe.title")}</p>
      <Button disabled={pending} type="submit" variant="outline">
        {pending ? t("poolProbe.estimating") : t("poolProbe.estimate")}
      </Button>
      <p className="type-caption text-muted-foreground">
        {t("poolProbe.bound", {
          credits: format.number(
            strategyPoolProbePolicyV1.maximumCreditsMilli / 1_000,
          ),
        })}
      </p>
      <div aria-live="polite" className="type-caption" role="status">
        {state === null ? null : namedRoutes !== null ? (
          <div className="flex flex-col gap-1">
            <p className="font-medium">{t("poolProbe.routes.title")}</p>
            <RoutePoolList routes={namedRoutes} />
            {estimate === null ? (
              <p>{t(resultMessageKeys[state.outcome])}</p>
            ) : (
              <p>
                {t("poolProbe.routes.total", { count: estimate.totalCount })}{" "}
                {t("poolProbe.results.observedAt", {
                  time: format.dateTime(new Date(estimate.observedAt), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })}
              </p>
            )}
          </div>
        ) : estimate === null ? (
          <p>{t(resultMessageKeys[state.outcome])}</p>
        ) : (
          <p>
            {t("poolProbe.results.estimated", {
              count: format.number(estimate.totalCount),
            })}{" "}
            {t("poolProbe.results.observedAt", {
              time: format.dateTime(new Date(estimate.observedAt), {
                dateStyle: "medium",
                timeStyle: "short",
              }),
            })}
          </p>
        )}
      </div>
      {band === "too_broad" || band === "too_narrow" ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>
            {band === "too_broad"
              ? t("poolProbe.tooBroad.title")
              : t("poolProbe.tooNarrow.title")}
          </AlertTitle>
          <AlertDescription>
            {band === "too_broad"
              ? t("poolProbe.tooBroad.description", {
                  threshold: format.number(
                    strategyPoolProbePolicyV1.broadPoolAbove,
                  ),
                })
              : t("poolProbe.tooNarrow.description", {
                  threshold: format.number(
                    strategyPoolProbePolicyV1.narrowPoolBelow,
                  ),
                })}
          </AlertDescription>
        </Alert>
      ) : null}
    </form>
  );
}
