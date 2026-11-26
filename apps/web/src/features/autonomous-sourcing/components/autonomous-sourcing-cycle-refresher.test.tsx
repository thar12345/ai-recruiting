import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));

import {
  AutonomousSourcingCycleRefresher,
  autonomousSourcingCycleRefreshIntervalMs,
} from "./autonomous-sourcing-cycle-refresher";

let visibility: DocumentVisibilityState = "visible";

async function advance(
  milliseconds = autonomousSourcingCycleRefreshIntervalMs,
) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe("AutonomousSourcingCycleRefresher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.router.refresh.mockReset();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
  });

  afterEach(() => vi.useRealTimers());

  it("asks for the page every five seconds while a cycle is active", async () => {
    render(<AutonomousSourcingCycleRefresher active />);

    await advance(autonomousSourcingCycleRefreshIntervalMs - 1);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("never refreshes when no cycle is active, and stops once the cycle ends", async () => {
    const view = render(<AutonomousSourcingCycleRefresher active={false} />);
    await advance(autonomousSourcingCycleRefreshIntervalMs * 3);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).not.toHaveBeenCalled();

    view.rerender(<AutonomousSourcingCycleRefresher active />);
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    view.rerender(<AutonomousSourcingCycleRefresher active={false} />);
    await advance(autonomousSourcingCycleRefreshIntervalMs * 3);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("pauses while the tab is hidden and reads the page when it returns", async () => {
    render(<AutonomousSourcingCycleRefresher active />);
    visibility = "hidden";
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    visibility = "visible";
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("renders nothing", () => {
    const view = render(<AutonomousSourcingCycleRefresher active />);
    expect(view.container).toBeEmptyDOMElement();
  });
});
