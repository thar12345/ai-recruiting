"use client";

import { useActionState, useEffect, useTransition } from "react";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleAlertIcon, UsersIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  SourcingResultsPageQuery,
  SourcingResultsRowView,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import {
  sourcingResultsHref,
  sourcingResultsQuerySignature,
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
    if (fullyScored) return t("results.status.scoredRunIncomplete");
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

function matchText(t: Translate, row: SourcingResultsRowView): string {
  if (row.eligibility !== "eligible") return t("results.match.notJudged");
  if (!row.fullyScored) {
    return row.matchScore === null
      ? t("results.match.provisionalNotRanked")
      : t("results.match.provisionalScore", {
          score: scoreText(row.matchScore),
        });
  }
  return row.evaluatedScore === null
    ? t("results.match.notRanked")
    : t("results.match.score", { score: scoreText(row.evaluatedScore) });
}

/** Stored scores have four decimal places; preserve threshold-neighbor values. */
function scoreText(score: number): string {
  return new Intl.NumberFormat("en", { maximumFractionDigits: 4 }).format(
    score,
  );
}

/** A row without saved Tier evidence may still be evaluating, may be
 * ineligible, or may be missing a complete evaluation. */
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
    ? row.fullyScored && row.evaluationKind === "not_ranked"
      ? t("results.match.notRanked")
      : t(`results.tier.${unscoredKind(row, runStatus)}`)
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

function ResultsFilters({
  query,
  view,
  navigate,
  t,
  busy,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
}>) {
  const companyOptions = [...view.companyOptions];
  if (
    query.company !== null &&
    !companyOptions.some((item) => item.value === query.company)
  ) {
    companyOptions.push({
      value: query.company,
      label: t("results.filters.unknownSelectedCompany"),
    });
  }
  const change = (patch: Partial<SourcingResultsPageQuery>) =>
    navigate({ ...query, ...patch, page: 1 });
  const hasFilters =
    query.company !== null || query.tier !== "all" || query.score !== "all";
  const companyItems = [
    { value: "all", label: t("results.filters.all") },
    ...companyOptions.map((option) => ({
      value: option.value,
      label:
        option.value === "unknown"
          ? t("results.filters.companyNotRecorded")
          : option.label,
    })),
  ];
  const tierItems = [
    { value: "all", label: t("results.filters.all") },
    ...([1, 2, 3] as const).map((tier) => ({
      value: String(tier),
      label: t("results.tier.value", { tier }),
    })),
    { value: "not_fully_scored", label: t("results.tier.notFullyScored") },
  ];
  const scoreItems = [
    { value: "all", label: t("results.filters.all") },
    { value: "80_plus", label: t("results.filters.score80Plus") },
    { value: "50_to_80", label: t("results.filters.score50To80") },
    { value: "below_50", label: t("results.filters.scoreBelow50") },
  ];
  const pageSizeItems = ([25, 50, 100] as const).map((size) => ({
    value: String(size),
    label: String(size),
  }));
  return (
    <div
      className="flex flex-wrap items-end gap-3"
      role="group"
      aria-label={t("results.filters.title")}
    >
      <div className="min-w-40 flex-1 space-y-1 sm:max-w-64">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-company"
        >
          {t("results.filters.company")}
        </label>
        <Select
          disabled={busy}
          items={companyItems}
          value={query.company ?? "all"}
          onValueChange={(value) =>
            change({ company: value === "all" ? null : value })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-company"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {companyItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-36 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-tier"
        >
          {t("results.filters.tier")}
        </label>
        <Select
          disabled={busy}
          items={tierItems}
          value={query.tier}
          onValueChange={(value) =>
            change({ tier: value as SourcingResultsPageQuery["tier"] })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-tier"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {tierItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-40 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-score"
        >
          {t("results.filters.score")}
        </label>
        <Select
          disabled={busy}
          items={scoreItems}
          value={query.score}
          onValueChange={(value) =>
            change({ score: value as SourcingResultsPageQuery["score"] })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-score"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {scoreItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="min-w-32 space-y-1">
        <label
          className="type-label font-medium"
          htmlFor="sourcing-results-size"
        >
          {t("results.filters.pageSize")}
        </label>
        <Select
          disabled={busy}
          items={pageSizeItems}
          value={String(query.pageSize)}
          onValueChange={(value) =>
            change({
              pageSize: Number(value) as SourcingResultsPageQuery["pageSize"],
            })
          }
        >
          <SelectTrigger
            className="w-full"
            id="sourcing-results-size"
            size="sm"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageSizeItems.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {hasFilters ? (
        <Button
          disabled={busy}
          onClick={() => change({ company: null, tier: "all", score: "all" })}
          size="sm"
          type="button"
          variant="outline"
        >
          {t("results.filters.clear")}
        </Button>
      ) : null}
    </div>
  );
}

function ResultsPagination({
  query,
  view,
  href,
  navigate,
  t,
  busy,
}: Readonly<{
  query: SourcingResultsPageQuery;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  href: (page: number) => string;
  navigate: (next: SourcingResultsPageQuery) => void;
  t: Translate;
  busy: boolean;
}>) {
  const { pagination } = view;
  const pageNumbers = Array.from(
    { length: pagination.totalPages },
    (_, index) => index + 1,
  );
  return (
    <nav
      aria-label={t("results.pagination.label")}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="type-caption text-muted-foreground" role="status">
        {t("results.pagination.range", {
          start: pagination.rangeStart,
          end: pagination.rangeEnd,
          total: pagination.totalCount,
        })}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {pagination.hasPrevious && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page - 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.previous")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.previous")}
          </Button>
        )}
        <label className="type-label" htmlFor="sourcing-results-page">
          {t("results.pagination.pageLabel")}
        </label>
        <Select
          items={pageNumbers.map((page) => ({
            value: String(page),
            label: String(page),
          }))}
          value={String(pagination.page)}
          disabled={pagination.totalPages === 0 || busy}
          onValueChange={(value) => navigate({ ...query, page: Number(value) })}
        >
          <SelectTrigger id="sourcing-results-page" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            {pageNumbers.map((page) => (
              <SelectItem key={page} value={String(page)}>
                {page}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="type-caption text-muted-foreground">
          {t("results.pagination.ofPages", { pages: pagination.totalPages })}
        </span>
        {pagination.hasNext && !busy ? (
          <Link
            className={buttonVariants({ variant: "outline", size: "sm" })}
            href={href(pagination.page + 1) as Route}
            prefetch={false}
            scroll={false}
          >
            {t("results.pagination.next")}
          </Link>
        ) : (
          <Button disabled size="sm" type="button" variant="outline">
            {t("results.pagination.next")}
          </Button>
        )}
      </div>
    </nav>
  );
}

function ResultsTable({
  query,
  navigate,
  href,
  t,
  view,
  busy,
}: Readonly<{
  query: SourcingResultsPageQuery;
  navigate: (next: SourcingResultsPageQuery) => void;
  href: (page: number) => string;
  t: Translate;
  view: SourcingResultsView & Readonly<{ outcome: "loaded" }>;
  busy: boolean;
}>) {
  // Judgement-only reasons are absent in signal-only runs; deterministic Tier
  // is still real saved evaluation evidence and remains visible.
  const hasJudgement = view.run.judgementCriteriaCount > 0;

  return (
    <div aria-busy={busy} className="@container/results min-w-0 space-y-3">
      <p className="type-caption text-muted-foreground">
        {t("results.summary", {
          netNewCount: view.run.netNewCount,
          returnedCount: view.run.returnedCount,
          runNumber: view.run.runNumber,
        })}
        {view.run.status === "evaluating" ? t("results.scoringNote") : null}
      </p>
      <ResultsFilters
        busy={busy}
        query={query}
        view={view}
        navigate={navigate}
        t={t}
      />
      {view.rows.length === 0 ? (
        <EmptyCard
          description={
            view.pagination.totalCount === 0 &&
            (query.company !== null ||
              query.tier !== "all" ||
              query.score !== "all")
              ? t("results.filters.noMatchesDescription")
              : t("results.emptyAfterRunDescription")
          }
          title={
            view.pagination.totalCount === 0 &&
            (query.company !== null ||
              query.tier !== "all" ||
              query.score !== "all")
              ? t("results.filters.noMatchesTitle")
              : t("results.emptyAfterRunTitle")
          }
        />
      ) : (
        <Table
          className="block @2xl/results:table @2xl/results:min-w-[1080px] @2xl/results:table-auto"
          role="table"
          scrollRegionLabel={t("results.tableScrollLabel")}
        >
          <TableCaption className="sr-only">
            {t("results.caption", { returnedCount: view.run.returnedCount })}
          </TableCaption>
          <TableHeader
            className="sr-only @2xl/results:not-sr-only @2xl/results:table-header-group"
            role="rowgroup"
          >
            <TableRow role="row">
              <TableHead
                className="w-[20%] min-w-44 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.candidate")}
              </TableHead>
              <TableHead role="columnheader" scope="col">
                {t("results.columns.currentRole")}
              </TableHead>
              <TableHead role="columnheader" scope="col">
                {t("results.columns.match")}
              </TableHead>
              <TableHead
                className="min-w-20 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.tier")}
              </TableHead>
              {hasJudgement ? (
                <TableHead role="columnheader" scope="col">
                  {t("results.columns.reason")}
                </TableHead>
              ) : null}
              <TableHead
                className="min-w-36 whitespace-normal"
                role="columnheader"
                scope="col"
              >
                {t("results.columns.trajectory")}
              </TableHead>
              <TableHead
                className="min-w-28 whitespace-normal"
                role="columnheader"
                scope="col"
              >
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
                  key={row.resultId}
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
                    {matchText(t, row)}
                  </TableCell>
                  <TableCell
                    className="block whitespace-normal @2xl/results:table-cell"
                    role="cell"
                  >
                    <span className="sr-only @2xl/results:hidden">
                      {t("results.columns.tier")}
                    </span>
                    {tierText(t, row, view.run.status)}
                  </TableCell>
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
      )}
      <ResultsPagination
        busy={busy}
        href={href}
        navigate={navigate}
        query={query}
        view={view}
        t={t}
      />
    </div>
  );
}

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
  const navigate = (next: SourcingResultsPageQuery) => {
    if (loadedView === null) return;
    startNavigation(() =>
      router.push(
        sourcingResultsHref(
          roleId,
          currentSearch,
          next,
          loadedView.run.id,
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
        ...query,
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
    liveSignature,
    loadedView,
    query,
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
        <EmptyCard
          description={t("results.emptyDescription")}
          title={t("results.emptyTitle")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ResultsTable
            busy={navigationPending}
            href={(page) =>
              sourcingResultsHref(
                roleId,
                currentSearch,
                { ...query, page },
                loadedView!.run.id,
              )
            }
            navigate={navigate}
            query={query}
            t={t}
            view={data.view}
          />
          {data.view.run.eligibleCount > 0 ? (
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
