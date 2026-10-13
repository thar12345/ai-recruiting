import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import { useSourcingRoutePoller } from "./sourcing-route-poller";

describe("useSourcingRoutePoller", () => {
  beforeEach(() => {
    refresh.mockClear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("holds no timer and no listener while inactive", () => {
    const addListener = vi.spyOn(document, "addEventListener");
    renderHook(() => useSourcingRoutePoller(false, 90));

    act(() => vi.advanceTimersByTime(10_000));
    expect(refresh).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    expect(addListener).not.toHaveBeenCalledWith(
      "visibilitychange",
      expect.anything(),
    );
  });

  it("refreshes every two seconds while active", () => {
    renderHook(() => useSourcingRoutePoller(true, 90));

    act(() => vi.advanceTimersByTime(1_999));
    expect(refresh).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(4_000));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("stops once it has spent its ticks", () => {
    renderHook(() => useSourcingRoutePoller(true, 3));

    act(() => vi.advanceTimersByTime(60_000));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it("does not spend ticks while the tab is hidden, and refreshes on becoming visible", () => {
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    renderHook(() => useSourcingRoutePoller(true, 2));

    act(() => vi.advanceTimersByTime(10 * 60 * 1_000));
    expect(refresh).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(2_000));
    expect(refresh).toHaveBeenCalledTimes(2);
    act(() => vi.advanceTimersByTime(10_000));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("clears its timer and listener when it deactivates or unmounts", () => {
    const removeListener = vi.spyOn(document, "removeEventListener");
    const { rerender, unmount } = renderHook(
      ({ active }) => useSourcingRoutePoller(active, 90),
      { initialProps: { active: true } },
    );

    rerender({ active: false });
    expect(vi.getTimerCount()).toBe(0);
    expect(removeListener).toHaveBeenCalledWith(
      "visibilitychange",
      expect.anything(),
    );
    act(() => vi.advanceTimersByTime(10_000));
    expect(refresh).not.toHaveBeenCalled();

    rerender({ active: true });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
