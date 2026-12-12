"use client";

import type { Ref } from "react";

import Link from "next/link";
import type { Route } from "next";
import { ArrowLeftIcon, CircleAlertIcon, InboxIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PackCandidateDetail } from "@/features/chat/components/pack-candidate-detail";
import { PackCandidateList } from "@/features/chat/components/pack-candidate-list";
import { PackOutreachSuggestion } from "@/features/chat/components/pack-outreach-suggestion";
import {
  packPanelTabs,
  type PackPanelResponse,
  type PackPanelRow,
  type PackPanelTab,
} from "@/features/chat/pack-panel-contract";
import {
  outreachSuggestion,
  packPanelTabModels,
} from "@/features/chat/pack-panel-view-model";
import { CardsBanner } from "@/features/roles/components/candidate-review/cards-banner";
import type { SourcingResultsDecisionPresentation } from "@/features/roles/sourcing-results-view-model";
import { cn } from "@/lib/utils";

/** The list and the chosen candidate sit side by side in a wide panel and one
 * at a time in a narrow one, by the panel's own width and not the window's. */
const paneBase = "flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto";
const detailBase = "flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto";
const hiddenWhenNarrow = "hidden @min-[560px]:flex";

const tabKey = {
  above_budget: "aboveBudget",
  decided: "decided",
  matches: "matches",
  near_misses: "nearMisses",
  previously_seen: "previouslySeen",
} as const satisfies Record<PackPanelTab, string>;

/** The panel's three states before it has a pack to draw. */
export function PackPanelLoading() {
  const t = useTranslations("Product.Chat.packPanel");
  return (
    <div aria-busy="true" className="flex flex-col gap-3" role="status">
      <span className="sr-only">{t("loading")}</span>
      <Skeleton className="h-8 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

export function PackPanelRefusal({
  kind,
  onRetry,
}: Readonly<{
  kind: "error" | "not_found" | "not_ready";
  onRetry: (() => void) | null;
}>) {
  const t = useTranslations("Product.Chat.packPanel");
  const key =
    kind === "not_ready"
      ? "notReady"
      : kind === "not_found"
        ? "notFound"
        : "error";
  return (
    <Alert
      role={kind === "error" ? "alert" : "status"}
      variant={kind === "error" ? "destructive" : "info"}
    >
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t(`${key}.title`)}</AlertTitle>
      <AlertDescription>
        {t(`${key}.description`)}
        {kind === "error" && onRetry !== null ? (
          <span className="mt-2 block">
            <Button onClick={onRetry} size="sm" type="button" variant="outline">
              {t("error.retry")}
            </Button>
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function ShortcutHints({ docked }: Readonly<{ docked: boolean }>) {
  const t = useTranslations("Product.Chat.packPanel.shortcuts");
  const hints = [
    ["J", t("next")],
    ["K", t("previous")],
    ["A", t("approve")],
    ["R", t("reject")],
    ...(docked ? [["Esc", t("close")]] : []),
  ] as const;
  return (
    <p className="hidden flex-wrap items-center gap-x-3 gap-y-1 type-body text-muted-foreground @min-[560px]:flex">
      <span className="sr-only">{t("label")}</span>
      {hints.map(([key, word]) => (
        <span className="flex items-center gap-1" key={key}>
          <Kbd>{key}</Kbd>
          {word}
        </span>
      ))}
    </p>
  );
}

/**
 * The pack panel's body: the tabs with their counts, the candidate list and the
 * chosen candidate side by side where the panel is wide and one at a time where
 * it is narrow (a phone, a sheet), and the outreach suggestion. It draws what
 * it is given and reads nothing, so the development specimens draw every state
 * from it. A banner says why a pack cannot be decided, and its controls are
 * simply not drawn.
 */
export function PackPanelView({
  approveTriggerRef,
  canDecide,
  counts,
  data,
  detailOpen,
  docked,
  loadMore,
  onBack,
  onConfirm,
  onSelect,
  onSkip,
  onTabChange,
  outreachApprovedHere,
  presentationFor,
  rejectTriggerRef,
  rows,
  selectedId,
  candidatesHref,
  suppressedResultIds,
  noTurn,
}: Readonly<{
  approveTriggerRef: Ref<HTMLButtonElement>;
  canDecide: boolean;
  /** The tab counts with decisions made here already applied. */
  counts: PackPanelResponse["counts"];
  data: PackPanelResponse;
  /** Narrow panels show the chosen candidate instead of the list. */
  detailOpen: boolean;
  docked: boolean;
  loadMore: Readonly<{
    failed: boolean;
    loading: boolean;
    onLoadMore: (() => void) | null;
  }>;
  noTurn: boolean;
  onBack: () => void;
  onConfirm: (resultId: string) => void;
  onSelect: (resultId: string) => void;
  onSkip: () => void;
  onTabChange: (tab: PackPanelTab) => void;
  /** Candidates approved in this panel that the server's count has not met yet. */
  outreachApprovedHere: number;
  presentationFor: (
    row: PackPanelRow,
  ) => SourcingResultsDecisionPresentation | null;
  rejectTriggerRef: Ref<HTMLButtonElement>;
  /** The tab's rows without the ones decided here. */
  rows: readonly PackPanelRow[];
  selectedId: string | null;
  candidatesHref: Route;
  suppressedResultIds: ReadonlySet<string>;
}>) {
  const t = useTranslations("Product.Chat.packPanel");
  const selected = rows.find((row) => row.resultId === selectedId) ?? null;
  const suggestion = outreachSuggestion(data.outreach, outreachApprovedHere);
  const emptyKey = tabKey[data.tab];
  const listClass = cn(paneBase, detailOpen && hiddenWhenNarrow);
  const detailClass = cn(detailBase, !detailOpen && hiddenWhenNarrow);

  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      <Tabs
        onValueChange={(value) => {
          const tab = packPanelTabs.find((known) => known === value);
          if (tab !== undefined) onTabChange(tab);
        }}
        value={data.tab}
      >
        <TabsList
          aria-label={t("tabsLabel")}
          className="w-full flex-wrap justify-start gap-y-2 group-data-horizontal/tabs:h-auto"
          variant="line"
        >
          {packPanelTabModels(counts).map((model) => (
            <TabsTrigger className="h-auto" key={model.tab} value={model.tab}>
              {t(`tabs.${tabKey[model.tab]}`, { count: model.count })}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      {data.readOnly ? (
        <Alert role="status" variant="info">
          <AlertDescription>{t("banner.readOnly")}</AlertDescription>
        </Alert>
      ) : noTurn ? (
        <Alert role="status" variant="info">
          <AlertDescription>
            {t("banner.noTurn")}
            <span className="block">
              <Link
                className="underline underline-offset-2"
                href={candidatesHref}
              >
                {t("banner.candidatesLink")}
              </Link>
            </span>
          </AlertDescription>
        </Alert>
      ) : (
        <CardsBanner review={data.review} roleId={data.roleId} />
      )}

      {canDecide ? <ShortcutHints docked={docked} /> : null}

      {rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle>{t(`empty.${emptyKey}`)}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 @min-[560px]:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
          <div className={listClass}>
            <PackCandidateList
              onSelect={onSelect}
              requirements={data.requirements}
              rows={rows}
              selectedId={selected?.resultId ?? null}
              suppressedResultIds={suppressedResultIds}
            />
            {loadMore.onLoadMore === null ? null : (
              <div className="flex flex-col gap-2">
                {loadMore.failed ? (
                  <Alert role="alert" variant="destructive">
                    <AlertDescription>{t("showMoreFailed")}</AlertDescription>
                  </Alert>
                ) : null}
                <Button
                  aria-busy={loadMore.loading}
                  disabled={loadMore.loading}
                  onClick={loadMore.onLoadMore}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t("showMore")}
                </Button>
              </div>
            )}
          </div>
          <div className={detailClass}>
            <Button
              className="w-fit @min-[560px]:hidden"
              onClick={onBack}
              size="sm"
              type="button"
              variant="ghost"
            >
              <ArrowLeftIcon aria-hidden="true" data-icon="inline-start" />
              {t("backToList")}
            </Button>
            {selected === null ? (
              <p className="type-reading text-muted-foreground">
                {t("noSelection")}
              </p>
            ) : (
              <PackCandidateDetail
                compensationPolicy={data.compensationPolicy ?? null}
                approveTriggerRef={approveTriggerRef}
                asOfUtc={data.asOfUtc}
                canDecide={canDecide}
                key={selected.resultId}
                onConfirm={onConfirm}
                onSkip={onSkip}
                presentation={presentationFor(selected)}
                rejectTriggerRef={rejectTriggerRef}
                requirements={data.requirements}
                review={data.review}
                roleId={data.roleId}
                row={selected}
                run={data.run}
                runId={data.packId}
                suppressed={suppressedResultIds.has(selected.resultId)}
                threadId={data.threadId}
              />
            )}
          </div>
        </div>
      )}

      <PackOutreachSuggestion roleId={data.roleId} suggestion={suggestion} />
    </div>
  );
}
