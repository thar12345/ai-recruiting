import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useHomeSection } from "./use-home-section";

describe("useHomeSection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps a loading section loading, with no timer", async () => {
    const { result } = renderHook(() => useHomeSection("loading"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(result.current.status).toBe("loading");
  });

  it("restores an errored section after the simulated latency", async () => {
    const { result } = renderHook(() => useHomeSection("error"));

    act(() => result.current.retry());
    expect(result.current.status).toBe("loading");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });

    expect(result.current.status).toBe("ready");
  });
});
