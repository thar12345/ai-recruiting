import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  threadPane: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("../triage-actions", () => ({
  loadMoreTriageInboxAction: vi.fn(),
  refreshTriageThreadAction: vi.fn(),
}));
vi.mock("../triage-linkedin-review-actions", () => ({
  resolveLinkedInReviewAction: vi.fn(),
}));
vi.mock("./thread-pane", () => ({
  ThreadPane: (props: unknown) => {
    mocks.threadPane(props);
    return <section aria-label="Synthetic thread" />;
  },
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { emptyTriageSearchQuery } from "../triage-search-params";
import { toTriageInboxView } from "../view-model";
import { TriagePage } from "./triage-page";
import type { TriagePageProps } from "./triage-page-props";

const generatedAt = "2026-09-16T10:00:00.000000+00:00";
const threadId = "c0000000-0000-4000-8000-000000000001";

function props(overrides: Partial<TriagePageProps> = {}): TriagePageProps {
  return {
    counts: {
      status: "ready",
      view: {
        actorHasAssignedRoles: false,
        counts: { interested: 2, not_interested: 0, other: 1, unmatched: 0 },
        generatedAt,
        linkedinReviewCount: 0,
        scope: "all_roles",
      },
    },
    filterOptions: { companies: [], status: "ready" },
    generatedAt,
    inbox: {
      status: "ready",
      view: toTriageInboxView(
        {
          actorHasAssignedRoles: false,
          generatedAt,
          nextCursor: null,
          outcome: "loaded",
          rows: [],
        },
        {
          cursor: null,
          includeClosed: false,
          scope: "all_roles",
          search: null,
          tab: "other",
        },
      ),
    },
    linkedInReview: null,
    linkedInReviews: null,
    query: { ...emptyTriageSearchQuery, search: "dana" },
    tab: "other",
    thread: null,
    ...overrides,
  };
}

describe("TriagePage", () => {
  beforeEach(() => {
    mocks.threadPane.mockReset();
    mocks.push.mockReset();
  });

  it("frames the page with its title, tab bar, controls and named sections", () => {
    const view = renderWithIntl(<TriagePage {...props()} />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Triage" }),
    ).toBeVisible();
    expect(
      screen.getByText("Every candidate reply, sorted so you can decide."),
    ).toBeVisible();
    const tablist = screen.getByRole("tablist", { name: "Reply categories" });
    expect(
      within(tablist).getByRole("tab", { selected: true }),
    ).toHaveTextContent("Other · 1");
    const list = screen.getByRole("region", { name: "Reply list" });
    expect(list.tagName).toBe("SECTION");
    expect(within(list).getByText("Nothing in Other.")).toBeVisible();
    // Decision 1: no landmark of its own beyond named sections.
    expect(
      view.container.querySelectorAll("main, aside, footer, nav, [role=main]"),
    ).toHaveLength(0);
    // T18's fallback shows as the chosen scope.
    expect(
      screen.getAllByRole("combobox", { name: "Roles" })[0],
    ).toHaveTextContent("All roles");
  });

  it("slots the thread pane with the list's address to go back to", () => {
    const thread = { status: "not_found" } as const;
    renderWithIntl(
      <TriagePage
        {...props({
          query: { ...emptyTriageSearchQuery, search: "dana", threadId },
          thread,
        })}
      />,
    );
    expect(mocks.threadPane).toHaveBeenCalledWith({
      listHref: "/triage?q=dana",
      thread,
      threadId,
    });
  });

  it("stacks at 768px and below: the list alone with no thread, the thread alone with one", () => {
    const listOnly = renderWithIntl(<TriagePage {...props()} />);
    const list = () =>
      listOnly.container.querySelector('[data-slot="triage-list"]');
    const thread = () =>
      listOnly.container.querySelector('[data-slot="triage-thread"]');
    expect(list()).toHaveClass("block");
    expect(thread()).toHaveClass("hidden", "split:flex");

    listOnly.rerender(
      <TriagePage
        {...props({ query: { ...emptyTriageSearchQuery, threadId } })}
      />,
    );
    expect(list()).toHaveClass("hidden", "split:block");
    expect(thread()).toHaveClass("flex");
    expect(thread()).not.toHaveClass("hidden");
  });

  it("TS51: a list change marks the list busy with six skeleton rows and drops the counts", async () => {
    // The push never settles, as a navigation still on its way.
    mocks.push.mockImplementation(() => new Promise(() => undefined));
    const view = renderWithIntl(<TriagePage {...props()} />);
    const list = screen.getByRole("region", { name: "Reply list" });
    expect(list).toHaveAttribute("aria-busy", "false");

    const [showClosed] = screen.getAllByRole("checkbox", {
      name: "Show closed",
    });
    await act(async () => {
      fireEvent.click(showClosed!);
    });
    expect(mocks.push).toHaveBeenCalledWith("/triage?q=dana&closed=1", {
      scroll: false,
    });
    expect(list).toHaveAttribute("aria-busy", "true");
    const loading = within(list).getByRole("status", {
      name: "Loading replies",
    });
    expect(loading.querySelectorAll('[data-slot="skeleton"]').length).toBe(12);
    expect(loading.children).toHaveLength(6);
    expect(within(list).getByText("Nothing in Other.")).not.toBeVisible();
    expect(view.container.querySelectorAll("[role=tab]")[2]).toHaveTextContent(
      /^Other$/u,
    );
  });

  it("TS52: a list that could not be read shows no counts, even with counts to hand", () => {
    renderWithIntl(
      <TriagePage
        {...props({
          inbox: { correlationId: "synthetic", status: "unavailable" },
        })}
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Interested",
      "Not interested",
      "Other",
      "Unmatched",
    ]);
  });

  it("TS52 and TS55: an unavailable list and counts draw names without numbers", () => {
    renderWithIntl(
      <TriagePage
        {...props({
          counts: { correlationId: "synthetic", status: "unavailable" },
          inbox: { correlationId: "synthetic", status: "unavailable" },
          query: emptyTriageSearchQuery,
          tab: "interested",
        })}
      />,
    );
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Interested",
      "Not interested",
      "Other",
      "Unmatched",
    ]);
    expect(
      screen.getByText("The reply list could not be loaded."),
    ).toBeVisible();
    expect(
      screen.getAllByRole("combobox", { name: "Roles" })[0],
    ).toHaveTextContent("My roles");
  });
});
