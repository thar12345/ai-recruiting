import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  markViewed: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/features/chat/conversation-actions", () => ({
  markConversationViewedAction: mocks.markViewed,
}));

import type { ChatJobWatch } from "@/features/chat/job-watch-contract";

import { JobWatchPoller, useJobWatch } from "./job-watch-poller";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const conversationId = id(3);
const runA = id(10);
const runB = id(20);

function watch(runId: string, overrides: Partial<ChatJobWatch> = {}) {
  const base: ChatJobWatch = {
    costCapMicroUsd: null,
    costMicroUsd: 0,
    failureCode: null,
    matchCount: null,
    nearMissCount: null,
    roleId: id(8),
    runId,
    runNumber: 1,
    scannedCount: null,
    settledAt: null,
    state: "searching",
    toolCallId: id(5),
    watchId: id(Number(runId.slice(-2)) + 100),
  };
  return { ...base, ...overrides };
}
const settled = (runId: string, state: ChatJobWatch["state"] = "done") =>
  watch(runId, {
    settledAt: "2026-11-13T10:05:00.000Z",
    state,
  });

const fetchMock = vi.fn<typeof fetch>();
function answer(body: unknown, status = 200) {
  return {
    json: async () => body,
    ok: status >= 200 && status < 300,
    status,
  } as Response;
}
const ok = (...watches: ChatJobWatch[]) => answer({ status: "ok", watches });

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

function Reader({ runId }: Readonly<{ runId: string }>) {
  const read = useJobWatch(runId);
  return (
    <p data-testid={`read-${runId.slice(-2)}`}>
      {read.watch === null ? "none" : read.watch.state}
      {read.pending ? "|pending" : ""}
      {read.halted ? "|halted" : ""}
    </p>
  );
}

function Poller({
  canMarkViewed = true,
  initial,
  runIds = [runA],
}: Readonly<{
  canMarkViewed?: boolean;
  initial: readonly ChatJobWatch[];
  runIds?: readonly string[];
}>) {
  return (
    <JobWatchPoller
      canMarkViewed={canMarkViewed}
      conversationId={conversationId}
      initial={initial}
    >
      {runIds.map((runId) => (
        <Reader key={runId} runId={runId} />
      ))}
    </JobWatchPoller>
  );
}

const url = `/api/chat/conversations/${conversationId}/jobs`;

describe("JobWatchPoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    mocks.refresh.mockReset();
    mocks.markViewed.mockReset().mockResolvedValue({ status: "success" });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("with every job settled", () => {
    it("shows the watches it was given and holds no timer, listener or request", async () => {
      const addListener = vi.spyOn(document, "addEventListener");
      render(<Poller initial={[settled(runA)]} />);
      expect(screen.getByTestId("read-10")).toHaveTextContent("done");
      await advance(60_000);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(addListener).not.toHaveBeenCalledWith(
        "visibilitychange",
        expect.anything(),
      );
    });

    it("reads a job it has no watch for once, then says there is none", async () => {
      fetchMock.mockResolvedValue(ok(settled(runB)));
      render(<Poller initial={[]} runIds={[runA]} />);
      // The card that asked is told at once that its answer is on the way.
      expect(screen.getByTestId("read-10")).toHaveTextContent("none|pending");
      await advance(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^none$/u);
      await advance(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("while a job is in flight", () => {
    it("asks the jobs route every two seconds, uncached and not following redirects", async () => {
      fetchMock.mockResolvedValue(ok(watch(runA)));
      render(<Poller initial={[watch(runA, { state: "queued" })]} />);
      expect(fetchMock).not.toHaveBeenCalled();
      await advance(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenLastCalledWith(url, {
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
        signal: expect.any(AbortSignal),
      });
      await advance(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("moves a card on without a reload and without refreshing the page", async () => {
      fetchMock.mockResolvedValueOnce(
        ok(watch(runA, { scannedCount: 40, state: "judging" })),
      );
      render(<Poller initial={[watch(runA, { state: "queued" })]} />);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^queued$/u);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^judging$/u);
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(mocks.markViewed).not.toHaveBeenCalled();
    });

    it("backs off to five seconds after eight minutes and ten after twenty", async () => {
      fetchMock.mockResolvedValue(ok(watch(runA)));
      render(<Poller initial={[watch(runA)]} />);
      await advance(8 * 60_000);
      const atEight = fetchMock.mock.calls.length;
      expect(atEight).toBe(240);
      await advance(5_000);
      expect(fetchMock).toHaveBeenCalledTimes(atEight + 1);
      await advance(4_999);
      expect(fetchMock).toHaveBeenCalledTimes(atEight + 1);
      await advance(12 * 60_000 - 5_000 - 4_999);
      const atTwenty = fetchMock.mock.calls.length;
      await advance(9_999);
      expect(fetchMock).toHaveBeenCalledTimes(atTwenty);
      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(atTwenty + 1);
    });

    it("waits while the tab is hidden and asks again when it comes back", async () => {
      fetchMock.mockResolvedValue(ok(watch(runA)));
      let state: DocumentVisibilityState = "hidden";
      vi.spyOn(document, "visibilityState", "get").mockImplementation(
        () => state,
      );
      render(<Poller initial={[watch(runA)]} />);
      await advance(30_000);
      expect(fetchMock).not.toHaveBeenCalled();
      state = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("drops a request still out when it unmounts, and leaves nothing behind", async () => {
      let abort: AbortSignal | undefined;
      fetchMock.mockImplementation(async (_input, init) => {
        abort = init?.signal ?? undefined;
        return new Promise<Response>(() => undefined);
      });
      const { unmount } = render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(abort?.aborted).toBe(false);
      unmount();
      expect(abort?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("tries again after a server error or a network failure", async () => {
      fetchMock
        .mockResolvedValueOnce(answer({}, 503))
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValue(ok(watch(runA, { state: "judging" })));
      render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^searching$/u);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^judging$/u);
    });

    it("keeps polling for a long run until the ceiling, then stops and says so", async () => {
      fetchMock.mockResolvedValue(ok(watch(runA)));
      render(<Poller initial={[watch(runA)]} />);
      await advance(2 * 60 * 60_000 + 60_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(
        "searching|halted",
      );
      const calls = fetchMock.mock.calls.length;
      expect(calls).toBeGreaterThan(300);
      await advance(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(calls);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe("when the route refuses or answers something else", () => {
    it.each([401, 403, 404, 400])(
      "stops on a %s and says the job cannot be followed",
      async (status) => {
        fetchMock.mockResolvedValue(answer({ status: "refused" }, status));
        render(<Poller initial={[watch(runA)]} />);
        await advance(2_000);
        expect(screen.getByTestId("read-10")).toHaveTextContent(
          "searching|halted",
        );
        await advance(60_000);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it("stops on an opaque redirect, as when the session ended", async () => {
      fetchMock.mockResolvedValue({
        ok: false,
        status: 0,
        type: "opaqueredirect",
      } as Response);
      render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent("halted");
    });

    it("stops on a body that is not the contract, as when a deploy lands between", async () => {
      fetchMock.mockResolvedValue(
        answer({ status: "ok", watches: [{ runId: runA }] }),
      );
      render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent("halted");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("takes the page's fresh watches once it reads again, and polls on", async () => {
      fetchMock.mockResolvedValue(answer({}, 404));
      const { rerender } = render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent("halted");
      fetchMock.mockReset().mockResolvedValue(ok(watch(runA)));
      rerender(
        <Poller
          initial={[watch(runA, { scannedCount: 10, state: "judging" })]}
        />,
      );
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^judging$/u);
      await advance(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("when a job settles while the chat is open", () => {
    it("marks the owner's chat viewed and then reads the page again, once", async () => {
      fetchMock.mockResolvedValue(ok(settled(runA)));
      const order: string[] = [];
      mocks.markViewed.mockImplementation(async () => {
        order.push("viewed");
        return { status: "success" };
      });
      mocks.refresh.mockImplementation(() => order.push("refresh"));
      render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^done$/u);
      expect(order).toEqual(["viewed", "refresh"]);
      const form = mocks.markViewed.mock.calls[0]?.[0] as FormData;
      expect(Array.from(form.entries())).toEqual([
        ["conversationId", conversationId],
      ]);
      await advance(60_000);
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it("does not mark a teammate's read of a shared chat, but still reads the page again", async () => {
      fetchMock.mockResolvedValue(ok(settled(runA, "failed")));
      render(<Poller canMarkViewed={false} initial={[watch(runA)]} />);
      await advance(2_000);
      expect(mocks.markViewed).not.toHaveBeenCalled();
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });

    it("reads the page again even when marking it viewed fails", async () => {
      fetchMock.mockResolvedValue(ok(settled(runA, "stopped")));
      mocks.markViewed.mockRejectedValue(new Error("down"));
      render(<Poller initial={[watch(runA)]} />);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });

    it("does nothing for a job that was already settled when the page loaded", async () => {
      fetchMock.mockResolvedValue(ok(settled(runA), watch(runB)));
      render(
        <Poller initial={[settled(runA), watch(runB)]} runIds={[runA, runB]} />,
      );
      await advance(2_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(mocks.markViewed).not.toHaveBeenCalled();
    });

    it("follows two jobs with one request and keeps polling for the one still running", async () => {
      fetchMock
        .mockResolvedValueOnce(ok(settled(runA), watch(runB)))
        .mockResolvedValue(ok(settled(runA), settled(runB)));
      render(
        <Poller initial={[watch(runA), watch(runB)]} runIds={[runA, runB]} />,
      );
      await advance(2_000);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^done$/u);
      expect(screen.getByTestId("read-20")).toHaveTextContent(/^searching$/u);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      // The page was read again, which hands over what the database now says.
      await advance(2_000);
      expect(screen.getByTestId("read-20")).toHaveTextContent(/^done$/u);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("treats a job it did not know and that has already settled as new", async () => {
      fetchMock.mockResolvedValue(ok(settled(runA)));
      render(<Poller initial={[]} />);
      await advance(0);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^done$/u);
      expect(mocks.refresh).toHaveBeenCalledOnce();
    });
  });

  describe("a job just confirmed", () => {
    it("is read at once and shows as pending until the answer lands", async () => {
      let resolve: (response: Response) => void = () => undefined;
      fetchMock.mockImplementation(
        () => new Promise<Response>((done) => (resolve = done)),
      );
      render(<Poller initial={[]} />);
      await advance(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("read-10")).toHaveTextContent("none|pending");
      await act(async () => {
        resolve(ok(watch(runA, { state: "queued" })));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^queued$/u);
    });

    it("asks again at once when another card asks while a request is out, and ignores the answer it dropped", async () => {
      const signals: AbortSignal[] = [];
      let resolveFirst: (response: Response) => void = () => undefined;
      fetchMock
        .mockImplementationOnce((_input, init) => {
          signals.push(init?.signal as AbortSignal);
          return new Promise<Response>((done) => (resolveFirst = done));
        })
        .mockImplementationOnce(async (_input, init) => {
          signals.push(init?.signal as AbortSignal);
          return ok(watch(runA), watch(runB));
        });
      const { rerender } = render(<Poller initial={[]} runIds={[runA]} />);
      await advance(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      rerender(<Poller initial={[]} runIds={[runA, runB]} />);
      await advance(0);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(signals[0]?.aborted).toBe(true);
      expect(screen.getByTestId("read-20")).toHaveTextContent(/^searching$/u);
      // The answer to the dropped request is not read, so it cannot undo it.
      await act(async () => {
        resolveFirst(ok(watch(runA, { state: "queued" })));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^searching$/u);
    });

    it("does not ask again for a run an answer already covered", async () => {
      fetchMock.mockResolvedValue(ok(settled(runB)));
      const { rerender } = render(<Poller initial={[]} runIds={[runA]} />);
      await advance(0);
      rerender(<Poller initial={[]} runIds={[runA, runB]} />);
      await advance(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("outside a poller", () => {
    it("reads nothing", () => {
      render(<Reader runId={runA} />);
      expect(screen.getByTestId("read-10")).toHaveTextContent(/^none$/u);
    });
  });
});
