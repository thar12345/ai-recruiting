"use client";

import { useEffect, useState } from "react";

import type { ChatConversationsResponse } from "@/app/api/chat/conversations/handler";
import type { ChatRecentItem } from "@/features/chat/chat-shell-data";

export type ChatListView = "archived" | "recent";

export type ChatListCursor = NonNullable<
  ChatConversationsResponse["nextCursor"]
>;

type Settled = Readonly<{
  failed: boolean;
  hasMore: boolean;
  items: readonly ChatRecentItem[];
  key: string;
  nextCursor: ChatListCursor | null;
}>;

export const chatSearchDebounceMilliseconds = 250;

function isResponse(value: unknown): value is ChatConversationsResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { status?: unknown }).status === "ok" &&
    Array.isArray((value as { items?: unknown }).items)
  );
}

async function fetchPage(
  fetchImpl: typeof fetch,
  body: Readonly<{
    before: ChatListCursor | null;
    query: string | null;
    view: ChatListView;
  }>,
  signal: AbortSignal,
): Promise<ChatConversationsResponse | null> {
  try {
    const response = await fetchImpl("/api/chat/conversations", {
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      method: "POST",
      signal,
    });
    if (!response.ok) return null;
    const json: unknown = await response.json();
    return isResponse(json) ? json : null;
  } catch {
    return null;
  }
}

/** What changes when the page's own chats do, so a list asked for earlier is asked for again. */
function signatureOf(items: readonly ChatRecentItem[]): string {
  return items
    .map((item) => `${item.id}:${item.title ?? ""}:${String(item.unread)}`)
    .join("|");
}

/**
 * The sidebar's chats. The newest recent ones come from the page and follow it
 * when it refreshes; further pages of them, searches and the archived view ask
 * the list route, which keeps the search text out of the address bar. A list
 * asked for earlier is asked for again when the page's own chats change, so an
 * archive or a restore is not left out of it.
 */
export function useChatList(
  input: Readonly<{
    fetch?: typeof fetch;
    initial: readonly ChatRecentItem[];
    initialCursor: ChatListCursor | null;
    initialHasMore: boolean;
    refreshKey?: string | null;
  }>,
) {
  const fetchImpl = input.fetch ?? ((url, init) => fetch(url, init));
  const [view, setView] = useState<ChatListView>("recent");
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [settled, setSettled] = useState<Settled | null>(null);
  // Further pages of the recent chats, read after the page's own first page.
  const [more, setMore] = useState<
    | (Readonly<{
        hasMore: boolean;
        items: readonly ChatRecentItem[];
        nextCursor: ChatListCursor | null;
      }> &
        Readonly<{ base: string }>)
    | null
  >(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const trimmed = debounced.trim();
  const needsFetch = view === "archived" || trimmed !== "";
  const requestKey = JSON.stringify([view, trimmed]);
  const signature = JSON.stringify([
    signatureOf(input.initial),
    input.refreshKey,
  ]);

  useEffect(() => {
    const timer = setTimeout(
      () => setDebounced(query),
      chatSearchDebounceMilliseconds,
    );
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!needsFetch) return;
    const controller = new AbortController();
    void fetchPage(
      fetchImpl,
      { before: null, query: trimmed === "" ? null : trimmed, view },
      controller.signal,
    ).then((page) => {
      if (controller.signal.aborted) return;
      setSettled(
        page === null
          ? {
              failed: true,
              hasMore: false,
              items: [],
              key: requestKey,
              nextCursor: null,
            }
          : {
              failed: false,
              hasMore: page.hasMore,
              items: page.items,
              key: requestKey,
              nextCursor: page.nextCursor,
            },
      );
    });
    return () => controller.abort();
    // The page's list invalidates this read when its signature changes.
    // Closing a quick edit can also change a chat outside that list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsFetch, requestKey, signature]);

  const current =
    settled !== null && settled.key === requestKey ? settled : null;
  const searching = query.trim() !== "" && query.trim() !== trimmed;
  // Pages read after the page's own are dropped when the page's chats change.
  const recentMore = more !== null && more.base === signature ? more : null;

  async function loadMore(): Promise<void> {
    if (loadingMore) return;
    if (!needsFetch) {
      const cursor = recentMore?.nextCursor ?? input.initialCursor;
      if (cursor === null) return;
      setLoadingMore(true);
      const page = await fetchPage(
        fetchImpl,
        { before: cursor, query: null, view: "recent" },
        new AbortController().signal,
      );
      setLoadingMore(false);
      if (page === null) return;
      setMore({
        base: signature,
        hasMore: page.hasMore,
        items: [...(recentMore?.items ?? []), ...page.items],
        nextCursor: page.nextCursor,
      });
      return;
    }
    if (current === null || current.nextCursor === null) return;
    setLoadingMore(true);
    const page = await fetchPage(
      fetchImpl,
      {
        before: current.nextCursor,
        query: trimmed === "" ? null : trimmed,
        view,
      },
      new AbortController().signal,
    );
    setLoadingMore(false);
    if (page === null) {
      setSettled({ ...current, failed: true });
      return;
    }
    setSettled({
      failed: false,
      hasMore: page.hasMore,
      items: [...current.items, ...page.items],
      key: requestKey,
      nextCursor: page.nextCursor,
    });
  }

  if (!needsFetch) {
    return {
      failed: false,
      hasMore: recentMore === null ? input.initialHasMore : recentMore.hasMore,
      items: [...input.initial, ...(recentMore?.items ?? [])],
      loadMore,
      loading: false,
      loadingMore,
      query,
      searchActive: false,
      searching,
      setQuery,
      setView,
      view,
    } as const;
  }
  return {
    failed: current?.failed ?? false,
    hasMore: current?.hasMore ?? false,
    items: current?.items ?? [],
    loadMore,
    loading: current === null || searching,
    loadingMore,
    query,
    searchActive: trimmed !== "",
    searching,
    setQuery,
    setView,
    view,
  } as const;
}
