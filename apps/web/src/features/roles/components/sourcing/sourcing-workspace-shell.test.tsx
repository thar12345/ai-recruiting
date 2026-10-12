import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

import { SourcingWorkspaceShell } from "./sourcing-workspace-shell";

const roleId = "11111111-1111-4111-8111-111111111111";
const chatId = "22222222-2222-4222-8222-222222222222";
const runId = "33333333-3333-4333-8333-333333333333";
const candidateId = "44444444-4444-4444-8444-444444444444";
const steps = englishMessages.Product.Role.sourcing.steps;

function renderShell(
  overrides: Partial<Parameters<typeof SourcingWorkspaceShell>[0]> = {},
) {
  return renderWithIntl(
    <SourcingWorkspaceShell
      pinStep={false}
      reviewCount={0}
      roleId={roleId}
      runActive={false}
      step="setup"
      {...overrides}
    >
      <p>Active panel</p>
    </SourcingWorkspaceShell>,
  );
}

const nav = () => screen.getByRole("navigation", { name: steps.navLabel });
const setupLink = () => within(nav()).getByRole("link", { name: /Set up/u });
const reviewLink = () =>
  within(nav()).getByRole("link", { name: /Review candidates/u });

describe("SourcingWorkspaceShell", () => {
  beforeEach(() => {
    mocks.refresh.mockClear();
    mocks.search = "";
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders the active panel under a labelled step navigation", () => {
    renderShell();

    expect(screen.getByText("Active panel")).toBeVisible();
    expect(within(nav()).getAllByRole("link")).toHaveLength(2);
    expect(setupLink()).toHaveTextContent("1");
    expect(setupLink()).toHaveTextContent(steps.setup);
    expect(reviewLink()).toHaveTextContent("2");
    expect(reviewLink()).toHaveTextContent(steps.review);
  });

  it.each([
    ["setup", "page", null],
    ["review", null, "page"],
  ] as const)(
    "marks only the %s step as the current page",
    (step, setupCurrent, reviewCurrent) => {
      renderShell({ step });

      expect(setupLink().getAttribute("aria-current")).toBe(setupCurrent);
      expect(reviewLink().getAttribute("aria-current")).toBe(reviewCurrent);
    },
  );

  it("links each step with the step first and the chat and run kept", () => {
    mocks.search = `thread=${chatId}&run=${runId}&resultsBand=near_miss`;
    renderShell();

    expect(setupLink()).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=setup&thread=${chatId}&run=${runId}&resultsBand=near_miss`,
    );
    expect(reviewLink()).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=review&thread=${chatId}&run=${runId}&resultsBand=near_miss`,
    );
  });

  it("replaces the current step and drops the open candidate", () => {
    mocks.search = `step=review&thread=${chatId}&candidate=${candidateId}`;
    renderShell({ step: "review" });

    expect(setupLink()).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing?step=setup&thread=${chatId}`,
    );
  });

  it("names the count only when there is something to review", () => {
    const { unmount } = renderShell({ reviewCount: 0 });
    expect(reviewLink()).toHaveAccessibleName(/^2\s*Review candidates$/u);
    unmount();

    renderShell({ reviewCount: 3 });
    expect(reviewLink()).toHaveAccessibleName(
      /^2\s*Review candidates · 3 to review$/u,
    );
    expect(setupLink()).toHaveAccessibleName(/^1\s*Set up search$/u);
  });

  describe("polling the Role's search", () => {
    it("refreshes while a search is active, whichever step is open", () => {
      vi.useFakeTimers();
      const { unmount } = renderShell({ runActive: true, step: "setup" });
      act(() => vi.advanceTimersByTime(2_100));
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
      unmount();

      mocks.refresh.mockClear();
      renderShell({ runActive: true, step: "review" });
      act(() => vi.advanceTimersByTime(2_100));
      expect(mocks.refresh).toHaveBeenCalledTimes(1);
    });

    it("stays off the network while no search is active", () => {
      vi.useFakeTimers();
      renderShell({ runActive: false });

      act(() => vi.advanceTimersByTime(60_000));
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("gives up after ninety visible ticks", () => {
      vi.useFakeTimers();
      renderShell({ runActive: true });

      act(() => vi.advanceTimersByTime(10 * 60 * 1_000));
      expect(mocks.refresh).toHaveBeenCalledTimes(90);
    });
  });

  describe("pinning the server's default step", () => {
    it("writes the step first into the address bar without a request", () => {
      mocks.search = `thread=${chatId}&candidate=${candidateId}`;
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: true, step: "review" });

      expect(replaceState).toHaveBeenCalledOnce();
      expect(replaceState).toHaveBeenCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?step=review&thread=${chatId}&candidate=${candidateId}`,
      );
      expect(mocks.refresh).not.toHaveBeenCalled();
    });

    it("pins a bare URL", () => {
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: true, step: "setup" });

      expect(replaceState).toHaveBeenCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?step=setup`,
      );
    });

    it("leaves the address bar alone when the URL already names a step", () => {
      mocks.search = "step=setup";
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: true, step: "setup" });

      expect(replaceState).not.toHaveBeenCalled();
    });

    it("leaves the address bar alone when the URL named a step or a run", () => {
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: false, step: "review" });

      expect(replaceState).not.toHaveBeenCalled();
    });
  });
});
