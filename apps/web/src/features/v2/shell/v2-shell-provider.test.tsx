import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { useV2Shell, V2ShellProvider } from "./v2-shell-provider";

function Probe() {
  const { heldReplyCount, setHeldReplyCount, showToast } = useV2Shell();

  return (
    <>
      <p data-testid="count">{heldReplyCount}</p>
      <button type="button" onClick={() => setHeldReplyCount(5)}>
        set five
      </button>
      <button type="button" onClick={() => showToast("Saved the sample")}>
        toast
      </button>
      <button type="button" onClick={() => showToast("Saved again")}>
        toast again
      </button>
    </>
  );
}

function renderProvider() {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={2}>
      <Probe />
    </V2ShellProvider>,
  );
}

describe("V2ShellProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("seeds the held-reply count and updates it without a reload", () => {
    renderProvider();

    expect(screen.getByTestId("count")).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: "set five" }));
    expect(screen.getByTestId("count")).toHaveTextContent("5");
  });

  it("announces a toast and closes it by itself after five seconds", () => {
    renderProvider();
    fireEvent.click(screen.getByRole("button", { name: "toast" }));

    expect(screen.getByRole("status")).toHaveTextContent("Saved the sample");

    act(() => {
      vi.advanceTimersByTime(4999);
    });
    expect(screen.getByRole("status")).toHaveTextContent("Saved the sample");

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("status")).not.toHaveTextContent(
      "Saved the sample",
    );
  });

  it("restarts the five seconds when a second toast replaces the first", () => {
    renderProvider();
    fireEvent.click(screen.getByRole("button", { name: "toast" }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.click(screen.getByRole("button", { name: "toast again" }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });

    expect(screen.getByRole("status")).toHaveTextContent("Saved again");
  });

  it("closes a toast with Dismiss", () => {
    renderProvider();
    fireEvent.click(screen.getByRole("button", { name: "toast" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: englishMessages.V2.Shell.toast.dismiss,
      }),
    );

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("fails fast when the hook is used outside the provider", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(() => renderWithIntl(<Probe />)).toThrow(/V2ShellProvider/u);
    error.mockRestore();
  });
});
