"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";

import Link from "next/link";
import type { Route } from "next";
import { useTranslations } from "next-intl";
import {
  ChevronDownIcon,
  CircleAlertIcon,
  LoaderCircleIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  sourcingCardsPageResponseSchema,
  sourcingCardsPageSize,
  type SourcingCardsBand,
  type SourcingCardsPageResponse,
} from "@/features/roles/sourcing-cards-contract";
import type {
  SourcingChatCardsData,
  SourcingChatCardsGroup,
} from "@/features/roles/sourcing-chat-cards-data";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import type { SourcingEarlierCardsRunView } from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";

import { CandidateCard } from "./candidate-card";
import {
  CandidateDecisionSavesProvider,
  type CandidateDecisionActor,
} from "./candidate-decision-saves";
import { composerInputId } from "./sourcing-composer-focus";
import {
  useSourcingPollHold,
  useSourcingStatusRun,
} from "./sourcing-status-poller";

/**
 * Show more asks for the next page inside a transition, so the button answers
 * the click in the render it triggers: its busy state must not wait for the
 * list of cards behind it to render again.
 */
function ShowMoreButton({
  busy,
  disabled,
  label,
  onShowMore,
}: Readonly<{
  busy: boolean;
  disabled: boolean;
  label: string;
  onShowMore: () => void;
}>) {
  const [pending, startTransition] = useTransition();
  // The transition window is not covered by the cards' own hold, which is taken
  // once the read starts.
  useSourcingPollHold(pending);
  return (
    <Button
      aria-busy={pending || busy}
      className="min-h-11 w-full lg:min-h-0"
      disabled={pending || disabled}
      onClick={() => startTransition(onShowMore)}
      type="button"
      variant="outline"
    >
      {pending || busy ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
        />
      ) : null}
      {label}
    </Button>
  );
}

/** What the cards need from the chat around them. */
export type CandidateCardsEnv = Readonly<{
  actor: CandidateDecisionActor;
  /** Today's UTC day, which measures a stint that has no end. */
  asOfUtc: string;
  /** A chat made with the previous search is locked for messages, so the
   * cards offer no shortcut to the composer. Their decisions stay open. */
  locked: boolean;
  roleId: string;
  threadId: string | null;
}>;

type Group = "match" | "near";

/** Rows Show more read after a group's first page, and the page it reached. */
type Extra = Readonly<{
  lastPage: number;
  pagination: SourcingResultsPaginationView | null;
  rows: readonly SourcingResultsRowView[];
}>;
const noExtra: Extra = Object.freeze({
  lastPage: 1,
  pagination: null,
  rows: [],
});

/** One Show more the Member asked for: the band's next page. */
type ShowMoreRequest = Readonly<{
  band: SourcingCardsBand;
  group: Group;
  page: number;
}>;

type LoadState = Readonly<{
  failed: Group | null;
  loading: Group | null;
  /** How many cards the last Show more added, for the announcement. */
  loadedCount: number;
}>;
const idleLoad: LoadState = Object.freeze({
  failed: null,
  loading: null,
  loadedCount: 0,
});

/** Pages of Show more read again at once after the server rendered again. */
const refetchConcurrency = 3;

/**
 * Runs the tasks with at most `limit` in flight and answers how each settled,
 * in the order given. It starts no task once `signal` aborts, and the answer
 * of an aborted run is not to be read.
 */
async function settleBounded<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number,
  signal: AbortSignal,
): Promise<PromiseSettledResult<T>[]> {
  const settled = new Array<PromiseSettledResult<T>>(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length && !signal.aborted) {
      const index = next;
      next += 1;
      const task = tasks[index];
      if (task === undefined) return;
      try {
        settled[index] = { status: "fulfilled", value: await task() };
      } catch (reason) {
        settled[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker),
  );
  return settled;
}

/**
 * Reads one page of a run's band through the cards route. Throws on a refusal,
 * on an answer that is not the contract and on a page of another band, so a
 * caller treats every failure alike.
 */
async function fetchCardsPage(
  env: Readonly<{ roleId: string; threadId: string | null }>,
  runId: string,
  band: SourcingCardsBand,
  page: number,
  signal: AbortSignal,
  withLabels = false,
): Promise<SourcingCardsPageResponse> {
  if (env.threadId === null) throw new Error("cards_no_chat");
  const query = new URLSearchParams({
    band,
    ...(withLabels ? { labels: "1" } : {}),
    page: String(page),
    run: runId,
    thread: env.threadId,
  });
  const response = await fetch(
    `/api/roles/${env.roleId}/sourcing/cards?${query.toString()}`,
    {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "manual",
      signal,
    },
  );
  if (!response.ok) throw new Error("cards_refused");
  const parsed = sourcingCardsPageResponseSchema.safeParse(
    await response.json(),
  );
  if (!parsed.success || parsed.data.band !== band) {
    throw new Error("cards_invalid");
  }
  return parsed.data;
}

/** Why a run's candidates cannot be decided, when they cannot: the Role is not
 * active, its Brain is not approved, or a newer search carried them forward. The
 * chat's cards and the pack panel say it in the same words. */
export function CardsBanner({
  review,
  roleId,
  threadId,
}: Readonly<{
  review: SourcingResultsReviewRunView;
  roleId: string;
  threadId: string | null;
}>) {
  const tc = useTranslations("Product.Role.sourcing.components.cards.banner");
  const linkClassName = "underline underline-offset-2";
  if (!review.roleActive) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("roleInactiveTitle")}</AlertTitle>
        <AlertDescription>{tc("roleInactive")}</AlertDescription>
      </Alert>
    );
  }
  if (!review.roleBrainApproved) {
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("roleBrainNotApprovedTitle")}</AlertTitle>
        <AlertDescription>
          {tc("roleBrainNotApproved")}
          <span className="block">
            <Link className={linkClassName} href={`/roles/${roleId}` as Route}>
              {tc("roleBrainLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  if (review.runSuperseded) {
    const newestHref = (
      threadId === null
        ? `/roles/${roleId}/sourcing`
        : `/roles/${roleId}/sourcing?thread=${threadId}`
    ) as Route;
    return (
      <Alert variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{tc("supersededTitle")}</AlertTitle>
        <AlertDescription>
          {tc("superseded")}
          <span className="block">
            <Link className={linkClassName} href={newestHref}>
              {tc("supersededLink")}
            </Link>
          </span>
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}

/**
 * The rows each group shows: the page the server rendered, then the rows Show
 * more added. A row is shown once, in the first place it is found (a refresh can
 * move a person between bands, or bring a row forward from a later page), and the
 * server's own copy wins over one read earlier, so a decision or a judged
 * verdict is never shown stale.
 */
export function reconcileCardRows(
  base: Readonly<Record<Group, readonly SourcingResultsRowView[]>>,
  extra: Readonly<Record<Group, readonly SourcingResultsRowView[]>>,
): Readonly<Record<Group, readonly SourcingResultsRowView[]>> {
  const seen = new Set<string>();
  const take = (rows: readonly SourcingResultsRowView[]) =>
    rows.filter((row) => {
      if (seen.has(row.resultId)) return false;
      seen.add(row.resultId);
      return true;
    });
  const baseMatch = take(base.match);
  const baseNear = take(base.near);
  return {
    match: [...baseMatch, ...take(extra.match)],
    near: [...baseNear, ...take(extra.near)],
  };
}

function CardsReady({
  data,
  env,
  turnId,
  watchRun,
}: Readonly<{
  data: Extract<SourcingChatCardsData, { status: "ready" }>;
  env: CandidateCardsEnv;
  turnId: string | null;
  /** Whether the status poller follows this run: only the chat's newest search
   * is in flight, and the poller watches one run. */
  watchRun: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  const headingId = useId();
  const listRef = useRef<HTMLElement>(null);
  const focusAfterLoad = useRef<string | null>(null);
  const [extra, setExtra] = useState<Readonly<Record<Group, Extra>>>({
    match: noExtra,
    near: noExtra,
  });
  const extraRef = useRef(extra);
  // The review state of the last page Show more read, held only until the
  // server renders again: the render's own reading is newer.
  const [reviewOverride, setReviewOverride] = useState<Readonly<{
    base: SourcingResultsReviewRunView;
    value: SourcingResultsReviewRunView;
  }> | null>(null);
  const [nearOpen, setNearOpen] = useState(false);
  const [load, setLoad] = useState<LoadState>(idleLoad);
  const [request, setRequest] = useState<ShowMoreRequest | null>(null);
  const { run } = data;
  const runId = run.id;
  const review =
    reviewOverride !== null && reviewOverride.base === data.review
      ? reviewOverride.value
      : data.review;
  const legacy = run.kind === "legacy";
  const { roleId, threadId } = env;

  useSourcingStatusRun(
    watchRun
      ? {
          completed: run.completedAt !== null,
          evaluationJobId: run.evaluationJobId,
          pendingJudgementCount: run.pendingJudgementCount,
          runId: run.id,
          status: run.status,
          waitingForRepair: false,
        }
      : null,
  );
  // A read in flight is not interrupted by the poll's refresh, which would
  // replace the rows it is about to add to.
  useSourcingPollHold(load.loading !== null);

  useEffect(() => {
    extraRef.current = extra;
  }, [extra]);

  useEffect(() => {
    const id = focusAfterLoad.current;
    if (id === null) return;
    focusAfterLoad.current = null;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-result-id="${id}"] h3`)
      ?.focus();
  }, [extra]);

  // Show more reads in an effect, so the read is cancelled when the Member asks
  // again, leaves the chat or the cards are replaced.
  useEffect(() => {
    if (request === null) return;
    const controller = new AbortController();
    const read = async () => {
      try {
        const page = await fetchCardsPage(
          { roleId, threadId },
          runId,
          request.band,
          request.page,
          controller.signal,
        );
        if (controller.signal.aborted) return;
        const { group } = request;
        const added = page.rows;
        focusAfterLoad.current = added[0]?.resultId ?? null;
        setExtra((previous) => ({
          ...previous,
          [group]: {
            lastPage: request.page,
            pagination: page.pagination,
            rows: [...previous[group].rows, ...added],
          },
        }));
        setReviewOverride({ base: data.review, value: page.review });
        setLoad({ failed: null, loading: null, loadedCount: added.length });
      } catch {
        if (controller.signal.aborted) return;
        setLoad({ failed: request.group, loading: null, loadedCount: 0 });
      }
    };
    void read();
    return () => controller.abort();
    // `data.review` is the render the override is tied to, read once per request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, roleId, runId, threadId]);

  // The server rendered again (the poll saw the search move, or a decision
  // refreshed the page): the pages Show more added were read before it and are
  // read again, a few at a time, so a row that has since been judged or decided
  // is not stale and a long list does not wait on one page after another.
  const renderedData = useRef(data);
  useEffect(() => {
    if (renderedData.current === data) return;
    renderedData.current = data;
    const groups = (["match", "near"] as const).filter(
      (group) => extraRef.current[group].lastPage > 1,
    );
    if (groups.length === 0) return;
    const controller = new AbortController();
    const refetch = async () => {
      const reads = groups.map((group) => {
        const band: SourcingCardsBand = legacy
          ? "all"
          : group === "match"
            ? "match"
            : "near_miss";
        return { band, group, lastPage: extraRef.current[group].lastPage };
      });
      const settled = await settleBounded(
        reads.flatMap(({ band, lastPage }) =>
          Array.from(
            { length: lastPage - 1 },
            (_, index) => () =>
              fetchCardsPage(
                { roleId, threadId },
                runId,
                band,
                index + 2,
                controller.signal,
              ),
          ),
        ),
        refetchConcurrency,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      let offset = 0;
      for (const { group, lastPage } of reads) {
        const pages = settled.slice(offset, offset + lastPage - 1);
        offset += lastPage - 1;
        const rows: SourcingResultsRowView[] = [];
        let pagination: SourcingResultsPaginationView | null = null;
        let complete = true;
        for (const page of pages) {
          if (page.status !== "fulfilled") {
            complete = false;
            break;
          }
          rows.push(...page.value.rows);
          pagination = page.value.pagination;
        }
        // A group with a page that failed keeps the pages it had; a decision
        // on a row that moved is refused by the door, not stored wrong.
        if (!complete) continue;
        setExtra((previous) => ({
          ...previous,
          [group]: { lastPage, pagination, rows },
        }));
      }
    };
    void refetch();
    return () => controller.abort();
  }, [data, legacy, roleId, runId, threadId]);

  const shown = reconcileCardRows(
    { match: data.matches.rows, near: data.nearMisses.rows },
    { match: extra.match.rows, near: extra.near.rows },
  );
  const matchRows = shown.match;
  const nearRows = shown.near;
  const pagination: Readonly<Record<Group, SourcingResultsPaginationView>> = {
    match: extra.match.pagination ?? data.matches.pagination,
    near: extra.near.pagination ?? data.nearMisses.pagination,
  };
  const matchTotal = pagination.match.totalCount;
  const nearTotal = pagination.near.totalCount;
  // A card counts as shown once it is on the page: a collapsed near miss was
  // never in front of the Member, so it is not part of what the decision was
  // made among.
  const cardsShown = matchRows.length + (nearOpen ? nearRows.length : 0);

  const presentationFor = (
    group: Group,
    row: SourcingResultsRowView,
    indexInGroup: number,
  ): SourcingResultsDecisionPresentation => {
    const ordinal =
      (group === "match" ? 0 : matchRows.length) + indexInGroup + 1;
    // The strategy version is the row's own: the one its evaluation is fenced
    // to, which the action checks against the one the context names.
    const strategyVersionId = row.review?.strategyVersionId;
    if (turnId !== null && !legacy && strategyVersionId !== undefined) {
      return {
        kind: "chat",
        turnId,
        cardOrdinal: ordinal,
        cardsShown: Math.max(cardsShown, ordinal),
        band: group === "match" ? "match" : "near_miss",
        promptVersionId: strategyVersionId,
      };
    }
    return {
      kind: "page",
      band: legacy ? "all" : group === "match" ? "match" : "near_miss",
      review: "all",
      tier: "all",
      score: "all",
      company: null,
      view: "cards",
      page: Math.floor(indexInGroup / sourcingCardsPageSize) + 1,
      pageSize: sourcingCardsPageSize,
      ordinalOnPage: (indexInGroup % sourcingCardsPageSize) + 1,
    };
  };

  const showMore = (group: Group) => {
    const current = pagination[group];
    if (load.loading !== null || !current.hasNext || threadId === null) {
      return;
    }
    setLoad({ failed: null, loading: group, loadedCount: 0 });
    setRequest({
      band: legacy ? "all" : group === "match" ? "match" : "near_miss",
      group,
      page: current.page + 1,
    });
  };

  // With no one to show the empty state speaks for itself: a heading counting
  // zero people would only repeat it.
  const empty = matchTotal === 0 && nearTotal === 0;
  const heading = empty
    ? null
    : run.source === "linkedin_url_import"
      ? // An import floors a Hidden profile at Near miss, so the people it
        // brought in are the matches and the near misses together.
        tc("headingImport", { count: matchTotal + nearTotal })
      : legacy
        ? tc("headingCandidates", { count: matchTotal })
        : matchTotal > 0
          ? tc("heading", { count: matchTotal })
          : tc("headingNearMissesOnly");

  const renderGroup = (
    group: Group,
    rows: readonly SourcingResultsRowView[],
    label: string,
  ) => (
    <>
      <ul
        aria-label={label}
        className="grid list-none grid-cols-1 gap-3 p-0 @min-[520px]:grid-cols-2"
      >
        {rows.map((row, index) => (
          <li className="min-w-0" key={row.resultId}>
            <CandidateCard
              asOfUtc={env.asOfUtc}
              nearMiss={group === "near"}
              presentation={presentationFor(group, row, index)}
              requirementLabels={data.requirementLabels}
              review={review}
              roleId={roleId}
              row={row}
              run={run}
              t={t}
              threadId={threadId}
            />
          </li>
        ))}
      </ul>
      {pagination[group].hasNext ? (
        <div className="flex flex-col gap-2">
          {load.failed === group ? (
            <Alert role="alert" variant="destructive">
              <AlertDescription>{tc("loadMoreFailed")}</AlertDescription>
            </Alert>
          ) : null}
          <ShowMoreButton
            busy={load.loading === group}
            disabled={load.loading !== null}
            label={
              group === "match"
                ? tc("showMoreMatches")
                : tc("showMoreNearMisses")
            }
            onShowMore={() => showMore(group)}
          />
        </div>
      ) : null}
    </>
  );

  const nearChevronClass = nearOpen ? "rotate-180" : undefined;

  return (
    <CandidateDecisionSavesProvider
      actor={env.actor}
      rows={[...matchRows, ...nearRows]}
    >
      <section
        aria-labelledby={heading === null ? undefined : headingId}
        aria-label={heading === null ? tc("matchesLabel") : undefined}
        className="@container flex min-w-0 flex-col gap-3"
        data-slot="candidate-cards"
        ref={listRef}
      >
        {heading === null ? null : (
          <h2 className="type-section-title break-words" id={headingId}>
            {heading}
          </h2>
        )}
        <CardsBanner review={review} roleId={roleId} threadId={threadId} />
        {empty ? (
          <div className="flex flex-col items-start gap-2">
            <p className="type-body">{tc("empty")}</p>
            {env.locked ? null : (
              <Button
                onClick={() =>
                  document.getElementById(composerInputId)?.focus()
                }
                size="sm"
                type="button"
                variant="outline"
              >
                {tc("changePrompt")}
              </Button>
            )}
          </div>
        ) : null}
        {matchRows.length === 0
          ? null
          : renderGroup("match", matchRows, tc("matchesLabel"))}
        {nearTotal === 0 ? null : (
          <Collapsible
            className="flex flex-col gap-3"
            onOpenChange={setNearOpen}
            open={nearOpen}
          >
            <CollapsibleTrigger
              render={
                <Button
                  className="min-h-11 w-full justify-between lg:min-h-0"
                  type="button"
                  variant="outline"
                />
              }
            >
              {tc("nearMisses", { count: nearTotal })}
              <ChevronDownIcon
                aria-hidden="true"
                className={nearChevronClass}
              />
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-3">
              {renderGroup("near", nearRows, tc("nearMissesLabel"))}
            </CollapsibleContent>
          </Collapsible>
        )}
        {review.readyCount > 0 ? (
          <Link
            className={cn(
              buttonVariants({ size: "sm", variant: "outline" }),
              "self-start",
            )}
            href={`/roles/${roleId}/outreach` as Route}
          >
            {tc("readyForOutreach", { count: review.readyCount })}
          </Link>
        ) : null}
        <p className="sr-only" role="status">
          {load.loading !== null
            ? tc("loadingMore")
            : load.loadedCount > 0
              ? tc("loadedMore", { count: load.loadedCount })
              : ""}
        </p>
      </section>
    </CandidateDecisionSavesProvider>
  );
}

function UnavailableCards() {
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  return (
    <Alert role="status">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>{tc("unavailable")}</AlertDescription>
    </Alert>
  );
}

/**
 * PRO-489. The `candidate_cards` component: a finished search's candidates as
 * cards the Member approves or rejects, matches first and the near misses in a
 * collapsed group. The server reads the first hundred of each band with the
 * chat (`data`); Show more reads the next page of one band into the same list.
 * A decision goes through the same doors the Review step used, stored with where
 * the card sat: the turn it hung on and its place among the cards (decision
 * context version 3), or the page it was read on when the run has no turn to
 * name (version 2). Nothing here locks a decision: a chat made with the previous
 * search is read-only for messages only, so the people it left undecided can
 * still be approved or rejected.
 */
export function CandidateCardsComponent({
  data,
  env,
  turnId,
  watchRun = true,
}: Readonly<{
  /** Undefined when the page did not read this run's cards. */
  data: SourcingChatCardsData | undefined;
  /** Undefined where the chat around the cards was not given. */
  env: CandidateCardsEnv | undefined;
  /** The status turn the cards hang on; null when the run has none. */
  turnId: string | null;
  /** Whether the status poller follows this run. It watches one run, the
   * chat's newest search; an import's cards leave it alone, because the poller
   * already follows the import itself. */
  watchRun?: boolean;
}>) {
  if (data === undefined || env === undefined) {
    return <UnavailableCards />;
  }
  if (data.status !== "ready") return <UnavailableCards />;
  return (
    <CardsReady
      data={data}
      env={env}
      key={data.run.id}
      turnId={turnId}
      watchRun={watchRun}
    />
  );
}

type EarlierLoad =
  | Readonly<{ status: "idle" | "loading" | "failed" }>
  | Readonly<{ data: SourcingChatCardsData; status: "loaded" }>;

/** An earlier search's two bands, read through the cards route. */
async function readEarlierRun(
  env: CandidateCardsEnv,
  runId: string,
  signal: AbortSignal,
): Promise<SourcingChatCardsData> {
  const first = await fetchCardsPage(env, runId, "match", 1, signal, true);
  const legacy = first.run.kind === "legacy";
  const second = legacy
    ? await fetchCardsPage(env, runId, "all", 1, signal)
    : await fetchCardsPage(env, runId, "near_miss", 1, signal);
  const matches = legacy ? second : first;
  const group = (page: SourcingCardsPageResponse): SourcingChatCardsGroup => ({
    pagination: page.pagination,
    rows: page.rows,
  });
  // The labels come from the first answer, read from the version the rows
  // were evaluated against; with none the cards are not drawn.
  const labels = first.requirementLabels;
  if (labels === null) return { status: "unavailable" };
  return {
    asOfUtc: env.asOfUtc,
    matches: group(matches),
    nearMisses: legacy
      ? {
          pagination: {
            hasNext: false,
            hasPrevious: false,
            page: 1,
            pageSize: sourcingCardsPageSize,
            rangeEnd: 0,
            rangeStart: 0,
            totalCount: 0,
            totalPages: 0,
          },
          rows: [],
        }
      : group(second),
    requirementLabels: labels,
    review: first.review,
    run: first.run,
    status: "ready",
  };
}

/**
 * PRO-489. An earlier search of the chat that still has candidates to decide, as
 * a group that starts collapsed so a chat of several searches stays short. Its
 * cards are read when the Member first opens it, through the cards route, and
 * are decidable like the newest search's: a refinement copies nothing forward,
 * and a newer search that is running or failed would otherwise leave these
 * people out of reach.
 */
export function EarlierRunCards({
  env,
  label,
  run,
  turnId,
}: Readonly<{
  env: CandidateCardsEnv | undefined;
  /** The words on the group's trigger; an earlier search's by default. An
   * older import names what it imported instead. */
  label?: string;
  run: SourcingEarlierCardsRunView;
  turnId: string | null;
}>) {
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  const [open, setOpen] = useState(false);
  const [load, setLoad] = useState<EarlierLoad>({ status: "idle" });
  const [attempt, setAttempt] = useState(0);
  const chevronClass = open ? "rotate-180" : undefined;

  useEffect(() => {
    if (!open || env === undefined || load.status === "loaded") return;
    const controller = new AbortController();
    void (async () => {
      setLoad({ status: "loading" });
      try {
        const data = await readEarlierRun(env, run.runId, controller.signal);
        if (!controller.signal.aborted) setLoad({ data, status: "loaded" });
      } catch {
        if (!controller.signal.aborted) setLoad({ status: "failed" });
      }
    })();
    return () => controller.abort();
    // The environment is fixed for the chat; a retry is the attempt counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, attempt, run.runId]);

  return (
    <Collapsible
      className="flex flex-col gap-3"
      data-slot="earlier-cards"
      onOpenChange={setOpen}
      open={open}
    >
      <CollapsibleTrigger
        render={
          <Button
            className="min-h-11 w-full justify-between lg:min-h-0"
            type="button"
            variant="outline"
          />
        }
      >
        {label ?? tc("earlier", { count: run.undecidedCount })}
        <ChevronDownIcon aria-hidden="true" className={chevronClass} />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-3">
        {env === undefined ? (
          <UnavailableCards />
        ) : load.status === "loaded" ? (
          load.data.status === "ready" ? (
            <CardsReady
              data={load.data}
              env={env}
              key={run.runId}
              turnId={turnId}
              watchRun={false}
            />
          ) : (
            <UnavailableCards />
          )
        ) : load.status === "failed" ? (
          <div className="flex flex-col items-start gap-2">
            <Alert role="alert" variant="destructive">
              <AlertDescription>{tc("earlierFailed")}</AlertDescription>
            </Alert>
            <Button
              onClick={() => setAttempt((count) => count + 1)}
              size="sm"
              type="button"
              variant="outline"
            >
              {tc("earlierRetry")}
            </Button>
          </div>
        ) : (
          <p className="type-caption text-muted-foreground" role="status">
            {tc("loadingMore")}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
