"use client";

import { useActionState, useEffect } from "react";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, UsersIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type {
  SourcingResultsRowView,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { candidateReviewHref } from "@/features/roles/scoped-review-query";
import { requestSourcingRunRescoreAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingRescoreActionState,
  type SourcingRescoreActionState,
} from "@/features/roles/sourcing-action-state";

import { currentRoleText } from "./sourcing-current-role-text";

// `useTranslations` is generic over the namespace it is called with; without
// pinning that namespace here, `ReturnType<typeof useTranslations>` resolves
// against the whole message tree, following `sourcing-controls.tsx`.
type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

const eligibilityKeys = {
  duplicate: "duplicate",
  eligible: "eligible",
  error: "error",
  recent_contact: "recentContact",
  suppressed: "suppressed",
} as const;

function eligibilityText(
  t: Translate,
  eligibility: SourcingResultsRowView["eligibility"],
  runStatus: string,
  fullyScored: boolean,
): string {
  if (eligibility === "eligible" && runStatus === "evaluating") {
    return t("results.status.scoring");
  }
  if (eligibility === "eligible" && runStatus === "failed") {
    return t(
      fullyScored
        ? "results.status.scoredRunIncomplete"
        : "results.status.scoringIncomplete",
    );
  }
  return t(`results.status.${eligibilityKeys[eligibility]}`);
}

function matchText(
  t: Translate,
  row: SourcingResultsRowView,
  provisional: boolean,
): string {
  if (provisional) {
    return row.matchScore === null
      ? t("results.match.provisionalNotRanked")
      : t("results.match.provisionalScore", {
          score: Math.round(row.matchScore),
        });
  }
  return row.matchScore === null
    ? t("results.match.notRanked")
    : t("results.match.score", { score: Math.round(row.matchScore) });
}

/** F13 (PRO-263). Why a row in a judged run has no tier: the pass is still
 * running, the row was never eligible to be judged, or its batch permanently
 * failed. Only the last is "not fully scored". A run with no judgement
 * criteria never shows these columns at all (see `hasJudgement`). */
function unscoredKind(
  row: SourcingResultsRowView,
  runStatus: string,
): "notFullyScored" | "notJudged" | "pending" {
  if (row.eligibility !== "eligible") return "notJudged";
  return runStatus === "evaluating" ? "pending" : "notFullyScored";
}

function tierText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return row.tier === null
    ? t(`results.tier.${unscoredKind(row, runStatus)}`)
    : t("results.tier.value", { tier: row.tier });
}

function reasonText(
  t: Translate,
  row: SourcingResultsRowView,
  runStatus: string,
): string {
  return (
    row.rankingReason ?? t(`results.reason.${unscoredKind(row, runStatus)}`)
  );
}

/** One decimal place, e.g. "2.9" -- `results.trajectory.detail` and
 * `results.tenure.average` interpolate this as plain text, not an ICU
 * `{years, number}` placeholder, so the rounding happens here. */
function monthsToYearsText(months: number): string {
  return (Math.round((months / 12) * 10) / 10).toFixed(1);
}

function trajectoryText(t: Translate, row: SourcingResultsRowView): string {
  if (
    row.trajectory.label === "unknown" ||
    row.trajectory.spanMonths === null
  ) {
    return t("results.trajectory.unknown");
  }
  const label = t(`results.trajectory.${row.trajectory.label}`);
  const detail = t("results.trajectory.detail", {
    promotions: row.trajectory.promotions,
    years: monthsToYearsText(row.trajectory.spanMonths),
  });
  return `${label}${detail}`;
}

function tenureText(t: Translate, row: SourcingResultsRowView): string {
  if (row.tenure.averageMonths === null) return t("results.tenure.unknown");
  return t("results.tenure.average", {
    years: monthsToYearsText(row.tenure.averageMonths),
  });
}

function EmptyCard({
  description,
  title,
}: Readonly<{ description: string; title: string }>) {
  return (
    <Empty className="min-h-36 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UsersIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function pageHref(
  roleId: string,
  runId: string,
  rank: number,
  direction: "after" | "before",
) {
  const param = direction === "after" ? "resultsAfter" : "resultsBefore";
  return `/roles/${roleId}/sourcing?run=${runId}&${param}=${rank}` as const;
}

function ResultsPagination({
  hasNext,
  hasPrevious,
  roleId,
  rows,
  runId,
  t,
}: Readonly<{
  hasNext: boolean;
  hasPrevious: boolean;
  roleId: string;
  rows: readonly SourcingResultsRowView[];
  runId: string;
  t: Translate;
}>) {
  const firstRank = rows[0]?.matchRank;
  const lastRank = rows.at(-1)?.matchRank;

  return (
    <nav
      aria-label={t("results.title")}
      className="flex flex-wrap justify-end gap-2"
    >
      <Button
        aria-disabled={!hasPrevious || firstRank === undefined}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        nativeButton={false}
        render={
          <Link
            href={
              firstRank === undefined
                ? `/roles/${roleId}/sourcing`
                : pageHref(roleId, runId, firstRank, "before")
            }
            onClick={(event) => {
              if (!hasPrevious || firstRank === undefined) {
                event.preventDefault();
              }
            }}
            prefetch={false}
            scroll={false}
          />
        }
        role="link"
        size="sm"
        variant="outline"
      >
        {t("results.pagination.previous")}
      </Button>
      <Button
        aria-disabled={!hasNext || lastRank === undefined}
        className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
        nativeButton={false}
        render={
          <Link
            href={
              lastRank === undefined
                ? `/roles/${roleId}/sourcing`
                : pageHref(roleId, runId, lastRank, "after")
            }
            onClick={(event) => {
              if (!hasNext || lastRank === undefined) {
                event.preventDefault();
              }
            }}
            prefetch={false}
            scroll={false}
          />
        }
        role="link"
        size="sm"
        variant="outline"
      >
        {t("results.pagination.next")}
      </Button>
    </nav>
  );
}

function ResultsTable({
  roleId,
  t,
  view,
}: Readonly<{
  roleId: string;
  t: Translate;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
}>) {
  if (view.rows.length === 0) {
    return (
      <EmptyCard
        description={t("results.emptyAfterRunDescription")}
        title={t("results.emptyAfterRunTitle")}
      />
    );
  }

  // F13 (PRO-263): the Tier and Reason columns only make sense for a run
  // whose pinned version actually carries a judgement criterion -- most
  // runs never do, and this run-level flag is the same for every row.
  const hasJudgement = view.run.judgementCriteriaCount > 0;

  return (
    <div className="@container/results min-w-0 space-y-3">
      <p className="type-caption text-muted-foreground">
        {t("results.summary", {
          netNewCount: view.run.netNewCount,
          returnedCount: view.run.returnedCount,
          runNumber: view.run.runNumber,
        })}
        {view.run.status === "evaluating" ? t("results.scoringNote") : null}
      </p>
      <Table className="block table-fixed @2xl/results:table" role="table">
        <TableCaption className="sr-only">
          {t("results.caption", { returnedCount: view.run.returnedCount })}
        </TableCaption>
        <TableHeader
          className="sr-only @2xl/results:not-sr-only @2xl/results:table-header-group"
          role="rowgroup"
        >
          <TableRow role="row">
            <TableHead className="w-1/3" role="columnheader" scope="col">
              {t("results.columns.candidate")}
            </TableHead>
            <TableHead role="columnheader" scope="col">
              {t("results.columns.currentRole")}
            </TableHead>
            <TableHead role="columnheader" scope="col">
              {t("results.columns.match")}
            </TableHead>
            {hasJudgement ? (
              <TableHead role="columnheader" scope="col">
                {t("results.columns.tier")}
              </TableHead>
            ) : null}
            {hasJudgement ? (
              <TableHead role="columnheader" scope="col">
                {t("results.columns.reason")}
              </TableHead>
            ) : null}
            <TableHead role="columnheader" scope="col">
              {t("results.columns.trajectory")}
            </TableHead>
            <TableHead role="columnheader" scope="col">
              {t("results.columns.tenure")}
            </TableHead>
            <TableHead role="columnheader" scope="col">
              {t("results.columns.status")}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          className="block @2xl/results:table-row-group"
          role="rowgroup"
        >
          {view.rows.map((row) => {
            return (
              <TableRow
                className="block py-3 @2xl/results:table-row @2xl/results:py-0"
                key={row.matchRank}
                role="row"
              >
                <TableCell
                  className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  <p className="font-medium">{row.fullName}</p>
                  {row.linkedinUrl === null ? null : (
                    <a
                      className="type-caption text-muted-foreground underline underline-offset-2"
                      href={row.linkedinUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {t("results.linkedinLink", { name: row.fullName })}
                    </a>
                  )}
                </TableCell>
                <TableCell
                  className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  {currentRoleText(row) ?? t("results.noCurrentRole")}
                </TableCell>
                <TableCell
                  className="block whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  <span className="sr-only @2xl/results:hidden">
                    {t("results.columns.match")}
                  </span>
                  {matchText(
                    t,
                    row,
                    hasJudgement && view.run.status !== "completed",
                  )}
                </TableCell>
                {hasJudgement ? (
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.tier")}
                    </span>
                    {tierText(t, row, view.run.status)}
                  </TableCell>
                ) : null}
                {hasJudgement ? (
                  <TableCell
                    className="block min-w-0 break-words whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.reason")}
                    </span>
                    {reasonText(t, row, view.run.status)}
                  </TableCell>
                ) : null}
                <TableCell
                  className="block whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  <span className="sr-only @2xl/results:hidden">
                    {t("results.columns.trajectory")}
                  </span>
                  {trajectoryText(t, row)}
                </TableCell>
                <TableCell
                  className="block whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  <span className="sr-only @2xl/results:hidden">
                    {t("results.columns.tenure")}
                  </span>
                  {tenureText(t, row)}
                </TableCell>
                <TableCell
                  className="block whitespace-normal @2xl/results:table-cell"
                  role="cell"
                >
                  <span className="sr-only @2xl/results:hidden">
                    {t("results.columns.status")}
                  </span>
                  {eligibilityText(
                    t,
                    row.eligibility,
                    view.run.status,
                    row.fullyScored,
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <ResultsPagination
        hasNext={view.hasNext}
        hasPrevious={view.hasPrevious}
        roleId={roleId}
        runId={view.run.id}
        rows={view.rows}
        t={t}
      />
    </div>
  );
}

/**
 * F6's candidates table: the newest completed `crust_search` run's summary
 * and up to fifty rows in provider order, independently of the strategy and
 * Run controls above it -- a failed read here shows its own unavailable
 * state rather than taking the whole tab down.
 */
export function SourcingResults({
  data,
  roleId,
}: Readonly<{ data: SourcingResultsData; roleId: string }>) {
  const t = useTranslations("Product.Role.sourcing");
  const router = useRouter();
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
        <EmptyCard
          description={t("results.emptyDescription")}
          title={t("results.emptyTitle")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ResultsTable roleId={roleId} t={t} view={data.view} />
          {data.view.run.judgementCriteriaCount > 0 &&
          data.view.run.eligibleCount > 0 ? (
            <p className="px-4 text-sm text-muted-foreground">
              {t("results.scoredCount", {
                scored: data.view.run.scoredCount,
                eligible: data.view.run.eligibleCount,
              })}
            </p>
          ) : null}
          {data.view.run.status === "failed" &&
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
