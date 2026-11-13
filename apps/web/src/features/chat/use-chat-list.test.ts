import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatRecentItem } from "./chat-shell-data";
import { chatSearchDebounceMilliseconds, useChatList } from "./use-chat-list";

const item = (
  n: number,
  title: string | null = `Chat ${n}`,
): ChatRecentItem => ({
  hasRunningTurn: false,
  id: `00000000-0000-4000-8000-00000000020${n}`,
  title,
  unread: false,
});

const page = (
  items: readonly ChatRecentItem[],
  nextCursor: { id: string; lastActivityAt: string } | null = null,
) => ({ hasMore: nextCursor !== null, items, nextCursor, status: "ok" });

function reply(body: unknown, ok = true): Response {
  return new Response(JSON.stringify(body), { status: ok ? 200 : 503 });
}

function setup(initial: readonly ChatRecentItem[] = [item(1), item(2)]) {
  const fetchMock = vi.fn<typeof fetch>();
  const view = renderHook(() =>
    useChatList({
      fetch: fetchMock,
      initial,
      initialCursor: null,
      initialHasMore: false,
    }),
  );
  return { fetchMock, view };
}

function bodyOf(fetchMock: ReturnType<typeof vi.fn>, call: number) {
  return JSON.parse(fetchMock.mock.calls[call]![1].body as string) as unknown;
}

describe("useChatList", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the recent chats from the page and asks nothing", () => {
    const { fetchMock, view } = setup();
    expect(view.result.current.items.map((chat) => chat.title)).toEqual([
      "Chat 1",
      "Chat 2",
    ]);
    expect(view.result.current.loading).toBe(false);
    vi.advanceTimersByTime(chatSearchDebounceMilliseconds * 4);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("follows the page when it refreshes", () => {
    const fetchMock = vi.fn<typeof fetch>();
    const view = renderHook(
      ({ initial }: { initial: readonly ChatRecentItem[] }) =>
        useChatList({
          fetch: fetchMock,
          initial,
          initialCursor: null,
          initialHasMore: false,
        }),
      { initialProps: { initial: [item(1)] } },
    );
    view.rerender({ initial: [item(3), item(1)] });
    expect(view.result.current.items.map((chat) => chat.title)).toEqual([
      "Chat 3",
      "Chat 1",
    ]);
  });

  it("posts the search text once typing pauses, never in the address", async () => {
    const { fetchMock, view } = setup();
    fetchMock.mockResolvedValue(reply(page([item(2, "Acme search")])));

    act(() => view.result.current.setQuery("ac"));
    act(() => view.result.current.setQuery("acme"));
    expect(view.result.current.searching).toBe(true);
    await act(async () => {
      vi.advanceTimersByTime(chatSearchDebounceMilliseconds);
    });

    await waitFor(() =>
      expect(view.result.current.items.map((chat) => chat.title)).toEqual([
        "Acme search",
      ]),
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]![0]).toBe("/api/chat/conversations");
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: "POST" });
    expect(bodyOf(fetchMock, 0)).toEqual({
      before: null,
      query: "acme",
      view: "recent",
    });
    expect(view.result.current.searchActive).toBe(true);
    expect(view.result.current.loading).toBe(false);
  });

  it("goes back to the page's chats when the search is cleared", async () => {
    const { fetchMock, view } = setup();
    fetchMock.mockResolvedValue(reply(page([])));
    act(() => view.result.current.setQuery("zebra"));
    await act(async () => {
      vi.advanceTimersByTime(chatSearchDebounceMilliseconds);
    });
    await waitFor(() => expect(view.result.current.items).toEqual([]));
    act(() => view.result.current.setQuery(""));
    await act(async () => {
      vi.advanceTimersByTime(chatSearchDebounceMilliseconds);
    });
    await waitFor(() => expect(view.result.current.items).toHaveLength(2));
    expect(view.result.current.searchActive).toBe(false);
  });

  it("asks for the archived chats when that view is picked", async () => {
    const { fetchMock, view } = setup();
    fetchMock.mockResolvedValue(reply(page([item(5, "Old chat")])));
    act(() => view.result.current.setView("archived"));
    await waitFor(() =>
      expect(view.result.current.items.map((chat) => chat.title)).toEqual([
        "Old chat",
      ]),
    );
    expect(bodyOf(fetchMock, 0)).toEqual({
      before: null,
      query: null,
      view: "archived",
    });
    expect(view.result.current.view).toBe("archived");
  });

  it("loads the next page with the cursor and appends it", async () => {
    const { fetchMock, view } = setup();
    const cursor = {
      id: item(5).id,
      lastActivityAt: "2026-11-13T10:00:00.123456+00:00",
    };
    fetchMock
      .mockResolvedValueOnce(reply(page([item(5)], cursor)))
      .mockResolvedValueOnce(reply(page([item(6)])));
    act(() => view.result.current.setView("archived"));
    await waitFor(() => expect(view.result.current.hasMore).toBe(true));

    await act(async () => view.result.current.loadMore());

    expect(bodyOf(fetchMock, 1)).toEqual({
      before: cursor,
      query: null,
      view: "archived",
    });
    expect(view.result.current.items.map((chat) => chat.title)).toEqual([
      "Chat 5",
      "Chat 6",
    ]);
    expect(view.result.current.hasMore).toBe(false);
  });

  it.each([
    [
      "a refused answer",
      () => reply({ code: "unavailable", status: "refused" }, false),
    ],
    ["an unreadable answer", () => reply({ nope: true })],
  ])("reports a failed list for %s", async (_name, answer) => {
    const { fetchMock, view } = setup();
    fetchMock.mockResolvedValue(answer());
    act(() => view.result.current.setView("archived"));
    await waitFor(() => expect(view.result.current.failed).toBe(true));
    expect(view.result.current.items).toEqual([]);
  });

  it("reports a failed list when the request throws", async () => {
    const { fetchMock, view } = setup();
    fetchMock.mockRejectedValue(new TypeError("network"));
    act(() => view.result.current.setView("archived"));
    await waitFor(() => expect(view.result.current.failed).toBe(true));
  });

  describe("paging the recent chats", () => {
    const cursor = (n: number) => ({
      id: item(n).id,
      lastActivityAt: `2026-11-13T10:00:0${n}.123456+00:00`,
    });

    function recent(initial: readonly ChatRecentItem[]) {
      const fetchMock = vi.fn<typeof fetch>();
      const view = renderHook(
        ({ items }: { items: readonly ChatRecentItem[] }) =>
          useChatList({
            fetch: fetchMock,
            initial: items,
            initialCursor: cursor(2),
            initialHasMore: true,
          }),
        { initialProps: { items: initial } },
      );
      return { fetchMock, view };
    }

    it("offers more when the page says there is more, and reads it with the page's cursor", async () => {
      const { fetchMock, view } = recent([item(1), item(2)]);
      expect(view.result.current.hasMore).toBe(true);
      fetchMock.mockResolvedValueOnce(
        reply(page([item(3), item(4)], cursor(4))),
      );

      await act(async () => view.result.current.loadMore());

      expect(bodyOf(fetchMock, 0)).toEqual({
        before: cursor(2),
        query: null,
        view: "recent",
      });
      expect(view.result.current.items.map((chat) => chat.title)).toEqual([
        "Chat 1",
        "Chat 2",
        "Chat 3",
        "Chat 4",
      ]);
      expect(view.result.current.hasMore).toBe(true);
    });

    it("keeps paging with each next cursor and stops at the last page", async () => {
      const { fetchMock, view } = recent([item(1), item(2)]);
      fetchMock
        .mockResolvedValueOnce(reply(page([item(3)], cursor(3))))
        .mockResolvedValueOnce(reply(page([item(4)])));

      await act(async () => view.result.current.loadMore());
      await act(async () => view.result.current.loadMore());

      expect(bodyOf(fetchMock, 1)).toEqual({
        before: cursor(3),
        query: null,
        view: "recent",
      });
      expect(view.result.current.items).toHaveLength(4);
      expect(view.result.current.hasMore).toBe(false);
    });

    it("keeps what it has and offers the same page again when a read fails", async () => {
      const { fetchMock, view } = recent([item(1), item(2)]);
      fetchMock.mockRejectedValueOnce(new TypeError("network"));
      await act(async () => view.result.current.loadMore());
      expect(view.result.current.items).toHaveLength(2);
      expect(view.result.current.hasMore).toBe(true);
    });

    it("starts again from the page when the page's own chats change", async () => {
      const { fetchMock, view } = recent([item(1), item(2)]);
      fetchMock.mockResolvedValueOnce(reply(page([item(3)])));
      await act(async () => view.result.current.loadMore());
      expect(view.result.current.items).toHaveLength(3);

      view.rerender({ items: [item(5), item(1), item(2)] });

      expect(view.result.current.items.map((chat) => chat.title)).toEqual([
        "Chat 5",
        "Chat 1",
        "Chat 2",
      ]);
      expect(view.result.current.hasMore).toBe(true);
    });
  });

  it("asks for the archived list again when the page's own chats change", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const view = renderHook(
      ({ items }: { items: readonly ChatRecentItem[] }) =>
        useChatList({
          fetch: fetchMock,
          initial: items,
          initialCursor: null,
          initialHasMore: false,
        }),
      { initialProps: { items: [item(1), item(2)] } },
    );
    fetchMock
      .mockResolvedValueOnce(reply(page([item(5, "Old chat")])))
      .mockResolvedValueOnce(
        reply(page([item(5, "Old chat"), item(1, "Just archived")])),
      );
    act(() => view.result.current.setView("archived"));
    await waitFor(() => expect(view.result.current.items).toHaveLength(1));

    // The same chats again is not a change.
    view.rerender({ items: [item(1), item(2)] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // An archive takes a chat out of Recent, which the page then says.
    view.rerender({ items: [item(2)] });
    await waitFor(() => expect(view.result.current.items).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(view.result.current.items.map((chat) => chat.title)).toEqual([
      "Old chat",
      "Just archived",
    ]);
  });
});
