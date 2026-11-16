import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RoleBrainStatusResponse } from "@/features/chat/role-brain-status-contract";
import { pollingCeilingMilliseconds } from "@/lib/poll-schedule";

import { useRoleBrainExtractionWatch } from "./use-role-brain-extraction-watch";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const roleId = id(1);
const transcriptId = id(2);
type Watched = NonNullable<Parameters<typeof useRoleBrainExtractionWatch>[0]>;
const watched: Watched = {
  attempt: 1,
  kind: "generation",
  roleId,
  transcriptId,
};

const status = (
  overrides: Partial<RoleBrainStatusResponse> = {},
): RoleBrainStatusResponse => ({
  approval: "none",
  currentVersionNumber: null,
  diff: null,
  generation: {
    errorCode: null,
    jobId: id(3),
    status: "processing",
    transcriptId,
  },
  itemCount: 0,
  ...overrides,
});

const answer = (body: unknown, init: ResponseInit = { status: 200 }) =>
  Promise.resolve(new Response(JSON.stringify(body), init));

describe("useRoleBrainExtractionWatch", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks nothing while there is nothing to watch", async () => {
    const { result } = renderHook(() => useRoleBrainExtractionWatch(null));

    await act(() => vi.advanceTimersByTimeAsync(60_000));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toEqual({ phase: "extracting" });
  });

  it("keeps asking every two seconds while the job runs, then reports it done and stops", async () => {
    fetchMock
      .mockImplementationOnce(() => answer(status()))
      .mockImplementationOnce(() =>
        answer(
          status({
            generation: {
              errorCode: null,
              jobId: id(3),
              status: "succeeded",
              transcriptId,
            },
            itemCount: 5,
          }),
        ),
      );
    const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current).toEqual({ phase: "extracting" });
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current).toEqual({ itemCount: 5, phase: "done" });

    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/roles/${roleId}/role-brain/status`,
      expect.objectContaining({
        cache: "no-store",
        credentials: "same-origin",
        redirect: "manual",
      }),
    );
  });

  it("reports a worker failure with its code", async () => {
    fetchMock.mockImplementation(() =>
      answer(
        status({
          generation: {
            errorCode: "provider_timeout",
            jobId: id(3),
            status: "failed",
            transcriptId,
          },
        }),
      ),
    );
    const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(result.current).toEqual({
      errorCode: "provider_timeout",
      phase: "failed",
    });
  });

  it("follows the comparison for a refinement", async () => {
    fetchMock.mockImplementation(() =>
      answer(
        status({
          diff: {
            changeSetId: id(4),
            errorCode: null,
            proposalCount: 3,
            status: "reviewable",
            transcriptId,
          },
        }),
      ),
    );
    const { result } = renderHook(() =>
      useRoleBrainExtractionWatch({ ...watched, kind: "refinement" }),
    );

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(result.current).toEqual({
      changeCount: 3,
      phase: "done_refinement",
    });
  });

  it("tries again after a server error or a network failure", async () => {
    fetchMock
      .mockImplementationOnce(() => answer(null, { status: 503 }))
      .mockImplementationOnce(() => Promise.reject(new Error("offline")))
      .mockImplementation(() =>
        answer(
          status({
            generation: {
              errorCode: null,
              jobId: id(3),
              status: "succeeded",
              transcriptId,
            },
          }),
        ),
      );
    const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() => vi.advanceTimersByTimeAsync(6_000));

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.phase).toBe("done");
  });

  it.each([401, 403, 404])(
    "stops and says the connection is lost when the route answers %i",
    async (code) => {
      fetchMock.mockImplementation(() => answer(null, { status: code }));
      const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

      await act(() => vi.advanceTimersByTimeAsync(10_000));

      expect(result.current).toEqual({ phase: "connection_lost" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("stops with a stalled notice for a refusal a retry does not fix and for an answer that is not the contract", async () => {
    fetchMock.mockImplementation(() => answer(null, { status: 400 }));
    const refused = renderHook(() => useRoleBrainExtractionWatch(watched));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(refused.result.current).toEqual({ phase: "stalled" });
    refused.unmount();

    fetchMock.mockReset();
    fetchMock.mockImplementation(() => answer({ unexpected: true }));
    const unparsed = renderHook(() => useRoleBrainExtractionWatch(watched));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(unparsed.result.current).toEqual({ phase: "stalled" });
  });

  it("says another transcript replaced the extraction", async () => {
    fetchMock.mockImplementation(() =>
      answer(
        status({
          generation: {
            errorCode: null,
            jobId: id(3),
            status: "processing",
            transcriptId: id(9),
          },
        }),
      ),
    );
    const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() => vi.advanceTimersByTimeAsync(2_000));

    expect(result.current).toEqual({ phase: "superseded" });
  });

  it("asks nothing while the tab is hidden", async () => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    fetchMock.mockImplementation(() => answer(status()));
    renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() => vi.advanceTimersByTimeAsync(20_000));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("gives up as stalled once it has asked for as long as the ceiling", async () => {
    fetchMock.mockImplementation(() => answer(status()));
    const { result } = renderHook(() => useRoleBrainExtractionWatch(watched));

    await act(() =>
      vi.advanceTimersByTimeAsync(pollingCeilingMilliseconds + 60_000),
    );

    expect(result.current).toEqual({ phase: "stalled" });
  });

  it("starts again when another attempt is made on the same transcript", async () => {
    fetchMock.mockImplementation(() =>
      answer(
        status({
          generation: {
            errorCode: "provider_timeout",
            jobId: id(3),
            status: "failed",
            transcriptId,
          },
        }),
      ),
    );
    const { rerender, result } = renderHook(
      (props: Watched) => useRoleBrainExtractionWatch(props),
      { initialProps: watched },
    );
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current.phase).toBe("failed");

    rerender({ ...watched, attempt: 2 });
    expect(result.current).toEqual({ phase: "extracting" });
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("stops asking when the card goes away", async () => {
    fetchMock.mockImplementation(() => answer(status()));
    const { unmount } = renderHook(() => useRoleBrainExtractionWatch(watched));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();
    await act(() => vi.advanceTimersByTimeAsync(30_000));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
