import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));
import { TasksRefresher, tasksRefreshIntervalMs } from "./tasks-refresher";
let visibility: DocumentVisibilityState = "visible";
async function advance(ms = tasksRefreshIntervalMs) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
describe("TasksRefresher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.router.refresh.mockReset();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
  });
  afterEach(() => vi.useRealTimers());
  it("refreshes at twenty seconds and cleans up on unmount", async () => {
    const view = render(<TasksRefresher />);
    await advance(19_999);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    view.unmount();
    await advance();
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });
  it("pauses while hidden or mutating, then reads on visibility return", async () => {
    const view = render(<TasksRefresher />);
    visibility = "hidden";
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    visibility = "visible";
    view.rerender(
      <>
        <TasksRefresher />
        <div data-task-mutation aria-busy="true" />
      </>,
    );
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    view.rerender(<TasksRefresher />);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
  });
  it("does not overlap a server refresh still in flight", async () => {
    let finish = () => {};
    mocks.router.refresh.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<TasksRefresher />);
    await advance();
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledOnce();
    await act(async () => finish());
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });
});
