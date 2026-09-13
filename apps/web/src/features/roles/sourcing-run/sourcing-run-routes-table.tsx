"use client";

import { allocateStrategyRouteLimits } from "@provena/domain";
import { AlertCircleIcon, TriangleAlertIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SourcingRunRouteAllocation } from "@/features/roles/sourcing-run/sourcing-run-route-allocation";
import { SourcingRunRouteCohort } from "@/features/roles/sourcing-run/sourcing-run-route-cohort";
import type { SourcingRunRoutesView } from "@/features/roles/sourcing-run/sourcing-run-state";

function searchVariant(state: string) {
  if (state === "succeeded") return "success" as const;
  if (state === "refused" || state === "unknown") return "warning" as const;
  return "info" as const;
}

/** Persisted per-route retrieval progress of the latest Run. */
export function SourcingRunRoutesTable({
  runId,
  view,
}: Readonly<{ runId: string; view: SourcingRunRoutesView }>) {
  const t = useTranslations("Product.Role.sourcing.live.routes");
  const sorts = useTranslations("Product.Role.sourcing.strategy.routes.sorts");
  const format = useFormatter();
  if (view.status === "none") return null;
  const headingId = `sourcing-run-${runId}-routes`;
  const count = (value: number | null) =>
    value === null ? t("notRecorded") : format.number(value);
  // The planned limits are what the Run froze before any cohort released a
  // share; compare them with the split of the same batch by share alone.
  const planned =
    view.status === "loaded"
      ? view.routes.map(
          (route) => route.allocation?.plannedLimit ?? route.requestedLimit,
        )
      : [];
  const shares =
    view.status === "loaded" ? view.routes.map((route) => route.share) : [];
  const proportional =
    planned.length > 1
      ? allocateStrategyRouteLimits({
          batchSize: planned.reduce((total, limit) => total + limit, 0),
          minimumLimit: 1,
          shares,
        })
      : null;
  const sharesNotFollowed =
    proportional !== null &&
    proportional.some((limit, index) => limit !== planned[index]);

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 className="font-medium" id={headingId}>
          {t("title")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>
      {!sharesNotFollowed || proportional === null ? null : (
        <Alert data-slot="sourcing-run-route-shares" variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("sharesNotFollowedTitle")}</AlertTitle>
          <AlertDescription>
            {t("sharesNotFollowed", {
              planned: format.list(
                planned.map((limit) => format.number(limit)),
              ),
              proportional: format.list(
                proportional.map((limit) => format.number(limit)),
              ),
              shares: format.list(shares.map((share) => t("share", { share }))),
            })}
          </AlertDescription>
        </Alert>
      )}
      {view.status === "unavailable" ? (
        <Alert variant="warning">
          <AlertCircleIcon aria-hidden="true" />
          <AlertTitle>{t("title")}</AlertTitle>
          <AlertDescription>{t("unavailable")}</AlertDescription>
        </Alert>
      ) : (
        <Table aria-label={t("tableLabel")} scrollRegionLabel={t("tableLabel")}>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t("columns.route")}</TableHead>
              <TableHead scope="col">{t("columns.intent")}</TableHead>
              <TableHead scope="col">{t("columns.order")}</TableHead>
              <TableHead scope="col">{t("columns.share")}</TableHead>
              <TableHead scope="col">{t("columns.limit")}</TableHead>
              <TableHead scope="col">{t("columns.estimate")}</TableHead>
              <TableHead scope="col">{t("columns.providerTotal")}</TableHead>
              <TableHead scope="col">{t("columns.returned")}</TableHead>
              <TableHead scope="col">{t("columns.ingested")}</TableHead>
              <TableHead scope="col">{t("columns.duplicates")}</TableHead>
              <TableHead scope="col">{t("columns.retrievalFit")}</TableHead>
              <TableHead scope="col">{t("columns.status")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.routes.map((route) => (
              <TableRow data-route-kind={route.kind} key={route.ordinal}>
                <TableCell className="font-medium">
                  {t("routeNumber", { number: route.ordinal + 1 })}
                </TableCell>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <span>
                      {route.intent === null
                        ? t("wholeStrategy")
                        : route.intent}
                    </span>
                    <SourcingRunRouteCohort route={route} />
                    <SourcingRunRouteAllocation route={route} />
                  </div>
                </TableCell>
                <TableCell>
                  {route.kind === "ranked" || route.sort === null ? (
                    <div className="flex flex-col gap-0.5">
                      <span>{t("rankedOrder")}</span>
                      {route.query === null ? null : (
                        <span className="type-caption text-muted-foreground">
                          {t("rankedQuery", { query: route.query })}
                        </span>
                      )}
                    </div>
                  ) : (
                    sorts(route.sort)
                  )}
                </TableCell>
                <TableCell>{t("share", { share: route.share })}</TableCell>
                <TableCell>
                  {route.allocation === null ||
                  route.allocation.effectiveLimit ===
                    route.allocation.plannedLimit
                    ? format.number(route.requestedLimit)
                    : t("allocation.limitChanged", {
                        effective: route.allocation.effectiveLimit,
                        planned: route.allocation.plannedLimit,
                      })}
                </TableCell>
                <TableCell>{count(route.probeTotalCount)}</TableCell>
                <TableCell>{count(route.providerTotalCount)}</TableCell>
                <TableCell>{count(route.returnedCount)}</TableCell>
                <TableCell>{format.number(route.ingestedCount)}</TableCell>
                <TableCell>
                  {format.number(route.duplicateAcrossRoutesCount)}
                </TableCell>
                <TableCell>
                  {route.kind !== "ranked"
                    ? t("fitNotRanked")
                    : route.retrievalFitCounts === null
                      ? t("notRecorded")
                      : t("fitCounts", {
                          possible: route.retrievalFitCounts.possible,
                          strong: route.retrievalFitCounts.strong,
                          unreported: route.retrievalFitCounts.unreported,
                          weak: route.retrievalFitCounts.weak,
                        })}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge variant={searchVariant(route.searchState)}>
                      {t(`searchStates.${route.searchState}`)}
                    </Badge>
                    {route.ingestionState === null ? null : (
                      <Badge variant="outline">
                        {t(`ingestionStates.${route.ingestionState}`)}
                      </Badge>
                    )}
                    {route.replacementAuthorized ? (
                      <Badge variant="outline">
                        {t("replacementAuthorized")}
                      </Badge>
                    ) : null}
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
