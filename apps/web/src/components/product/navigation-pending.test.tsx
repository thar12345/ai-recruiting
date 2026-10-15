import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ pending: false, search: "" }));

vi.mock("next/link", () => ({
  useLinkStatus: () => ({ pending: mocks.pending }),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

import {
  LinkPendingHint,
  NavigationPendingStatus,
  useOptimisticNavigationTarget,
} from "./navigation-pending";

const common = englishMessages.Product.Common;

function Target({ current }: Readonly<{ current: string }>) {
  const [shown, choose] = useOptimisticNavigationTarget(current);
  return (
    <>
      <p data-testid="shown">{shown}</p>
      <button onClick={() => choose("review")} type="button">
        choose review
      </button>
      <button onClick={() => choose("setup")} type="button">
        choose setup
      </button>
    </>
  );
}

describe("LinkPendingHint", () => {
  beforeEach(() => {
    mocks.pending = false;
  });

  it("is always laid out, hidden from assistive technology and idle by default", () => {
    const { container } = render(<LinkPendingHint />);
    const hint = container.querySelector('[data-slot="link-pending-hint"]');

    expect(hint).toHaveAttribute("aria-hidden", "true");
    expect(hint).toHaveAttribute("data-pending", "false");
    expect(hint).toHaveClass("invisible");
    expect(hint).not.toHaveClass("animate-pulse");
  });

  it("shows and pulses while its link is pending, and stills for reduced motion", () => {
    mocks.pending = true;
    const { container } = render(<LinkPendingHint />);
    const hint = container.querySelector('[data-slot="link-pending-hint"]');

    expect(hint).toHaveAttribute("data-pending", "true");
    expect(hint).not.toHaveClass("invisible");
    expect(hint).toHaveClass("animate-pulse", "motion-reduce:animate-none");
  });
});

describe("NavigationPendingStatus", () => {
  it("keeps an empty status region mounted while nothing is pending", () => {
    renderWithIntl(<NavigationPendingStatus target={null} />);

    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("names the target while a move is pending", () => {
    const { rerender } = renderWithIntl(
      <NavigationPendingStatus target={null} />,
    );
    const region = screen.getByRole("status");
    rerender(<NavigationPendingStatus target="Sourcing" />);

    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(
      common.opening.replace("{target}", "Sourcing"),
    );
  });
});

describe("useOptimisticNavigationTarget", () => {
  beforeEach(() => {
    mocks.search = "";
  });

  it("shows the server's value until a choice is made", () => {
    render(<Target current="setup" />);

    expect(screen.getByTestId("shown")).toHaveTextContent("setup");
  });

  it("shows the chosen value at once and keeps it while the server still renders the old one", () => {
    const { rerender } = render(<Target current="setup" />);
    fireEvent.click(screen.getByText("choose review"));
    expect(screen.getByTestId("shown")).toHaveTextContent("review");

    rerender(<Target current="setup" />);
    expect(screen.getByTestId("shown")).toHaveTextContent("review");
  });

  it("follows the server once its value changes, and does not revive the choice later", () => {
    const { rerender } = render(<Target current="setup" />);
    fireEvent.click(screen.getByText("choose review"));

    rerender(<Target current="review" />);
    expect(screen.getByTestId("shown")).toHaveTextContent("review");

    rerender(<Target current="setup" />);
    expect(screen.getByTestId("shown")).toHaveTextContent("setup");
  });

  it("drops the choice when the URL's query changes under the same server value", () => {
    const { rerender } = render(<Target current="setup" />);
    fireEvent.click(screen.getByText("choose review"));
    expect(screen.getByTestId("shown")).toHaveTextContent("review");

    mocks.search = "run=1";
    act(() => rerender(<Target current="setup" />));
    expect(screen.getByTestId("shown")).toHaveTextContent("setup");
  });

  it("lets a second choice replace the first", () => {
    render(<Target current="setup" />);
    fireEvent.click(screen.getByText("choose review"));
    fireEvent.click(screen.getByText("choose setup"));

    expect(screen.getByTestId("shown")).toHaveTextContent("setup");
  });
});
