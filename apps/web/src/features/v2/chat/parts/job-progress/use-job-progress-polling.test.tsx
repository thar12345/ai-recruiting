import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  jobProgressFailedSample,
  jobProgressRunningSample,
} from "@/features/v2/sample-data/chat/job-progress";

import {
  jobProgressPollMs,
  useJobProgressPolling,
} from "./use-job-progress-polling";

describe("useJobProgressPolling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the card itself first, then one scripted poll per interval", () => {
    const { result } = renderHook(() =>
      useJobProgressPolling(jobProgressRunningSample),
    );

    expect(result.current).toBe(jobProgressRunningSample);

    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs - 1);
    });
    expect(result.current).toBe(jobProgressRunningSample);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.status).toBe("running");
    expect(result.current).not.toBe(jobProgressRunningSample);

    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs);
    });
    expect(result.current.status).toBe("completed");
  });

  it("stops polling on the terminal frame", () => {
    renderHook(() => useJobProgressPolling(jobProgressRunningSample));

    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs);
    });
    act(() => {
      vi.advanceTimersByTime(jobProgressPollMs);
    });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("never polls a job that has already failed", () => {
    const { result } = renderHook(() =>
      useJobProgressPolling(jobProgressFailedSample),
    );

    expect(vi.getTimerCount()).toBe(0);
    expect(result.current).toBe(jobProgressFailedSample);
  });
});
