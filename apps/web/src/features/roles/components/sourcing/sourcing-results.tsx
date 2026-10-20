"use client";

import {
  useActionState,
  useEffect,
  useMemo,
  useOptimistic,
  useTransition,
} from "react";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  CircleAlertIcon,
  LayoutGridIcon,
  LoaderCircleIcon,
  PanelLeftIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress, ProgressLabel } from "@/components/ui/progress";

import type { CandidateReviewRunsData } from "@/features/roles/candidate-review-runs-data";
import type { SourcingResultsData } from "@/features/roles/sourcing-results-data";
import type {
  SourcingResultsPageQuery,
  SourcingResultsReviewRunView,
  SourcingResultsViewMode,
} from "@/features/roles/sourcing-results-view-model";
import {
  sourcingCandidateHref,
  sourcingResultsHref,
  sourcingResultsQuerySignature,
} from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";
import { requestSourcingRunRescoreAction } from "@/features/roles/sourcing-actions";
import {
  idleSourcingRescoreActionState,
  type SourcingRescoreActionState,
} from "@/features/roles/sourcing-action-state";

import { CandidateCardGrid } from "./candidate-card-grid";
import {
  CandidateDecisionSavesProvider,
  useCandidateDecisionSaves,
  type CandidateDecisionActor,
} from "./candidate-decision-saves";
import { ResultsBandTabs } from "./results-band-tabs";
import type { Translate } from "./results-evidence";
import { ResultsFilters } from "./results-filters";
import { ResultsPagination } from "./results-pagination";
import { ResultsEmptyCard, ResultsPageEmpty } from "./results-empty";
import { LinkedInImportDialog } from "./linkedin-import-dialog";
import { ReviewFocusView } from "./review-focus-view";
import {
  ReviewRunPicker,
  ReviewRunsUnavailableAlert,
} from "./review-run-picker";
import {
  useSourcingAddressWriter,
  useSourcingPollHold,
  useSourcingStatusRun,
} from "./sourcing-status-poller";
import { useStepNavigationPending } from "./sourcing-step-navigation";

/**
 * PRO-329 (D10). Why no row of this run can be decided, once for the page
 * rather than as a caption on every row. Null when decisions are open.
 */
function ReviewBanner({
  roleId,
  run,
  t,
  threadId,
}: Readonly<{
  roleId: string;
  run: SourcingResultsReviewRunView;
  t: Translate;
  threadId: string | null;
}>) {
  const linkClassName = "underline underline-offset-2";
  if (!run.roleActive) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>
          {t("results.decision.banner.roleInactiveTitle")}
        </AlertTitle>
        <AlertDescription>
          {t("results.decision.banner.roleInactive")}
        </AlertDescription>
      </Alert>
    );
  }
  if (!run.roleBrainApproved) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>
          {t("results.decision.banner.roleBrainNotApprovedTitle")}
        </AlertTitle>
        <AlertDescription>
          {t("results.decision.banner.roleBrainNotApproved")}
          <span className="block">
            <Link className={linkClassName} href={`/roles/${roleId}` as Route}>
              {t("results.decision.banner.roleBrainLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  if (run.runSuperseded) {
    const newestRunHref = (
      threadId === null
        ? `/roles/${roleId}/sourcing`
        : `/roles/${roleId}/sourcing?thread=${threadId}`
    ) as Route;
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("results.decision.banner.supersededTitle")}</AlertTitle>
        <AlertDescription>
          {t("results.decision.banner.superseded")}
          <span className="block">
            <Link className={linkClassName} href={newestRunHref}>
              {t("results.decision.banner.supersededLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

const currentViewAriaValue = "page" as const;
const viewSegmentClassNames = {
  focus: "rounded-r-none",
  cards: "-ml-px rounded-l-none",
} as const satisfies Record<SourcingResultsViewMode, string>;
const currentViewClassName = "bg-muted font-bold";

const viewIcons = {
  cards: LayoutGridIcon,
  focus: PanelLeftIcon,
} as const satisfies Record<SourcingResultsViewMode, typeof LayoutGridIcon>;

/**
 * PRO-370. Focus or Cards, in the URL alone: two links, so reload, Back and
 * Forward restore the view, each with an icon and its name. The current one is
 * `aria-current` and set in heavier type, so it is not told apart by fill
 * alone. `href` keeps the run, chat, filters, band and page.
 */
function ReviewViewToggle({
  choose,
  href,
  view,
  t,
}: Readonly<{
  /** Follows the link in a transition, so the load is announced. */
  choose: (view: SourcingResultsViewMode) => void;
  href: (view: SourcingResultsViewMode) => string;
  view: SourcingResultsViewMode;
  t: Translate;
}>) {
  const items = [
    { id: "focus", label: t("results.view.focus") },
    { id: "cards", label: t("results.view.cards") },
  ] as const;
  return (
    <div
      aria-label={t("results.view.label")}
      className="flex items-center"
      role="group"
    >
      {items.map((item) => {
        const Icon = viewIcons[item.id];
        const current = item.id === view;
        return (
          <Link
            aria-current={current ? currentViewAriaValue : undefined}
            className={cn(
              buttonVariants({ size: "sm", variant: "outline" }),
              viewSegmentClassNames[item.id],
              current && currentViewClassName,
            )}
            href={href(item.id) as Route}
            key={item.id}
            onNavigate={(event) => {
              event.preventDefault();
              choose(item.id);
            }}
            prefetch={false}
            scroll={false}
          >
            <Icon aria-hidden="true" data-icon="inline-start" />
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * The selected run's summary and one stable, server-filtered result page,
 * independently of the strategy and Run controls above it. A failed read
 * shows its own unavailable state.
 *
 * PRO-365: the header row holds the run picker and, once a completed run has
 * candidates ready for Outreach, a link there. It renders above every state
 * below, so a Role with other unfinished runs can reach them even when this
 * one has no results.
 */
export function SourcingResults({
  actor,
  ...props
}: SourcingResultsProps &
  Readonly<{
    /** The signed-in Member, shown as the one who made a decision at once. */
    actor: CandidateDecisionActor;
  }>) {
  return (
    <CandidateDecisionSavesProvider
      actor={actor}
      rows={
        props.data.status === "ready" && props.data.view.outcome === "loaded"
          ? props.data.view.rows
          : []
      }
    >
      <SourcingResultsContent {...props} />
    </CandidateDecisionSavesProvider>
  );
}

type SourcingResultsProps = Readonly<{
  /** The `?candidate=` the server read: the Focus view's first selection. */
  candidateId: string | null;
  data: SourcingResultsData;
  /** A LinkedIn import is running for this Role, so another cannot start. */
  importActive?: boolean;
  reviewRuns: CandidateReviewRunsData;
  roleId: string;
  query: SourcingResultsPageQuery;
  querySignature: string;
}>;

function SourcingResultsContent({
  candidateId,
  data,
  importActive = false,
  reviewRuns,
  roleId,
  query,
  querySignature,
}: SourcingResultsProps) {
  const t = useTranslations("Product.Role.sourcing");
  const { decidedDelta } = useCandidateDecisionSaves();
  const router = useRouter();
  const stepNavigationPending = useStepNavigationPending();
  const [navigationPending, startNavigation] = useTransition();
  const writeAddress = useSourcingAddressWriter();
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
  useSourcingPollHold(rescorePending || navigationPending);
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
  // What a Focus selection belongs to: the run and the list it was made in.
  // It reads the resolved query and the served page, not the address, because
  // the address gains the resolved band and page after the first paint, and a
  // reset on that would put the selection back to the one the address named.
  const focusListKey =
    loadedView === null
      ? ""
      : JSON.stringify([
          loadedView.run.id,
          data.status === "ready" ? data.threadId : null,
          effectiveQuery.band,
          effectiveQuery.tier,
          effectiveQuery.score,
          effectiveQuery.company,
          effectiveQuery.review,
          effectiveQuery.pageSize,
          loadedView.pagination.page,
        ]);
  const reviewRun =
    data.status === "ready" && data.review.status === "ready"
      ? data.review.run
      : null;
  const currentRun =
    loadedView === null
      ? null
      : {
          runId: loadedView.run.id,
          runNumber: loadedView.run.runNumber,
          source: loadedView.run.source,
          completedAt: loadedView.run.completedAt,
          undecidedCount:
            loadedView.run.status === "completed" && reviewRun !== null
              ? Math.max(0, reviewRun.undecidedCount - decidedDelta)
              : null,
        };
  const readyCount =
    loadedView?.run.status === "completed" && reviewRun !== null
      ? reviewRun.readyCount
      : 0;
  // What the controls show: the page on screen, and from the moment the
  // Member changes a control until its page has rendered, the query they
  // chose. The controls stay enabled, so a second change builds on the first.
  const settledQuery: SourcingResultsPageQuery = useMemo(
    () => ({
      ...effectiveQuery,
      page: loadedView?.pagination.page ?? effectiveQuery.page,
    }),
    [effectiveQuery, loadedView],
  );
  const [shownQuery, showQuery] = useOptimistic(settledQuery);
  const band: "match" | "near_miss" =
    shownQuery.band === "near_miss" ? "near_miss" : "match";
  // The one way a control on this screen starts a move: in a transition, with
  // the chosen query shown meanwhile, so that every control shares one pending
  // state. Links keep their real `href` for a new tab and hand a plain click
  // here.
  const follow = (next: SourcingResultsPageQuery, href: string) => {
    if (loadedView === null) return;
    startNavigation(() => {
      showQuery(next);
      router.push(href as Route, { scroll: false });
    });
  };
  const navigate = (next: SourcingResultsPageQuery) => {
    if (loadedView === null) return;
    follow(
      next,
      sourcingResultsHref(
        roleId,
        currentSearch,
        next,
        loadedView.run.id,
        data.status === "ready" ? (data.threadId ?? undefined) : undefined,
      ),
    );
  };

  useEffect(() => {
    if (loadedView === null || liveSignature !== querySignature) return;
    // A move to the other step is already on its way, and the URL written
    // here would be applied after it.
    if (stepNavigationPending?.current === true) return;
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
      undefined,
      // Canonicalizing keeps the open candidate; replacing a removed run pin
      // moves to another run, whose rows it does not name.
      {
        keepCandidate:
          pinnedRunId === null || pinnedRunId === loadedView.run.id,
      },
    );
    const current = `/roles/${roleId}/sourcing${currentSearch ? `?${currentSearch}` : ""}`;
    // The canonical URL only names what the server already rendered (the
    // resolved band, the clamped page, the loaded run), so it is written
    // without a navigation. A router replace would fetch the page again and
    // could land after a click and put the old URL back. The write changes
    // the live signature, which ends this effect until the next real read.
    if (canonical !== current) {
      writeAddress(canonical, { basedOn: currentSearch, derived: true });
    }
  }, [
    currentSearch,
    effectiveQuery,
    liveSignature,
    loadedView,
    querySignature,
    roleId,
    stepNavigationPending,
    writeAddress,
  ]);

  // The tab's status poller refreshes the route when this run's scoring moves.
  useSourcingStatusRun(
    loadedRun === null
      ? null
      : {
          completed: loadedRun.completedAt !== null,
          evaluationJobId: loadedRun.evaluationJobId,
          pendingJudgementCount: loadedRun.pendingJudgementCount,
          runId: loadedRun.id,
          status: loadedRun.status,
          waitingForRepair: queuedRepairAwaitingRead,
        },
  );

  const threadId = data.status === "ready" ? data.threadId : null;
  const pinnedHref = (
    state: SourcingResultsPageQuery,
    options?: Readonly<{ keepCandidate?: boolean }>,
  ) =>
    sourcingResultsHref(
      roleId,
      currentSearch,
      state,
      loadedView!.run.id,
      threadId ?? undefined,
      options,
    );
  // Another view of the same page keeps the open candidate; another page does
  // not, because the candidate belongs to the page being left.
  const toggleHref = (state: SourcingResultsPageQuery) =>
    pinnedHref(state, { keepCandidate: true });
  const focusHref = (resultId: string) =>
    sourcingCandidateHref(
      roleId,
      currentSearch,
      {
        ...effectiveQuery,
        page: loadedView!.pagination.page,
        view: "focus",
      },
      resultId,
      { runId: loadedView!.run.id, threadId: threadId ?? undefined },
    );
  // A decision the Member just confirmed counts at once; the run's own counts
  // follow with the page the save refreshes (PRO-430).
  const storedDecidedCount =
    reviewRun === null ? 0 : reviewRun.approvedCount + reviewRun.rejectedCount;
  const totalCount =
    reviewRun === null ? 0 : storedDecidedCount + reviewRun.undecidedCount;
  const decidedCount = Math.min(totalCount, storedDecidedCount + decidedDelta);
  const progressText = t("review.progress", {
    decided: decidedCount,
    total: totalCount,
  });

  return (
    <Card className="min-w-0 overflow-clip">
      <CardHeader>
        <CardTitle className="type-section-title">
          <h2>{t("results.title")}</h2>
        </CardTitle>
      </CardHeader>
      <div className="flex flex-wrap items-center gap-2 px-4 empty:hidden">
        <ReviewRunPicker
          currentRun={currentRun}
          currentSearch={currentSearch}
          currentThreadId={threadId}
          reviewRuns={reviewRuns}
          roleId={roleId}
          view={effectiveQuery.view}
        />
        {threadId === null ? null : (
          <LinkedInImportDialog
            disabled={importActive}
            roleId={roleId}
            threadId={threadId}
          />
        )}
        {loadedView === null ? null : (
          <ReviewViewToggle
            choose={(view) =>
              follow(
                { ...shownQuery, view },
                toggleHref({ ...shownQuery, view }),
              )
            }
            href={(view) => toggleHref({ ...shownQuery, view })}
            t={t}
            view={shownQuery.view}
          />
        )}
        {readyCount > 0 ? (
          <Link
            className={cn(
              buttonVariants({ size: "sm", variant: "outline" }),
              "ml-auto",
            )}
            href={`/roles/${roleId}/outreach` as Route}
          >
            {t("reviewRuns.sendToOutreach", { count: readyCount })}
          </Link>
        ) : null}
      </div>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {reviewRuns.status === "unavailable" ? (
          <ReviewRunsUnavailableAlert />
        ) : null}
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
          <>
            <div aria-busy={navigationPending} className="min-w-0 space-y-3">
              <p className="sr-only" role="status">
                {navigationPending ? t("results.loading") : ""}
              </p>
              <p className="type-caption text-muted-foreground">
                {navigationPending ? (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="mr-1 inline size-3.5 animate-spin align-text-bottom motion-reduce:animate-none"
                  />
                ) : null}
                {data.view.run.source === "linkedin_url_import"
                  ? data.view.run.requestedByName === null
                    ? t("results.summaryImportNoName", {
                        date: new Date(data.view.run.createdAt),
                        matchCount: data.view.run.matchCount,
                        nearMissCount: data.view.run.nearMissCount,
                        runNumber: data.view.run.runNumber,
                      })
                    : t("results.summaryImport", {
                        date: new Date(data.view.run.createdAt),
                        matchCount: data.view.run.matchCount,
                        name: data.view.run.requestedByName,
                        nearMissCount: data.view.run.nearMissCount,
                        runNumber: data.view.run.runNumber,
                      })
                  : data.view.run.kind === "checklist"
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
              {data.view.run.status !== "completed" ? null : data.review
                  .status === "unavailable" ? (
                <Alert variant="warning">
                  <CircleAlertIcon aria-hidden="true" />
                  <AlertTitle>
                    {t("results.decision.unavailableTitle")}
                  </AlertTitle>
                  <AlertDescription>
                    {t("results.decision.unavailableDescription")}
                  </AlertDescription>
                </Alert>
              ) : (
                <ReviewBanner
                  roleId={roleId}
                  run={data.review.run}
                  t={t}
                  threadId={data.threadId}
                />
              )}
              {data.view.run.kind === "checklist" ? (
                <ResultsBandTabs
                  band={band}
                  navigate={navigate}
                  query={shownQuery}
                  t={t}
                  view={data.view}
                />
              ) : null}
              <ResultsFilters
                hideTier={data.view.run.kind === "checklist"}
                query={shownQuery}
                view={data.view}
                navigate={navigate}
                t={t}
              />
              {reviewRun !== null &&
              data.view.run.status === "completed" &&
              totalCount > 0 ? (
                <Progress
                  aria-label={progressText}
                  aria-valuetext={progressText}
                  max={totalCount}
                  value={decidedCount}
                >
                  <ProgressLabel render={<span role="status" />}>
                    {progressText}
                  </ProgressLabel>
                </Progress>
              ) : null}
              {data.view.rows.length === 0 ? (
                <ResultsPageEmpty
                  query={effectiveQuery}
                  t={t}
                  view={data.view}
                />
              ) : effectiveQuery.view === "cards" ? (
                <CandidateCardGrid
                  asOfUtc={data.asOfUtc}
                  focusHref={focusHref}
                  query={effectiveQuery}
                  requirementLabels={data.requirementLabels}
                  review={reviewRun}
                  roleId={roleId}
                  t={t}
                  threadId={data.threadId}
                  view={data.view}
                />
              ) : (
                <ReviewFocusView
                  asOfUtc={data.asOfUtc}
                  candidateId={candidateId}
                  currentSearch={currentSearch}
                  key={focusListKey}
                  nextPageHref={
                    data.view.pagination.hasNext
                      ? pinnedHref({
                          ...shownQuery,
                          page: shownQuery.page + 1,
                        })
                      : null
                  }
                  onNextPage={() =>
                    follow(
                      { ...shownQuery, page: shownQuery.page + 1 },
                      pinnedHref({
                        ...shownQuery,
                        page: shownQuery.page + 1,
                      }),
                    )
                  }
                  outreachReadyCount={readyCount > 0 ? readyCount : null}
                  query={{
                    ...effectiveQuery,
                    page: data.view.pagination.page,
                  }}
                  requirementLabels={data.requirementLabels}
                  review={reviewRun}
                  roleId={roleId}
                  selectedProfile={data.selectedProfile}
                  threadId={data.threadId}
                  view={data.view}
                />
              )}
              <ResultsPagination
                href={(page) => pinnedHref({ ...shownQuery, page })}
                navigate={navigate}
                query={shownQuery}
                view={data.view}
                t={t}
              />
            </div>
            {data.view.run.eligibleCount > 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("results.scoredCount", {
                  scored: data.view.run.scoredCount,
                  eligible: data.view.run.eligibleCount,
                })}
              </p>
            ) : null}
            {data.view.run.kind !== "checklist" &&
            data.view.run.status === "failed" &&
            data.view.run.failureCode === "sourcing_scoring_incomplete" ? (
              <div className="space-y-3 border-t pt-4">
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
          </>
        )}
      </CardContent>
    </Card>
  );
}
