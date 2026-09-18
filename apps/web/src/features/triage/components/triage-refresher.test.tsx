import { act, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  refreshTriageThreadAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("../triage-actions", () => ({
  refreshTriageThreadAction: mocks.refreshTriageThreadAction,
}));

import type { TriageRefresherContextValue } from "./triage-page-props";
import {
  TriageRefresher,
  triageRefreshIntervalMs,
  useTriageRefresher,
} from "./triage-refresher";

let visibility: DocumentVisibilityState = "visible";
let context: TriageRefresherContextValue | null = null;

function Probe() {
  const value = useTriageRefresher();
  useEffect(() => {
    context = value;
  });
  return null;
}

function renderRefresher(extra: React.ReactNode = null) {
  return render(
    <TriageRefresher>
      <Probe />
      {extra}
    </TriageRefresher>,
  );
}

async function advance() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(triageRefreshIntervalMs);
  });
}

describe("TriageRefresher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
    mocks.refresh.mockReset();
    mocks.refreshTriageThreadAction.mockReset().mockResolvedValue({
      status: "not_found",
    });
    context = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes the route every twenty seconds while nothing pauses it", async () => {
    renderRefresher();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(triageRefreshIntervalMs - 1);
    });
    expect(mocks.refresh).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.refreshTriageThreadAction).not.toHaveBeenCalled();
    expect(context?.paused).toBe(false);
  });

  it("does nothing while the tab is hidden and polls at once on return", async () => {
    renderRefresher();
    visibility = "hidden";
    await advance();
    expect(mocks.refresh).not.toHaveBeenCalled();
    visibility = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("pauses the list while a dialog is open and polls only the registered thread", async () => {
    const onData = vi.fn();
    const data = { status: "unavailable", correlationId: "synthetic" };
    mocks.refreshTriageThreadAction.mockResolvedValue(data);
    renderRefresher(<div role="dialog" aria-label="Synthetic overlay" />);
    act(() => {
      context?.registerThreadPoll("thread-1", onData);
    });
    await advance();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.refreshTriageThreadAction).toHaveBeenCalledWith("thread-1");
    expect(onData).toHaveBeenCalledWith(data);
    expect(context?.paused).toBe(true);
  });

  it("pauses for a dirty input and for a pending mutation", async () => {
    const view = renderRefresher(<input data-triage-dirty="true" />);
    await advance();
    expect(mocks.refresh).not.toHaveBeenCalled();

    view.rerender(
      <TriageRefresher>
        <Probe />
        <button type="button" data-triage-mutation="" aria-busy="true" />
      </TriageRefresher>,
    );
    await advance();
    expect(mocks.refresh).not.toHaveBeenCalled();

    view.rerender(
      <TriageRefresher>
        <Probe />
        <button type="button" data-triage-mutation="" aria-busy="false" />
      </TriageRefresher>,
    );
    await advance();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not poll a thread whose registration was withdrawn, nor deliver late data to it", async () => {
    const onData = vi.fn();
    let resolvePoll: (value: unknown) => void = () => undefined;
    mocks.refreshTriageThreadAction.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePoll = resolve;
        }),
    );
    renderRefresher(<div role="dialog" aria-label="Synthetic overlay" />);
    let unregister: () => void = () => undefined;
    act(() => {
      unregister =
        context?.registerThreadPoll("thread-1", onData) ?? unregister;
    });
    await advance();
    act(() => unregister());
    await act(async () => {
      resolvePoll({ status: "not_found" });
      await Promise.resolve();
    });
    expect(onData).not.toHaveBeenCalled();
    await advance();
    expect(mocks.refreshTriageThreadAction).toHaveBeenCalledTimes(1);
  });

  it("refreshes on demand for Reload and Try again", () => {
    renderRefresher();
    act(() => context?.refreshNow());
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("requires its page owner", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/requires its page owner/u);
  });
});
