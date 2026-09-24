import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => mocks.router }));

import {
  SlackStateRefresher,
  slackHealthRefreshIntervalMs,
  slackPendingRefreshIntervalMs,
} from "./slack-state-refresher";

let visibility: DocumentVisibilityState = "visible";

async function advance(milliseconds = slackPendingRefreshIntervalMs) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
}

describe("SlackStateRefresher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.router.refresh.mockReset();
    visibility = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => visibility,
    );
  });

  afterEach(() => vi.useRealTimers());

  it("reads pending work after five seconds and slows down after connection", async () => {
    const view = render(
      <SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />,
    );
    await advance(slackPendingRefreshIntervalMs - 1);
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    await advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    view.rerender(
      <SlackStateRefresher intervalMs={slackHealthRefreshIntervalMs} />,
    );
    await advance(slackHealthRefreshIntervalMs - 1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });

  it("does not refresh a disabled card, including when visibility changes", async () => {
    render(<SlackStateRefresher intervalMs={null} />);
    await advance(slackHealthRefreshIntervalMs);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).not.toHaveBeenCalled();
  });

  it("pauses while hidden and reads stored state when the tab returns", async () => {
    render(<SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />);
    visibility = "hidden";
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    visibility = "visible";
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("preserves an open form and waits until its mutation settles", async () => {
    const view = render(
      <>
        <SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />
        <div role="dialog" aria-label="Connect">
          <input defaultValue="draft@example.test" />
        </div>
      </>,
    );
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    expect(view.getByRole("textbox")).toHaveValue("draft@example.test");

    view.rerender(
      <>
        <SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />
        <form data-slack-mutation="" aria-busy="true" />
      </>,
    );
    await advance();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    view.rerender(
      <>
        <SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />
        <form data-slack-mutation="" aria-busy="false" />
      </>,
    );
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores closed overlays and stops its timer and listener on unmount", async () => {
    const view = render(
      <>
        <SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />
        <div role="dialog" aria-label="Closed" data-closed="" />
      </>,
    );
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    view.unmount();
    await advance(slackHealthRefreshIntervalMs);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
  });

  it("does not overlap a refresh whose server response is still pending", async () => {
    let finish: () => void = () => undefined;
    mocks.router.refresh.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    render(<SlackStateRefresher intervalMs={slackPendingRefreshIntervalMs} />);
    await advance();
    await advance(slackHealthRefreshIntervalMs);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(mocks.router.refresh).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await advance();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(2);
  });
});
