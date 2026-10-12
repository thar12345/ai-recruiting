import { act, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, type RefObject } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

import { useStepNavigationPending } from "./sourcing-step-navigation";
import { SourcingWorkspaceShell } from "./sourcing-workspace-shell";

const roleId = "11111111-1111-4111-8111-111111111111";
const chatId = "22222222-2222-4222-8222-222222222222";
const runId = "33333333-3333-4333-8333-333333333333";
const candidateId = "44444444-4444-4444-8444-444444444444";
const steps = englishMessages.Product.Role.sourcing.steps;

let stepNavigationPending: RefObject<boolean> | null = null;
function PendingProbe() {
  const pending = useStepNavigationPending();
  useEffect(() => {
    stepNavigationPending = pending;
  }, [pending]);
  return null;
}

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
      <PendingProbe />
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

  describe("a move to the other step", () => {
    // jsdom cannot follow a link; the step links are not under test here.
    const keepPage = (event: Event) => event.preventDefault();
    beforeEach(() => document.addEventListener("click", keepPage));
    afterEach(() => document.removeEventListener("click", keepPage));

    it("is pending after a plain click on the other step, until the URL changes", () => {
      renderShell({ step: "review" });
      expect(stepNavigationPending?.current).toBe(false);

      fireEvent.click(setupLink());
      expect(stepNavigationPending?.current).toBe(true);
    });

    it("is not pending after a click on the current step or a modified click", () => {
      renderShell({ step: "review" });

      fireEvent.click(reviewLink());
      fireEvent.click(setupLink(), { ctrlKey: true });
      fireEvent.click(setupLink(), { metaKey: true });
      fireEvent.click(setupLink(), { shiftKey: true });
      fireEvent.click(setupLink(), { altKey: true });
      fireEvent.click(setupLink(), { button: 1 });

      expect(stepNavigationPending?.current).toBe(false);
    });

    it("is cleared when the URL changes", () => {
      const { rerender } = renderShell({ step: "review" });
      fireEvent.click(setupLink());
      expect(stepNavigationPending?.current).toBe(true);

      mocks.search = "step=setup";
      rerender(
        <SourcingWorkspaceShell
          pinStep={false}
          reviewCount={0}
          roleId={roleId}
          runActive={false}
          step="setup"
        >
          <PendingProbe />
        </SourcingWorkspaceShell>,
      );

      expect(stepNavigationPending?.current).toBe(false);
    });
  });

  describe("pinning the server's default step", () => {
    // The pin reads the address bar, which `useSearchParams` only catches up
    // with after a write, so each case sets both.
    function setAddress(search: string) {
      mocks.search = search;
      history.replaceState(null, "", search === "" ? "/" : `/?${search}`);
    }

    afterEach(() => setAddress(""));

    it("writes the step first into the address bar without a request", () => {
      setAddress(`thread=${chatId}&candidate=${candidateId}`);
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
      setAddress("step=setup");
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: true, step: "setup" });

      expect(replaceState).not.toHaveBeenCalled();
    });

    it("adds the step to the URL the results canonicalized in the same pass", () => {
      mocks.search = `thread=${chatId}`;
      history.replaceState(null, "", `/?thread=${chatId}&resultsBand=match`);
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: true, step: "review" });

      expect(replaceState).toHaveBeenCalledWith(
        null,
        "",
        `/roles/${roleId}/sourcing?step=review&thread=${chatId}&resultsBand=match`,
      );
    });

    it("leaves the address bar alone when the URL named a step or a run", () => {
      const replaceState = vi.spyOn(history, "replaceState");
      renderShell({ pinStep: false, step: "review" });

      expect(replaceState).not.toHaveBeenCalled();
    });
  });
});
