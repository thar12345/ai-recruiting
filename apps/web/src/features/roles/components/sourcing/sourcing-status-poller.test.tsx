import { act, render, screen } from "@testing-library/react";
import { Profiler, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SourcingStatusResponse } from "@/features/roles/sourcing-status-contract";

const mocks = vi.hoisted(() => ({ refresh: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));

import {
  SourcingStatusPoller,
  useSourcingConnectionLost,
  useSourcingLiveRunCost,
  useSourcingLiveTurnProgress,
  useSourcingPollHold,
  useSourcingPollingStalled,
  useSourcingStatusRun,
  type SourcingStatusRunRegistration,
} from "./sourcing-status-poller";

const roleId = "11111111-1111-4111-8111-111111111111";
const threadId = "22222222-2222-4222-8222-222222222222";
const runId = "33333333-3333-4333-8333-333333333333";
const activeRunId = "44444444-4444-4444-8444-444444444444";
const turnId = "55555555-5555-4555-8555-555555555555";
const jobId = "66666666-6666-4666-8666-666666666666";
const newJobId = "77777777-7777-4777-8777-777777777777";

const idle: SourcingStatusResponse = {
  activeImport: null,
  activeRun: null,
  otherThreadTurnActive: false,
  run: null,
  threadRun: null,
  viewedThreadCurrentVersionId: null,
  viewedThreadRun: null,
  viewedTurn: null,
};
const running: SourcingStatusResponse = {
  ...idle,
  activeRun: { id: activeRunId, source: "exa_search", status: "running" },
};
const runningLater: SourcingStatusResponse = {
  ...idle,
  activeRun: { id: activeRunId, source: "exa_search", status: "evaluating" },
};
const viewedRun = {
  cardCount: null,
  costCapMicroUsd: 2_500_000,
  costMicroUsd: 97_000,
  id: activeRunId,
  source: "exa_search",
  status: "running",
} as const;
const turnRunning: SourcingStatusResponse = {
  ...idle,
  viewedTurn: {
    id: turnId,
    progressDetail: null,
    progressLabel: "queued",
    status: "pending",
    updatedAt: "2026-10-14T12:00:00.000Z",
  },
};
const importId = "88888888-8888-4888-8888-888888888888";
const importing: SourcingStatusResponse = {
  ...idle,
  activeImport: {
    id: importId,
    rowCount: 4,
    runId: activeRunId,
    settledRowCount: 1,
    status: "running",
  },
};
const evaluating: SourcingStatusResponse = {
  ...idle,
  run: {
    completedAt: null,
    evaluationJobId: jobId,
    id: runId,
    pendingJudgementCount: 2,
    persistedRescoreBatches: 0,
    scoring: {
      eligibleCount: 2,
      hiddenCount: 0,
      matchCount: 2,
      nearMissCount: 0,
      scoredCount: 0,
    },
    status: "evaluating",
  },
};
const evaluated: SourcingStatusResponse = {
  ...idle,
  run: {
    ...evaluating.run!,
    pendingJudgementCount: 0,
    scoring: null,
    status: "completed",
  },
};

/** A search that has scanned `count` profiles: only its counts differ. */
const scanned = (count: number): SourcingStatusResponse => ({
  ...running,
  threadRun: {
    id: activeRunId,
    matchCount: count / 10,
    nearMissCount: 0,
    notRecheckedCount: null,
    pendingJudgementCount: 0,
    persistedPages: count / 100,
    poolTotalCount: 900,
    recheckedCount: null,
    scannedCount: count,
    status: "running",
  },
});

const fetchMock = vi.fn<typeof fetch>();
function answer(body: unknown, status = 200) {
  return {
    json: async () => body,
    ok: status >= 200 && status < 300,
    status,
  } as Response;
}

type Props = {
  /** The page shows the Role's LinkedIn import running. */
  activeImport?: { id: string; status: string } | null;
  activeRun?: { id: string; status: string } | null;
  currentVersionId?: string | null;
  otherChatBusy?: boolean;
  /** The page shows the Role's search running. */
  runActive?: boolean;
  threadId?: string | null;
  /** The page shows the viewed chat's turn waiting. */
  turnActive?: boolean;
  /** The page shows the viewed chat's newest search run. */
  viewedThreadRun?: {
    cardCount: number | null;
    id: string;
    source: string;
    status: string;
  } | null;
};
function Poller({
  children,
  runActive = false,
  turnActive = false,
  ...props
}: Props & { children?: ReactNode }) {
  return (
    <SourcingStatusPoller
      activeImport={null}
      activeRun={runActive ? { id: activeRunId, status: "running" } : null}
      currentVersionId={null}
      otherChatBusy={false}
      roleId={roleId}
      runActive={runActive}
      threadId={threadId}
      turn={turnActive ? { id: turnId, status: "pending" } : null}
      viewedThreadRun={null}
      {...props}
    >
      {children}
    </SourcingStatusPoller>
  );
}

function registration(
  overrides: Partial<SourcingStatusRunRegistration> = {},
): SourcingStatusRunRegistration {
  return {
    completed: false,
    evaluationJobId: jobId,
    pendingJudgementCount: 2,
    runId,
    status: "evaluating",
    waitingForRepair: false,
    ...overrides,
  };
}

function Hold({ pending }: { pending: boolean }) {
  useSourcingPollHold(pending);
  return null;
}

function Run({ run }: { run: SourcingStatusRunRegistration | null }) {
  useSourcingStatusRun(run);
  return null;
}

/** Shows what the poller says about the run and turn it was asked for. */
function Live({
  liveRunId = activeRunId,
  liveTurnId = turnId,
}: {
  liveRunId?: string;
  liveTurnId?: string;
}) {
  const cost = useSourcingLiveRunCost(liveRunId);
  const progress = useSourcingLiveTurnProgress(liveTurnId);
  return (
    <>
      <p data-testid="live-cost">
        {cost === null
          ? "no cost"
          : `${cost.costMicroUsd}/${cost.costCapMicroUsd}`}
      </p>
      <p data-testid="live-progress">
        {progress === null
          ? "no progress"
          : `${progress.progressLabel}|${progress.progressDetail}|${progress.updatedAt}`}
      </p>
    </>
  );
}

function ConnectionLost() {
  const lost = useSourcingConnectionLost();
  const stalled = useSourcingPollingStalled();
  return (
    <>
      {lost ? <p role="status">lost</p> : null}
      {stalled ? <p role="status">stalled</p> : null}
    </>
  );
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe("SourcingStatusPoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    mocks.refresh.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("when nothing is in flight", () => {
    it("holds no timer, no listener and makes no request", async () => {
      const addListener = vi.spyOn(document, "addEventListener");
      render(<Poller />);

      await advance(60_000);

      expect(fetchMock).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      expect(addListener).not.toHaveBeenCalledWith(
        "visibilitychange",
        expect.anything(),
      );
    });
  });

  describe("while a search is active", () => {
    beforeEach(() => {
      fetchMock.mockResolvedValue(answer(running));
    });

    it("asks the status route once every two seconds, for the thread in view", async () => {
      render(<Poller runActive />);

      await advance(1_999);
      expect(fetchMock).not.toHaveBeenCalled();
      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await advance(8_000);
      expect(fetchMock).toHaveBeenCalledTimes(5);
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/roles/${roleId}/sourcing/status?thread=${threadId}`,
        expect.objectContaining({
          cache: "no-store",
          credentials: "same-origin",
        }),
      );
    });

    it("asks about no thread when the page has none", async () => {
      render(<Poller runActive threadId={null} />);

      await advance(2_000);

      expect(fetchMock).toHaveBeenCalledWith(
        `/api/roles/${roleId}/sourcing/status`,
        expect.anything(),
      );
    });

    it("never refreshes the route while the answer stays the same", async () => {
      render(<Poller runActive />);

      await advance(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(15);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("refreshes the route exactly once when the answer changes", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValue(answer(runningLater));
      const view = render(<Poller runActive />);

      await advance(4_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      // The refresh lands: the page now shows what the status says.
      view.rerender(
        <Poller
          activeRun={{ id: activeRunId, status: "evaluating" }}
          runActive
        />,
      );
      await advance(10_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes once when the search's progress moves, and never while it stands still", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(scanned(100)))
        .mockResolvedValueOnce(answer(scanned(100)))
        .mockResolvedValueOnce(answer(scanned(100)))
        .mockResolvedValue(answer(scanned(200)));
      render(<Poller runActive />);

      await advance(6_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("does not refresh for moving progress while a hold is registered", async () => {
      fetchMock.mockResolvedValueOnce(answer(running)).mockResolvedValue(
        answer({
          ...running,
          threadRun: {
            id: activeRunId,
            matchCount: 1,
            nearMissCount: 0,
            notRecheckedCount: null,
            pendingJudgementCount: 0,
            persistedPages: 1,
            poolTotalCount: null,
            recheckedCount: null,
            scannedCount: 100,
            status: "running",
          },
        }),
      );
      const view = render(
        <Poller runActive>
          <Hold pending={false} />
        </Poller>,
      );
      await advance(2_000);
      view.rerender(
        <Poller runActive>
          <Hold pending />
        </Poller>,
      );

      await advance(10_000);

      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("keeps its baseline across the re-renders a refresh causes", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValue(answer(runningLater));
      const { rerender } = render(<Poller runActive />);

      await advance(2_000);
      rerender(<Poller runActive turnActive={false} otherChatBusy={false} />);
      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("stops when the render no longer shows work in flight", async () => {
      const { rerender } = render(<Poller runActive />);
      await advance(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      rerender(<Poller runActive={false} />);
      await advance(20_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("starts from a fresh baseline after it has been idle", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValue(answer(runningLater));
      const { rerender } = render(<Poller runActive />);
      await advance(2_000);
      rerender(<Poller runActive={false} />);
      await advance(10_000);
      rerender(
        <Poller
          activeRun={{ id: activeRunId, status: "evaluating" }}
          runActive
        />,
      );

      await advance(2_000);

      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });

  describe("while an import is active", () => {
    const shown = { id: importId, status: "running" } as const;

    it("polls for an import alone, with no search or turn in flight", async () => {
      fetchMock.mockResolvedValue(answer(importing));
      render(<Poller activeImport={shown} />);

      await advance(2_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      await advance(10_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("refreshes once when its progress moves, and never while it stands still", async () => {
      fetchMock.mockResolvedValueOnce(answer(importing)).mockResolvedValue(
        answer({
          ...importing,
          activeImport: { ...importing.activeImport!, settledRowCount: 3 },
        }),
      );
      render(<Poller activeImport={shown} />);

      await advance(2_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(10_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes once when the import has finished", async () => {
      fetchMock.mockResolvedValue(answer(idle));
      const view = render(<Poller activeImport={shown} />);

      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      view.rerender(<Poller activeImport={null} />);
      await advance(10_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it("refreshes once when the import moves on to evaluating", async () => {
      fetchMock.mockResolvedValue(
        answer({
          ...importing,
          activeImport: { ...importing.activeImport!, status: "evaluating" },
        }),
      );
      render(<Poller activeImport={shown} />);

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes when an import began that the page has not seen", async () => {
      fetchMock.mockResolvedValue(answer(importing));
      render(<Poller runActive />);

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });
  });

  describe("the first answer", () => {
    it("refreshes once when the work already finished before it", async () => {
      fetchMock.mockResolvedValue(answer(idle));
      render(<Poller runActive />);

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes for a turn, another chat and an evaluating run that are already over", async () => {
      fetchMock.mockResolvedValue(answer(idle));
      for (const props of [
        { turnActive: true },
        { otherChatBusy: true },
      ] satisfies Props[]) {
        mocks.refresh.mockReset();
        const view = render(<Poller {...props} />);
        await advance(2_000);
        expect(mocks.refresh).toHaveBeenCalledTimes(1);
        view.unmount();
      }

      fetchMock.mockResolvedValue(answer(evaluated));
      mocks.refresh.mockReset();
      const view = render(
        <Poller>
          <Run run={registration()} />
        </Poller>,
      );
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      view.unmount();
    });

    it.each([
      [
        "a new strategy version",
        { ...turnRunning, viewedThreadCurrentVersionId: newJobId },
        { turnActive: true },
      ],
      ["a search that moved on to scoring", runningLater, { runActive: true }],
    ] satisfies [string, SourcingStatusResponse, Props][])(
      "refreshes once for %s before the first answer",
      async (_name, status, props) => {
        fetchMock.mockResolvedValue(answer(status));
        render(<Poller {...props} />);

        await advance(2_000);

        expect(mocks.refresh).toHaveBeenCalledTimes(1);
      },
    );

    it("refreshes once when the scoring figures the page shows have moved on", async () => {
      fetchMock.mockResolvedValue(
        answer({
          ...evaluating,
          run: { ...evaluating.run!, pendingJudgementCount: 0 },
        }),
      );
      render(
        <Poller>
          <Run run={registration({ pendingJudgementCount: 2 })} />
        </Poller>,
      );

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("does not refresh when the render and the answer agree", async () => {
      fetchMock.mockResolvedValue(
        answer({ ...turnRunning, otherThreadTurnActive: true }),
      );
      render(<Poller otherChatBusy turnActive />);

      await advance(2_000);

      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("refreshes when a repair was queued that the page has not yet seen", async () => {
      fetchMock.mockResolvedValue(
        answer({
          ...evaluating,
          run: {
            ...evaluating.run!,
            evaluationJobId: newJobId,
            status: "failed",
          },
        }),
      );
      render(
        <Poller>
          <Run
            run={registration({ status: "failed", waitingForRepair: true })}
          />
        </Poller>,
      );

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("gives up repeating a refresh that did not settle the page after three tries", async () => {
      fetchMock.mockResolvedValue(answer(idle));
      render(<Poller runActive />);

      // One tick at a time: the refresh's transition settles between them.
      for (let tick = 0; tick < 15; tick += 1) await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(3);
    });
  });

  describe("the run the results show", () => {
    it("starts polling when a run is evaluating and names it in the request", async () => {
      fetchMock.mockResolvedValue(answer(evaluating));
      render(
        <Poller>
          <Run run={registration()} />
        </Poller>,
      );

      await advance(2_000);

      expect(fetchMock).toHaveBeenCalledWith(
        `/api/roles/${roleId}/sourcing/status?thread=${threadId}&run=${runId}`,
        expect.anything(),
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("refreshes once when the evaluation settles", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(evaluating))
        .mockResolvedValue(answer(evaluated));
      render(
        <Poller>
          <Run run={registration()} />
        </Poller>,
      );

      await advance(2_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("refreshes once when the scoring figures of an evaluating run move", async () => {
      fetchMock.mockResolvedValueOnce(answer(evaluating)).mockResolvedValue(
        answer({
          ...evaluating,
          run: {
            ...evaluating.run!,
            pendingJudgementCount: 1,
            scoring: { ...evaluating.run!.scoring!, scoredCount: 1 },
          },
        }),
      );
      render(
        <Poller>
          <Run run={registration()} />
        </Poller>,
      );

      await advance(2_000);
      expect(mocks.refresh).not.toHaveBeenCalled();
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("does not poll for a run that is not evaluating or waiting on a repair", async () => {
      render(
        <Poller>
          <Run run={registration({ completed: true, status: "completed" })} />
        </Poller>,
      );

      await advance(20_000);

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("stops polling once the run is unregistered", async () => {
      fetchMock.mockResolvedValue(answer(evaluating));
      const registered = registration();
      const { rerender } = render(
        <Poller>
          <Run run={registered} />
        </Poller>,
      );
      await advance(2_000);

      rerender(
        <Poller>
          <Run run={null} />
        </Poller>,
      );
      await advance(20_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("holds", () => {
    beforeEach(() => {
      fetchMock.mockResolvedValue(answer(running));
    });

    it("makes no request while an action is pending, and resumes when it is done", async () => {
      const { rerender } = render(
        <Poller runActive>
          <Hold pending />
        </Poller>,
      );

      await advance(10_000);
      expect(fetchMock).not.toHaveBeenCalled();

      rerender(
        <Poller runActive>
          <Hold pending={false} />
        </Poller>,
      );
      await advance(2_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("waits for every hold, not just the first to end", async () => {
      const { rerender } = render(
        <Poller runActive>
          <Hold pending />
          <Hold pending />
        </Poller>,
      );
      rerender(
        <Poller runActive>
          <Hold pending={false} />
          <Hold pending />
        </Poller>,
      );

      await advance(10_000);

      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("does not refresh on an answer that arrives after a hold began", async () => {
      let release: (response: Response) => void = () => {};
      fetchMock.mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            release = resolve;
          }),
      );
      const { rerender } = render(
        <Poller runActive>
          <Hold pending={false} />
        </Poller>,
      );
      await advance(2_000);
      rerender(
        <Poller runActive>
          <Hold pending />
        </Poller>,
      );

      await act(async () => release(answer(idle)));

      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("is a no-op outside the poller", () => {
      expect(() => render(<Hold pending />)).not.toThrow();
    });
  });

  describe("requests in flight and the tab's visibility", () => {
    it("sends no second request while one is still out", async () => {
      fetchMock.mockImplementation(() => new Promise<Response>(() => {}));
      render(<Poller runActive />);

      await advance(20_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("aborts the request in flight when it stops", async () => {
      let signal: AbortSignal | null | undefined;
      fetchMock.mockImplementation((_url, init) => {
        signal = init?.signal;
        return new Promise<Response>(() => {});
      });
      const view = render(<Poller runActive />);
      await advance(2_000);

      view.unmount();

      expect(signal?.aborted).toBe(true);
    });

    it("spends no request while the tab is hidden, and asks again when it is shown", async () => {
      fetchMock.mockResolvedValue(answer(running));
      const visibility = vi
        .spyOn(document, "visibilityState", "get")
        .mockReturnValue("hidden");
      render(<Poller runActive />);

      await advance(10 * 60 * 1_000);
      expect(fetchMock).not.toHaveBeenCalled();

      visibility.mockReturnValue("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("does not add a request when the tab is shown within two seconds of the last", async () => {
      fetchMock.mockResolvedValue(answer(running));
      render(<Poller runActive />);
      await advance(2_000);

      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("a long run", () => {
    const minute = 60_000;

    it("keeps asking after eight minutes, less often, instead of stopping", async () => {
      fetchMock.mockResolvedValue(answer(running));
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );

      await advance(8 * minute);
      expect(fetchMock).toHaveBeenCalledTimes(240);

      await advance(4_000);
      expect(fetchMock).toHaveBeenCalledTimes(240);
      await advance(1_000);
      expect(fetchMock).toHaveBeenCalledTimes(241);

      await advance(12 * minute - 5_000);
      expect(fetchMock).toHaveBeenCalledTimes(240 + 144);
      await advance(9_999);
      expect(fetchMock).toHaveBeenCalledTimes(240 + 144);
      await advance(1);
      expect(fetchMock).toHaveBeenCalledTimes(240 + 144 + 1);
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("is still polling at thirty minutes and refreshes for a change seen at minute twenty-five", async () => {
      fetchMock.mockResolvedValue(answer(running));
      render(<Poller runActive />);
      await advance(25 * minute);
      expect(mocks.refresh).not.toHaveBeenCalled();

      fetchMock.mockResolvedValue(answer(runningLater));
      await advance(10_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      // React renders only between acts, so the refresh above settles first.
      fetchMock.mockClear();
      for (let step = 0; step < 30; step += 1) await advance(10_000);
      expect(fetchMock).toHaveBeenCalledTimes(30);
    });

    it("returns to the fast pace when new work begins", async () => {
      fetchMock.mockResolvedValue(answer(running));
      const view = render(<Poller runActive />);
      await advance(30 * minute);

      fetchMock.mockClear();
      fetchMock.mockResolvedValue(
        answer({ ...running, viewedTurn: turnRunning.viewedTurn }),
      );
      view.rerender(<Poller runActive turnActive />);
      await advance(10_000);

      expect(fetchMock).toHaveBeenCalledTimes(5);
    });

    it("does not start a new period for a re-render that changes nothing watched", async () => {
      fetchMock.mockResolvedValue(answer(running));
      const view = render(<Poller runActive />);
      await advance(30 * minute);

      view.rerender(<Poller runActive />);
      fetchMock.mockClear();
      await advance(20_000);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it("stops and asks for a reload after two hours with nothing new", async () => {
      fetchMock.mockResolvedValue(answer(running));
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );

      await advance(119 * minute);
      expect(screen.queryByRole("status")).toBeNull();
      await advance(2 * minute);

      expect(fetchMock).toHaveBeenCalledTimes(240 + 144 + 600);
      expect(vi.getTimerCount()).toBe(0);
      expect(screen.getByRole("status")).toHaveTextContent("stalled");
    });

    it("counts requests that failed toward the ceiling, not toward a stall of their own", async () => {
      fetchMock.mockResolvedValue(answer(null, 503));
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );

      await advance(30 * minute);
      expect(fetchMock.mock.calls.length).toBeGreaterThan(240);
      expect(screen.queryByRole("status")).toBeNull();

      await advance(91 * minute);

      expect(fetchMock).toHaveBeenCalledTimes(240 + 144 + 600);
      expect(screen.getByRole("status")).toHaveTextContent("stalled");
    });

    it("asks at once when the tab is shown after the slow interval, and not sooner", async () => {
      fetchMock.mockResolvedValue(answer(running));
      const visibility = vi.spyOn(document, "visibilityState", "get");
      render(<Poller runActive />);
      await advance(25 * minute);

      // Six seconds is past the old two-second pace and short of the slow one.
      await advance(6_000);
      fetchMock.mockClear();
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fetchMock).not.toHaveBeenCalled();

      visibility.mockReturnValue("hidden");
      await advance(30_000);
      visibility.mockReturnValue("visible");
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("when the connection is lost", () => {
    it.each([401, 403, 404])(
      "stops on a %s answer and shows the line once",
      async (status) => {
        fetchMock.mockResolvedValue(answer(null, status));
        render(
          <Poller runActive turnActive>
            <ConnectionLost />
          </Poller>,
        );
        expect(screen.queryByRole("status")).toBeNull();

        await advance(30_000);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
        expect(screen.getAllByRole("status")).toHaveLength(1);
      },
    );

    it("shows the line when the route redirects, which means the session ended", async () => {
      fetchMock.mockResolvedValue({
        json: async () => null,
        ok: false,
        status: 0,
        type: "opaqueredirect",
      } as Response);
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );

      await advance(30_000);

      expect(screen.getAllByRole("status")).toHaveLength(1);
    });

    // Behaviour change: these used to stop with no word, which left a page
    // that still showed work in flight frozen without saying so. They now ask
    // for a reload, as a lost connection does, but with the stalled prompt
    // because no Member loss explains them.
    it.each([400, 410])(
      "asks for a reload on a %s answer, which no Member loss explains",
      async (status) => {
        fetchMock.mockResolvedValue(answer(null, status));
        render(
          <Poller runActive>
            <ConnectionLost />
          </Poller>,
        );

        await advance(30_000);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(screen.getByRole("status")).toHaveTextContent("stalled");
      },
    );

    it("asks for a reload on an answer that is not the contract, as when a deploy lands", async () => {
      fetchMock.mockResolvedValue(answer({ activeRun: "nope" }));
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );
      expect(screen.queryByRole("status")).toBeNull();

      await advance(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(screen.getByRole("status")).toHaveTextContent("stalled");
    });

    it("drops the prompt once the page no longer expects a change", async () => {
      fetchMock.mockResolvedValue(answer({ activeRun: "nope" }));
      const view = render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getByRole("status")).toHaveTextContent("stalled");

      view.rerender(
        <Poller runActive={false}>
          <ConnectionLost />
        </Poller>,
      );

      expect(screen.queryByRole("status")).toBeNull();
    });

    it("clears the prompt when a later poll is answered", async () => {
      fetchMock.mockResolvedValueOnce(answer({ activeRun: "nope" }));
      const view = render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getByRole("status")).toHaveTextContent("stalled");

      fetchMock.mockResolvedValue(answer(running));
      view.rerender(
        <Poller runActive turnActive>
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);

      expect(screen.queryByRole("status")).toBeNull();
    });

    it("stays silent through a 503 or a network failure, which it tries again", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(null, 503))
        .mockRejectedValueOnce(new TypeError("network down"))
        .mockResolvedValue(answer(running));
      render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );

      await advance(6_000);

      expect(screen.queryByRole("status")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("clears the line when a later poll is answered", async () => {
      fetchMock.mockResolvedValueOnce(answer(null, 403));
      const view = render(
        <Poller runActive>
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getAllByRole("status")).toHaveLength(1);

      fetchMock.mockResolvedValue(answer(running));
      // New work begins, so the poller watches again.
      view.rerender(
        <Poller runActive turnActive>
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);

      expect(screen.queryByRole("status")).toBeNull();
    });

    it("is false outside the poller", () => {
      render(<ConnectionLost />);
      expect(screen.queryByRole("status")).toBeNull();
    });
  });

  describe("the viewed chat's run", () => {
    const withRun = (
      overrides: Partial<{
        cardCount: number | null;
        costCapMicroUsd: number | null;
        costMicroUsd: number;
        id: string;
        source: "crust_search" | "exa_search";
        status: string;
      }> = {},
    ) => ({
      ...idle,
      activeRun: running.activeRun,
      viewedThreadRun: { ...viewedRun, ...overrides },
    });

    it("keeps polling for the search it shows and stays quiet while nothing changes", async () => {
      fetchMock.mockResolvedValue(answer(withRun()));
      render(<Poller runActive viewedThreadRun={viewedRun} />);

      await advance(20_000);

      expect(fetchMock).toHaveBeenCalledTimes(10);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("refreshes on the first answer when the page shows no run but the chat has one", async () => {
      fetchMock.mockResolvedValue(answer(withRun()));
      render(<Poller runActive viewedThreadRun={null} />);

      await advance(2_000);

      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["the run's status", { status: "completed" }],
      ["the provider", { source: "crust_search" }],
      ["cards becoming available", { cardCount: 8 }],
    ] as const)(
      "refreshes on the first answer when %s differs from the page's",
      async (_name, override) => {
        fetchMock.mockResolvedValue(answer(withRun(override)));
        render(<Poller runActive viewedThreadRun={viewedRun} />);

        await advance(2_000);

        expect(mocks.refresh).toHaveBeenCalledTimes(1);
      },
    );

    it("does not refresh when the page and the answer agree", async () => {
      fetchMock.mockResolvedValue(answer(withRun()));
      render(<Poller runActive viewedThreadRun={viewedRun} />);

      await advance(2_000);

      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });

  describe("counts that only move", () => {
    it("refreshes at most once every ten seconds while a search scans", async () => {
      let count = 0;
      fetchMock.mockImplementation(async () => {
        count += 100;
        return answer(scanned(count));
      });
      render(<Poller runActive />);

      // The first answer is the baseline, the second is the first move.
      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(8_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      await advance(10_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(3);
    });

    it("does not lose a move that came inside the window, and stays quiet once it is shown", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(scanned(100)))
        .mockResolvedValueOnce(answer(scanned(200)))
        .mockResolvedValue(answer(scanned(300)));
      render(<Poller runActive />);

      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(8_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      await advance(30_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });

    it("refreshes a transition at once, inside the window", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(scanned(100)))
        .mockResolvedValueOnce(answer(scanned(200)))
        .mockResolvedValueOnce(answer(scanned(300)))
        .mockResolvedValue(answer(runningLater));
      render(<Poller runActive />);

      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe("figures the page updates in place", () => {
    const withRun = (costMicroUsd: number) => ({
      ...idle,
      activeRun: running.activeRun,
      viewedThreadRun: { ...viewedRun, costMicroUsd },
    });
    const withTurn = (
      progress: Partial<{
        progressDetail: string | null;
        progressLabel: string;
        updatedAt: string;
      }>,
    ) => ({
      ...turnRunning,
      viewedTurn: { ...turnRunning.viewedTurn!, ...progress },
    });

    it("shows the spend as the answers carry it and never refreshes for it", async () => {
      let spent = 97_000;
      fetchMock.mockImplementation(async () => {
        const body = withRun(spent);
        spent += 23_000;
        return answer(body);
      });
      render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
        </Poller>,
      );
      expect(screen.getByTestId("live-cost")).toHaveTextContent("no cost");

      await advance(2_000);
      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "97000/2500000",
      );
      await advance(2_000);
      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "120000/2500000",
      );
      await advance(60_000);

      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(screen.getByTestId("live-cost")).not.toHaveTextContent("no cost");
    });

    it("shows a turn's progress as the answers carry it and never refreshes for it", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(withTurn({})))
        .mockResolvedValueOnce(
          answer(withTurn({ progressLabel: "looking_up" })),
        )
        .mockResolvedValueOnce(
          answer(
            withTurn({ progressDetail: "brex", progressLabel: "looking_up" }),
          ),
        )
        .mockResolvedValue(
          answer(
            withTurn({
              progressDetail: "brex",
              progressLabel: "looking_up",
              updatedAt: "2026-10-14T12:00:09.000Z",
            }),
          ),
        );
      render(
        <Poller turnActive>
          <Live />
        </Poller>,
      );

      await advance(2_000);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "queued|null|2026-10-14T12:00:00.000Z",
      );
      await advance(2_000);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "looking_up|null|",
      );
      await advance(2_000);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "looking_up|brex|",
      );
      await advance(2_000);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "looking_up|brex|2026-10-14T12:00:09.000Z",
      );

      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("shows nothing for a run or a turn other than the one asked for", async () => {
      fetchMock.mockResolvedValue(
        answer({ ...withRun(120_000), viewedTurn: turnRunning.viewedTurn }),
      );
      render(
        <Poller runActive turnActive>
          <Live liveRunId={runId} liveTurnId={newJobId} />
        </Poller>,
      );

      await advance(4_000);

      expect(screen.getByTestId("live-cost")).toHaveTextContent("no cost");
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "no progress",
      );
    });

    it("drops the figures when the thread changes, so another chat never shows them", async () => {
      fetchMock.mockResolvedValue(answer(withRun(120_000)));
      const view = render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getByTestId("live-cost")).not.toHaveTextContent("no cost");

      view.rerender(
        <Poller
          runActive
          threadId="99999999-9999-4999-8999-999999999999"
          viewedThreadRun={viewedRun}
        >
          <Live />
        </Poller>,
      );

      expect(screen.getByTestId("live-cost")).toHaveTextContent("no cost");
    });

    it("keeps the last figures when the poller stops, since the page still shows that run", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(withRun(120_000)))
        .mockResolvedValue(answer(null, 404));
      render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
          <ConnectionLost />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "120000/2500000",
      );

      await advance(2_000);

      expect(screen.getByRole("status")).toHaveTextContent("lost");
      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "120000/2500000",
      );
    });

    it("keeps the last figures when the ceiling stalls the poller", async () => {
      fetchMock.mockResolvedValue(answer(withRun(120_000)));
      render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
          <ConnectionLost />
        </Poller>,
      );

      await advance(121 * 60_000);

      expect(screen.getByRole("status")).toHaveTextContent("stalled");
      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "120000/2500000",
      );
    });

    it("keeps a turn's last progress when its answer no longer carries the turn, until the page stops showing it", async () => {
      fetchMock
        .mockResolvedValueOnce(
          answer(withTurn({ progressLabel: "searching_web" })),
        )
        .mockResolvedValue(answer(idle));
      const view = render(
        <Poller turnActive>
          <Live />
        </Poller>,
      );
      await advance(2_000);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "searching_web|",
      );

      // The turn finished; the refresh has not landed, so the page still
      // shows it and must not step back to the label it was rendered with.
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "searching_web|",
      );

      // The render that follows shows no turn: the figure goes with it.
      view.rerender(
        <Poller>
          <Live />
        </Poller>,
      );
      expect(screen.getByTestId("live-progress")).toHaveTextContent(
        "no progress",
      );
    });

    it("keeps a run's last spend when its answer no longer carries the run", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(withRun(480_000)))
        .mockResolvedValue(answer(idle));
      render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
        </Poller>,
      );
      await advance(4_000);

      expect(screen.getByTestId("live-cost")).toHaveTextContent(
        "480000/2500000",
      );
    });

    it("drops the figures once the page shows no work in flight", async () => {
      fetchMock.mockResolvedValue(answer(withRun(120_000)));
      const view = render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Live />
        </Poller>,
      );
      await advance(2_000);

      view.rerender(
        <Poller runActive={false} viewedThreadRun={viewedRun}>
          <Live />
        </Poller>,
      );

      expect(screen.getByTestId("live-cost")).toHaveTextContent("no cost");
    });
  });

  describe("judging, rescoring and imports", () => {
    const judging = (
      pending: number,
      scored: number,
    ): SourcingStatusResponse => ({
      ...idle,
      run: {
        ...evaluating.run!,
        pendingJudgementCount: pending,
        scoring: { ...evaluating.run!.scoring!, scoredCount: scored },
      },
    });

    it("refreshes at most once every ten seconds while judge batches settle", async () => {
      let pending = 40;
      fetchMock.mockImplementation(async () => {
        pending -= 1;
        return answer(judging(pending, 40 - pending));
      });
      render(
        <Poller>
          <Run run={registration({ pendingJudgementCount: 40 })} />
        </Poller>,
      );

      // The first answer is the baseline, the second is the first batch.
      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(8_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });

    it("refreshes at once when the last pending judgement settles, inside the window", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(judging(3, 0)))
        .mockResolvedValueOnce(answer(judging(2, 1)))
        .mockResolvedValueOnce(answer(judging(1, 2)))
        .mockResolvedValue(answer(judging(0, 3)));
      render(
        <Poller>
          <Run run={registration({ pendingJudgementCount: 3 })} />
        </Poller>,
      );

      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });

    it("refreshes at most once every ten seconds while an import settles rows", async () => {
      let settled = 0;
      fetchMock.mockImplementation(async () => {
        settled += 1;
        return answer({
          ...importing,
          activeImport: {
            ...importing.activeImport!,
            settledRowCount: settled,
          },
        });
      });
      render(<Poller activeImport={{ id: importId, status: "running" }} />);

      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(8_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe("the spacing between count refreshes", () => {
    it("holds across the restart a landed refresh causes", async () => {
      let count = 0;
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValueOnce(answer(runningLater))
        .mockImplementation(async () => {
          count += 100;
          return answer({
            ...runningLater,
            threadRun: { ...scanned(count).threadRun!, status: "evaluating" },
          });
        });
      const view = render(<Poller runActive />);
      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      // The refresh lands: the facts change and the loop starts over.
      view.rerender(
        <Poller
          activeRun={{ id: activeRunId, status: "evaluating" }}
          runActive
        />,
      );
      // The first answer after it is a baseline, the next one moves a count,
      // and that is still inside ten seconds of the refresh at four.
      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe("what re-renders when a figure moves", () => {
    it("leaves the components that hold or register with the poller alone", async () => {
      const onRender = vi.fn();
      function Holder() {
        useSourcingPollHold(false);
        return null;
      }
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValue(answer(running));
      render(
        <Poller runActive viewedThreadRun={viewedRun}>
          <Profiler id="holder" onRender={onRender}>
            <Holder />
          </Profiler>
          <Live />
        </Poller>,
      );
      await advance(2_000);
      const before = onRender.mock.calls.length;

      let spent = 100_000;
      fetchMock.mockImplementation(async () => {
        spent += 10_000;
        return answer({
          ...idle,
          activeRun: running.activeRun,
          viewedThreadRun: { ...viewedRun, costMicroUsd: spent },
        });
      });
      await advance(8_000);

      expect(screen.getByTestId("live-cost")).not.toHaveTextContent("no cost");
      expect(onRender).toHaveBeenCalledTimes(before);
    });
  });

  describe("one refresh at a time", () => {
    it("asks nothing while a refresh runs, then refreshes once more for what moved meanwhile", async () => {
      let finish: () => void = () => {};
      mocks.refresh.mockImplementationOnce(
        () => new Promise<void>((resolve) => (finish = resolve)),
      );
      fetchMock
        .mockResolvedValueOnce(answer(running))
        .mockResolvedValueOnce(answer({ ...running, run: evaluating.run }))
        .mockResolvedValue(answer({ ...running, run: evaluated.run }));
      render(<Poller runActive />);

      await advance(4_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);

      await advance(20_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);

      await act(async () => finish());
      await advance(2_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
      await advance(20_000);
      expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
  });

  describe("failures", () => {
    it.each([400, 401, 403, 404, 410])(
      "stops for good on a %s answer",
      async (status) => {
        fetchMock.mockResolvedValue(answer(null, status));
        render(<Poller runActive />);

        await advance(30_000);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(mocks.refresh).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      },
    );

    it("stops on a redirect it was told not to follow", async () => {
      fetchMock.mockResolvedValue({
        json: async () => null,
        ok: false,
        status: 0,
        type: "opaqueredirect",
      } as Response);
      render(<Poller runActive />);

      await advance(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ redirect: "manual" }),
      );
    });

    it("stops on an answer that is not the contract", async () => {
      fetchMock.mockResolvedValue(answer({ activeRun: "nope" }));
      render(<Poller runActive />);

      await advance(30_000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("tries again on the next tick after a 503", async () => {
      fetchMock
        .mockResolvedValueOnce(answer(null, 503))
        .mockResolvedValueOnce(answer(null, 500))
        .mockResolvedValue(answer(running));
      render(<Poller runActive />);

      await advance(6_000);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("tries again on the next tick after a network failure or an unreadable body", async () => {
      fetchMock
        .mockRejectedValueOnce(new TypeError("network down"))
        .mockResolvedValueOnce({
          json: async () => {
            throw new SyntaxError("bad json");
          },
          ok: true,
          status: 200,
        } as unknown as Response)
        .mockResolvedValue(answer(running));
      render(<Poller runActive />);

      await advance(6_000);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(mocks.refresh).not.toHaveBeenCalled();
    });
  });
});
