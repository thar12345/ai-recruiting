"use client";

import { useActionState, useEffect, useMemo, useTransition } from "react";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlertIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type { SourcingResultsPageQuery } from "@/features/roles/sourcing-results-view-model";
import { sourcingResultsHref } from "@/features/roles/sourcing-results-view-model";
import { sourcingResultsQuerySignature } from "@/features/roles/sourcing-results-view-model";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";
import { requestSourcingRunRescoreAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingRescoreActionState,
  type SourcingRescoreActionState,
} from "@/features/roles/sourcing-action-state";

import { ResultsBandTabs } from "./results-band-tabs";
import { ResultsFilters } from "./results-filters";
import { ResultsPagination } from "./results-pagination";
import { ResultsEmptyCard, ResultsTable } from "./results-table";

/**
 * The selected run's summary and one stable, server-filtered result page,
 * independently of the strategy and Run controls above it. A failed read
 * shows its own unavailable state.
 */
export function SourcingResults({
  data,
  roleId,
  query,
  querySignature,
}: Readonly<{
  data: SourcingResultsData;
  roleId: string;
  query: SourcingResultsPageQuery;
  querySignature: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
  const [navigationPending, startNavigation] = useTransition();
  const liveSearchParams = useSearchParams();
  const currentSearch = liveSearchParams?.toString() ?? "";
  const liveSignature = sourcingResultsQuerySignature(
    new URLSearchParams(currentSearch),
  );
  const [rescoreState, rescoreAction, rescorePending] = useActionState(
    (previousState: SourcingRescoreActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return requestSourcingRunRescoreAction(previousState, formData);
    },
    idleSourcingRescoreActionState,
  );
  const loadedRun =
    data.status === "ready" && data.view.outcome === "loaded"
      ? data.view.run
      : null;
  const queuedRepairAwaitingRead =
    rescoreState.status === "queued" &&
    loadedRun?.id === rescoreState.runId &&
    loadedRun.status === "failed" &&
    loadedRun.evaluationJobId === rescoreState.expectedEvaluationJobId;

  const loadedView =
    data.status === "ready" && data.view.outcome === "loaded"
      ? data.view
      : null;
  // S1 (PRO-300): "Matches" is a checklist run's default tab. The server
  // loader already resolved an unset ("all") band to "match" for the rows it
  // returned, so this mirrors that resolution for the URL and every href this
  // component builds -- the alternative, rendering with `query.band` as-is,
  // would show the Matches tab's own rows under a "Near misses" label until
  // the canonicalization effect below caught up.
  const effectiveQuery: SourcingResultsPageQuery = useMemo(
    () =>
      loadedView !== null &&
      loadedView.run.kind === "checklist" &&
      query.band === "all"
        ? { ...query, band: "match" as const, tier: "all" as const }
        : query,
    [loadedView, query],
  );
  const band: "match" | "near_miss" =
    effectiveQuery.band === "near_miss" ? "near_miss" : "match";
  const navigate = (next: SourcingResultsPageQuery) => {
    if (loadedView === null) return;
    startNavigation(() =>
      router.push(
        sourcingResultsHref(
          roleId,
          currentSearch,
          next,
          loadedView.run.id,
          data.status === "ready" ? (data.threadId ?? undefined) : undefined,
        ) as Route,
        { scroll: false },
      ),
    );
  };

  useEffect(() => {
    if (loadedView === null || liveSignature !== querySignature) return;
    const pinnedRunId = new URLSearchParams(currentSearch).get("run");
    const canonical = sourcingResultsHref(
      roleId,
      currentSearch,
      {
        ...effectiveQuery,
        page: loadedView.pagination.page,
      },
      pinnedRunId !== null && pinnedRunId !== loadedView.run.id
        ? loadedView.run.id
        : undefined,
    );
    const current = `/roles/${roleId}/sourcing${currentSearch ? `?${currentSearch}` : ""}`;
    if (canonical !== current)
      router.replace(canonical as Route, { scroll: false });
  }, [
    currentSearch,
    effectiveQuery,
    liveSignature,
    loadedView,
    querySignature,
    roleId,
    router,
  ]);

  useEffect(() => {
    if (loadedRun?.status !== "evaluating" && !queuedRepairAwaitingRead) return;
    let ticks = 0;
    const timer = setInterval(() => {
      ticks += 1;
      if (ticks > 90) return;
      if (document.visibilityState === "visible") router.refresh();
    }, 2_000);
    return () => clearInterval(timer);
  }, [loadedRun?.status, queuedRepairAwaitingRead, router]);

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("results.title")}</h2>
        </CardTitle>
      </CardHeader>
      {data.status === "unavailable" ? (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("results.unavailableTitle")}</AlertTitle>
          <AlertDescription>
            {t("results.unavailableDescription")}
          </AlertDescription>
        </Alert>
      ) : data.view.outcome === "no_completed_run" ? (
        <ResultsEmptyCard
          description={t("results.emptyDescription")}
          title={t("results.emptyTitle")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <div
            aria-busy={navigationPending}
            className="@container/results min-w-0 space-y-3"
          >
            <p className="type-caption text-muted-foreground">
              {data.view.run.kind === "checklist"
                ? t("results.summaryChecklist", {
                    hiddenCount: data.view.run.hiddenCount,
                    matchCount: data.view.run.matchCount,
                    nearMissCount: data.view.run.nearMissCount,
                    runNumber: data.view.run.runNumber,
                  })
                : t("results.summary", {
                    netNewCount: data.view.run.netNewCount,
                    returnedCount: data.view.run.returnedCount,
                    runNumber: data.view.run.runNumber,
                  })}
              {data.view.run.status === "evaluating"
                ? data.view.run.pendingJudgementCount > 0
                  ? t("results.scoringNoteJudgement", {
                      pendingCount: data.view.run.pendingJudgementCount,
                    })
                  : t("results.scoringNote")
                : null}
            </p>
            {data.view.run.kind === "checklist" ? (
              <ResultsBandTabs
                band={band}
                busy={navigationPending}
                navigate={navigate}
                query={effectiveQuery}
                t={t}
                view={data.view}
              />
            ) : null}
            <ResultsFilters
              busy={navigationPending}
              hideTier={data.view.run.kind === "checklist"}
              query={effectiveQuery}
              view={data.view}
              navigate={navigate}
              t={t}
            />
            <ResultsTable
              query={effectiveQuery}
              requirementLabels={
                data.status === "ready" ? data.requirementLabels : {}
              }
              roleId={roleId}
              t={t}
              threadId={data.status === "ready" ? data.threadId : null}
              view={data.view}
            />
            <ResultsPagination
              busy={navigationPending}
              href={(page) =>
                sourcingResultsHref(
                  roleId,
                  currentSearch,
                  { ...effectiveQuery, page },
                  loadedView!.run.id,
                  data.status === "ready"
                    ? (data.threadId ?? undefined)
                    : undefined,
                )
              }
              navigate={navigate}
              query={effectiveQuery}
              view={data.view}
              t={t}
            />
          </div>
          {data.view.run.eligibleCount > 0 ? (
            <p className="px-4 text-sm text-muted-foreground">
              {t("results.scoredCount", {
                scored: data.view.run.scoredCount,
                eligible: data.view.run.eligibleCount,
              })}
            </p>
          ) : null}
          {data.view.run.kind !== "checklist" &&
          data.view.run.status === "failed" &&
          data.view.run.failureCode === "sourcing_scoring_incomplete" ? (
            <div className="space-y-3 border-t px-4 pt-4">
              <Alert variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertTitle>{t("results.incomplete.title")}</AlertTitle>
                <AlertDescription>
                  {t("results.incomplete.description")}
                </AlertDescription>
              </Alert>
              <form action={rescoreAction}>
                <input name="roleId" type="hidden" value={roleId} />
                <input name="runId" type="hidden" value={data.view.run.id} />
                <input
                  name="expectedEvaluationJobId"
                  type="hidden"
                  value={data.view.run.evaluationJobId ?? ""}
                />
                <input name="idempotencyKey" type="hidden" value="" />
                <Button
                  disabled={rescorePending || queuedRepairAwaitingRead}
                  type="submit"
                >
                  {t("results.incomplete.retry")}
                </Button>
              </form>
              {rescoreState.status === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(`results.incomplete.errors.${rescoreState.code}`)}
                </p>
              ) : null}
            </div>
          ) : null}
          {data.review?.outcome === "loaded" &&
          data.view.run.status === "completed" &&
          data.review.queue.selectedResultId !== null ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {t("results.review.description", {
                  run: data.review.queue.runNumber,
                })}
                <span className="block">
                  {t("results.review.counts", {
                    pending: data.review.queue.pendingCount,
                    skipped: data.review.queue.skippedCount,
                  })}
                </span>
              </p>
              <Link
                className={buttonVariants()}
                href={candidateReviewHref(roleId, {
                  runId: data.review.queue.runId,
                  pass: "pending",
                  afterResultId: null,
                  candidateId: data.review.queue.selectedResultId,
                })}
              >
                {t("results.review.action", {
                  count: data.review.queue.pendingCount,
                })}
              </Link>
            </div>
          ) : data.view.run.status === "completed" &&
            data.review?.outcome === "no_pending_candidates" &&
            data.review.queue.skippedCount > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
              <p className="text-sm text-muted-foreground">
                {t("results.review.counts", {
                  pending: data.review.queue.pendingCount,
                  skipped: data.review.queue.skippedCount,
                })}
              </p>
              <Link
                className={buttonVariants()}
                href={candidateReviewHref(roleId, {
                  runId: data.review.queue.runId,
                  pass: "skipped",
                  afterResultId: null,
                  candidateId: null,
                })}
              >
                {t("results.review.reviewSkipped", {
                  count: data.review.queue.skippedCount,
                })}
              </Link>
            </div>
          ) : null}
        </div>
      )}
    </Card>
  );
}
