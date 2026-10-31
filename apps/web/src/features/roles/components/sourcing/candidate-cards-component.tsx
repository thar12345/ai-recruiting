"use client";

import { useEffect, useId, useRef, useState } from "react";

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
} from "@/features/roles/sourcing-cards-contract";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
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

/** What the cards need from the chat around them. */
export type CandidateCardsEnv = Readonly<{
  actor: CandidateDecisionActor;
  /** A chat made with the previous search is locked for messages, so the
   * cards offer no shortcut to the composer. Their decisions stay open. */
  locked: boolean;
  roleId: string;
  threadId: string | null;
}>;

type Group = "match" | "near";

/** Rows read after the first page by Show more, and the page they ended on. */
type Extra = Readonly<{
  pagination: SourcingResultsPaginationView | null;
  rows: readonly SourcingResultsRowView[];
}>;
const noExtra: Extra = Object.freeze({ pagination: null, rows: [] });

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

function CardsBanner({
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

/** Rows of the first page, then the rows Show more added that the first page
 * did not already hold (a refresh can bring a row forward). */
function mergedRows(
  first: readonly SourcingResultsRowView[],
  extra: Extra,
): readonly SourcingResultsRowView[] {
  const seen = new Set(first.map((row) => row.resultId));
  return [...first, ...extra.rows.filter((row) => !seen.has(row.resultId))];
}

function CardsReady({
  data,
  env,
  strategyVersionId,
  turnId,
}: Readonly<{
  data: Extract<SourcingChatCardsData, { status: "ready" }>;
  env: CandidateCardsEnv;
  strategyVersionId: string;
  turnId: string | null;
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
  const [reviewOverride, setReviewOverride] =
    useState<SourcingResultsReviewRunView | null>(null);
  const [nearOpen, setNearOpen] = useState(false);
  const [load, setLoad] = useState<LoadState>(idleLoad);
  const [request, setRequest] = useState<ShowMoreRequest | null>(null);
  const { run } = data;
  const runId = run.id;
  const review = reviewOverride ?? data.review;
  const legacy = run.kind === "legacy";

  useSourcingStatusRun({
    completed: run.completedAt !== null,
    evaluationJobId: run.evaluationJobId,
    pendingJudgementCount: run.pendingJudgementCount,
    runId: run.id,
    status: run.status,
    waitingForRepair: false,
  });
  // A read in flight is not interrupted by the poll's refresh, which would
  // replace the rows it is about to add to.
  useSourcingPollHold(load.loading !== null);

  useEffect(() => {
    const id = focusAfterLoad.current;
    if (id === null) return;
    focusAfterLoad.current = null;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-result-id="${id}"] h3`)
      ?.focus();
  }, [extra]);

  const matchRows = mergedRows(data.matches.rows, extra.match);
  const nearRows = mergedRows(data.nearMisses.rows, extra.near);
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
    indexInGroup: number,
  ): SourcingResultsDecisionPresentation => {
    const ordinal =
      (group === "match" ? 0 : matchRows.length) + indexInGroup + 1;
    if (turnId !== null && !legacy) {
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

  // Show more reads in an effect, so the read is cancelled when the Member
  // asks again, leaves the chat or the cards are replaced.
  const { threadId, roleId } = env;
  useEffect(() => {
    if (request === null || threadId === null) return;
    const controller = new AbortController();
    const read = async () => {
      try {
        const query = new URLSearchParams({
          band: request.band,
          page: String(request.page),
          run: runId,
          thread: threadId,
        });
        const response = await fetch(
          `/api/roles/${roleId}/sourcing/cards?${query.toString()}`,
          {
            cache: "no-store",
            credentials: "same-origin",
            redirect: "manual",
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error("cards_refused");
        const parsed = sourcingCardsPageResponseSchema.safeParse(
          await response.json(),
        );
        if (controller.signal.aborted) return;
        if (!parsed.success || parsed.data.band !== request.band) {
          throw new Error("cards_invalid");
        }
        const { group } = request;
        const added = parsed.data.rows;
        focusAfterLoad.current = added[0]?.resultId ?? null;
        setExtra((previous) => ({
          ...previous,
          [group]: {
            pagination: parsed.data.pagination,
            rows: [...previous[group].rows, ...added],
          },
        }));
        setReviewOverride(parsed.data.review);
        setLoad({ failed: null, loading: null, loadedCount: added.length });
      } catch {
        if (controller.signal.aborted) return;
        setLoad({ failed: request.group, loading: null, loadedCount: 0 });
      }
    };
    void read();
    return () => controller.abort();
  }, [request, roleId, runId, threadId]);

  const showMore = (group: Group) => {
    const current = pagination[group];
    if (load.loading !== null || !current.hasNext || env.threadId === null) {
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
      ? tc("headingImport", { count: matchTotal })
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
              asOfUtc={data.asOfUtc}
              nearMiss={group === "near"}
              presentation={presentationFor(group, index)}
              requirementLabels={data.requirementLabels}
              review={review}
              roleId={env.roleId}
              row={row}
              run={run}
              t={t}
              threadId={env.threadId}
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
          <Button
            aria-busy={load.loading === group}
            className="min-h-11 w-full lg:min-h-0"
            disabled={load.loading !== null}
            onClick={() => showMore(group)}
            type="button"
            variant="outline"
          >
            {load.loading === group ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : null}
            {group === "match"
              ? tc("showMoreMatches")
              : tc("showMoreNearMisses")}
          </Button>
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
        {review === null ? null : (
          <CardsBanner
            review={review}
            roleId={env.roleId}
            threadId={env.threadId}
          />
        )}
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
        {review !== null && review.readyCount > 0 ? (
          <Link
            className={cn(
              buttonVariants({ size: "sm", variant: "outline" }),
              "self-start",
            )}
            href={`/roles/${env.roleId}/outreach` as Route}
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
  strategyVersionId,
  turnId,
}: Readonly<{
  /** Undefined when the page did not read this run's cards. */
  data: SourcingChatCardsData | undefined;
  /** Undefined where the chat around the cards was not given. */
  env: CandidateCardsEnv | undefined;
  strategyVersionId: string;
  /** The status turn the cards hang on; null when the run has none. */
  turnId: string | null;
}>) {
  const tc = useTranslations("Product.Role.sourcing.components.cards");
  if (data === undefined || data.status !== "ready" || env === undefined) {
    return (
      <Alert role="status">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{tc("unavailable")}</AlertDescription>
      </Alert>
    );
  }
  return (
    <CardsReady
      data={data}
      env={env}
      key={data.run.id}
      strategyVersionId={strategyVersionId}
      turnId={turnId}
    />
  );
}
