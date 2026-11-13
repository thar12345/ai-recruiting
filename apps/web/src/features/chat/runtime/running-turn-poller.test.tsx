import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import {
  RunningTurnPoller,
  runningTurnPollMilliseconds,
} from "./running-turn-poller";

describe("RunningTurnPoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes every two seconds while a saved turn is running", () => {
    render(<RunningTurnPoller active />);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(runningTurnPollMilliseconds);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(runningTurnPollMilliseconds * 2);
    expect(refresh).toHaveBeenCalledTimes(3);
    expect(runningTurnPollMilliseconds).toBe(2_000);
  });

  it("does nothing when no turn is running", () => {
    render(<RunningTurnPoller active={false} />);
    vi.advanceTimersByTime(runningTurnPollMilliseconds * 5);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("stops as soon as the turn settles and when the page goes away", () => {
    const view = render(<RunningTurnPoller active />);
    vi.advanceTimersByTime(runningTurnPollMilliseconds);
    view.rerender(<RunningTurnPoller active={false} />);
    vi.advanceTimersByTime(runningTurnPollMilliseconds * 5);
    expect(refresh).toHaveBeenCalledTimes(1);

    view.rerender(<RunningTurnPoller active />);
    view.unmount();
    vi.advanceTimersByTime(runningTurnPollMilliseconds * 5);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
