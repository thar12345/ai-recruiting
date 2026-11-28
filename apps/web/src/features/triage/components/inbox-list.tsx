"use client";

import type { TriageInboxCursor, TriageInboxRow } from "@provena/application";
import type { TriageInboxTab } from "@provena/domain";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  startTransition,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { loadMoreTriageInboxAction } from "../triage-actions";
import { triageHref, type TriageSearchQuery } from "../triage-search-params";
import {
  groupTriageInboxRows,
  isTriageInboxEmpty,
  type TriageCountsView,
  type TriageInboxView,
  type TriageRegionData,
} from "../view-model";
import { InboxRow } from "./inbox-row";
import {
  InboxEmpty,
  InboxListLoading,
  InboxListUnavailable,
  InboxNoResults,
  InboxTabEmpty,
} from "./inbox-states";
import { useTriageRefresher } from "./triage-refresher";

/** The width at which the list and thread sit side by side (above 768px). */
export const triageSideBySideQuery = "(min-width: 48.0625rem)";

export type InboxListProps = Readonly<{
  counts: TriageRegionData<TriageCountsView>;
  inbox: TriageRegionData<TriageInboxView>;
  query: TriageSearchQuery;
  /** The tab drawn, for a refused read's empty state. */
  tab: TriageInboxTab;
  /** Rows drawn above this list, such as LinkedIn reviews, make it non-empty. */
  hideEmptyState?: boolean;
}>;

type LaterPages = Readonly<{
  cursor: TriageInboxCursor | null;
  failed: boolean;
  rows: readonly TriageInboxRow[];
}>;

/**
 * Page one comes from the route and is redrawn by every refresh; Show more
 * pages are kept here and joined beneath it. A row page one also carries is
 * drawn where page one puts it. The page keys this component by the query, so
 * a tab, scope, filter or search change starts again from page one.
 */
function useJoinedRows(query: TriageSearchQuery, view: TriageInboxView) {
  const t = useTranslations("Product.Triage.list");
  const [later, setLater] = useState<LaterPages>({
    cursor: null,
    failed: false,
    rows: [],
  });
  const [loading, setLoading] = useState(false);
  const joined = useMemo(() => {
    const onPageOne = new Set(view.rows.map((row) => row.conversationId));
    return [
      ...view.rows,
      ...later.rows.filter((row) => !onPageOne.has(row.conversationId)),
    ];
  }, [later.rows, view.rows]);
  const groups = useMemo(
    () => groupTriageInboxRows(joined, { showClosed: view.includeClosed }),
    [joined, view.includeClosed],
  );
  const nextCursor =
    later.rows.length === 0 && !later.failed ? view.nextCursor : later.cursor;

  const showMore = async () => {
    if (nextCursor === null || loading) return;
    setLoading(true);
    try {
      const result = await loadMoreTriageInboxAction({
        companyId: query.companyId,
        cursor: nextCursor,
        includeClosed: view.includeClosed,
        roleId: query.roleId,
        scope: view.scope,
        search: view.search,
        tab: view.tab,
      });
      setLater((current) =>
        result.status === "ready"
          ? {
              cursor: result.view.nextCursor,
              failed: false,
              rows: [...current.rows, ...result.view.rows],
            }
          : { ...current, cursor: nextCursor, failed: true },
      );
    } catch {
      setLater((current) => ({ ...current, cursor: nextCursor, failed: true }));
    } finally {
      setLoading(false);
    }
  };

  const status = loading
    ? t("loadingMore")
    : later.failed
      ? t("moreUnavailable")
      : null;
  return { groups, loading, nextCursor, showMore, status };
}

function InboxRows({
  query,
  view,
}: Readonly<{ query: TriageSearchQuery; view: TriageInboxView }>) {
  const t = useTranslations("Product.Triage.list");
  const { groups, loading, nextCursor, showMore, status } = useJoinedRows(
    query,
    view,
  );
  const { openExplicitly } = useTriageRefresher();
  useSelectFirstUnread(query, view.tab, groups);
  return (
    <div className="min-w-0">
      {groups.map((group) => (
        <div key={group.key} className="min-w-0">
          <h2 className="sticky top-0 z-10 truncate border-b bg-card px-3 py-1.5 type-table-heading text-muted-foreground uppercase">
            {group.companyName === null || group.roleTitle === null
              ? t("groupUnresolved")
              : t("group", {
                  company: group.companyName,
                  role: group.roleTitle,
                })}
          </h2>
          <ul className="min-w-0">
            {group.rows.map((row) => (
              <li key={row.conversationId} className="min-w-0">
                <InboxRow
                  generatedAt={view.generatedAt}
                  href={triageHref({
                    ...query,
                    tab: view.tab,
                    threadId: row.conversationId,
                  })}
                  onOpen={() => openExplicitly(row.conversationId)}
                  row={row}
                  selected={row.conversationId === query.threadId}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {nextCursor === null && status === null ? null : (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
          {nextCursor === null ? null : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-busy={loading}
              aria-disabled={loading}
              onClick={() => void showMore()}
            >
              {t("showMore")}
            </Button>
          )}
          <span
            aria-live="polite"
            aria-atomic="true"
            className="type-caption text-muted-foreground"
          >
            {status}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * TS1: with no thread in the address, the first group's first unread thread is
 * selected, where the thread pane is beside the list. Selecting is not
 * opening: the thread stays unread and focus stays put until the Member
 * presses its row (screens §Sample data "Unread, the default open thread", and
 * §N counts that thread in the badge). On a narrow screen the list is the
 * whole view, so nothing is selected by itself there.
 */
function useSelectFirstUnread(
  query: TriageSearchQuery,
  tab: TriageInboxTab,
  groups: ReturnType<typeof groupTriageInboxRows>,
) {
  const router = useRouter();
  const { selectAutomatically } = useTriageRefresher();
  const first = groups[0]?.rows.find((row) => row.unread)?.conversationId;
  useEffect(() => {
    if (query.threadId !== null || query.reviewId !== null) return;
    if (first === undefined) return;
    if (!window.matchMedia?.(triageSideBySideQuery).matches) return;
    // One transition, so the thread is never drawn before it is known to be
    // automatic. Apart, the mark can land after the navigation: this effect
    // runs as the streamed page hydrates, at idle priority, and React holds
    // idle work until the pending navigation has committed.
    startTransition(() => {
      selectAutomatically(first);
      router.replace(triageHref({ ...query, tab, threadId: first }), {
        scroll: false,
      });
    });
  }, [first, query, router, selectAutomatically, tab]);
}

/**
 * The Reply list region's content: TS52 when the read failed, TS50, TS3 or
 * TS49 when there is nothing to draw, and otherwise the grouped rows.
 */
export function InboxList({
  counts,
  inbox,
  query,
  tab,
  hideEmptyState = false,
}: InboxListProps) {
  const { refreshNow } = useTriageRefresher();
  if (inbox.status === "unavailable") {
    return <InboxListUnavailable onTryAgain={refreshNow} />;
  }
  if (inbox.status === "not_found") {
    return <InboxTabEmpty tab={tab} />;
  }
  const { view } = inbox;
  switch (view.emptyState.kind) {
    case "no_search_results":
      return (
        <InboxNoResults
          clearHref={triageHref({ ...query, search: null })}
          search={view.emptyState.search}
          tab={view.emptyState.tab}
        />
      );
    case "tab_empty":
      // LinkedIn messages to review are listed above; "nothing to match"
      // beneath them would contradict the list.
      if (hideEmptyState) return null;
      return isTriageInboxEmpty(counts, {
        companyId: query.companyId,
        includeClosed: query.showClosed,
        roleId: query.roleId,
        search: query.search,
      }) ? (
        <InboxEmpty />
      ) : (
        <InboxTabEmpty tab={view.emptyState.tab} />
      );
    case "none":
      return <InboxRows query={query} view={view} />;
  }
}

/**
 * The Reply list region. While a tab, scope, filter, search or Show closed
 * change is on its way it is busy and draws six skeleton rows (TS51); the list
 * it replaces stays mounted but hidden, so nothing it holds is lost if the
 * change is abandoned.
 */
export function InboxListSection({
  children,
  className,
}: Readonly<{ children: ReactNode; className?: string }>) {
  const t = useTranslations("Product.Triage.list");
  const { listPending } = useTriageRefresher();
  return (
    <section
      aria-busy={listPending}
      aria-label={t("region")}
      data-slot="triage-list"
      className={cn("min-h-0 min-w-0 overflow-y-auto bg-card", className)}
    >
      {listPending ? <InboxListLoading /> : null}
      <div hidden={listPending}>{children}</div>
    </section>
  );
}
