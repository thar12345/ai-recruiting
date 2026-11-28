import { act, screen } from "@testing-library/react";
import type { Route } from "next";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ push: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock("../triage-actions", () => ({ refreshTriageThreadAction: vi.fn() }));

import { Tabs } from "@/components/ui/tabs";
import { renderWithIntl } from "@/test/render-with-intl";

import { emptyTriageSearchQuery } from "../triage-search-params";
import { toTriageTabs, type TriageCountsView } from "../view-model";
import { InboxTabs } from "./inbox-tabs";
import { TriageRefresher, useTriageRefresher } from "./triage-refresher";

function withRefresher(children: ReactNode) {
  return <TriageRefresher>{children}</TriageRefresher>;
}

const readyCounts = {
  status: "ready",
  view: {
    actorHasAssignedRoles: true,
    counts: { interested: 2, not_interested: 1, other: 0, unmatched: 1 },
    generatedAt: "2026-09-16T10:00:00.000000+00:00",
    linkedinReviewCount: 0,
    scope: "my_roles",
  },
} as const satisfies { status: "ready"; view: TriageCountsView };

describe("InboxTabs", () => {
  beforeEach(() => {
    mocks.push.mockReset();
  });

  it("names pending LinkedIn reviews beside the Unmatched count, never inside it", () => {
    const withReviews = (unmatched: number, reviews: number) =>
      toTriageTabs({
        status: "ready",
        view: {
          ...readyCounts.view,
          counts: { ...readyCounts.view.counts, unmatched },
          linkedinReviewCount: reviews,
        },
      });
    const { unmount } = renderWithIntl(
      withRefresher(
        <Tabs value="unmatched">
          <InboxTabs query={emptyTriageSearchQuery} tabs={withReviews(1, 2)} />
        </Tabs>,
      ),
    );
    expect(screen.getAllByRole("tab").at(-1)).toHaveTextContent(
      "Unmatched · 1 · 2 LinkedIn to review",
    );
    unmount();
    renderWithIntl(
      withRefresher(
        <Tabs value="unmatched">
          <InboxTabs query={emptyTriageSearchQuery} tabs={withReviews(0, 3)} />
        </Tabs>,
      ),
    );
    expect(screen.getAllByRole("tab").at(-1)).toHaveTextContent(
      "Unmatched · 3 LinkedIn to review",
    );
  });

  it("names four tabs in order with counts, zero drawing the name alone", () => {
    renderWithIntl(
      withRefresher(
        <Tabs value="interested">
          <InboxTabs
            query={{
              ...emptyTriageSearchQuery,
              search: "dana",
              threadId: "c0000000-0000-4000-8000-000000000001",
            }}
            tabs={toTriageTabs(readyCounts)}
          />
        </Tabs>,
      ),
    );
    expect(
      screen.getByRole("tablist", { name: "Reply categories" }),
    ).toBeVisible();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "Interested · 2",
      "Not interested · 1",
      "Other",
      "Unmatched · 1",
    ]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute(
      "href",
      "/triage?tab=not_interested&q=dana&thread=c0000000-0000-4000-8000-000000000001",
    );
    expect(tabs[3]).toHaveClass("ml-4");
  });

  it.each([
    ["loading (TS51)", null],
    [
      "unavailable (TS55)",
      { correlationId: "synthetic", status: "unavailable" },
    ],
  ] as const)(
    "draws names without numbers while counts are %s",
    (_, counts) => {
      renderWithIntl(
        withRefresher(
          <Tabs value="other">
            <InboxTabs
              query={emptyTriageSearchQuery}
              tabs={toTriageTabs(counts)}
            />
          </Tabs>,
        ),
      );
      expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
        "Interested",
        "Not interested",
        "Other",
        "Unmatched",
      ]);
    },
  );

  it("TS51: while a list change is on its way the tabs draw no counts", async () => {
    // The push never settles, as a navigation still on its way.
    mocks.push.mockImplementation(() => new Promise(() => undefined));
    let navigateList: ((href: Route) => void) | null = null;
    function Probe() {
      navigateList = useTriageRefresher().navigateList;
      return null;
    }
    renderWithIntl(
      withRefresher(
        <Tabs value="interested">
          <Probe />
          <InboxTabs
            query={emptyTriageSearchQuery}
            tabs={toTriageTabs(readyCounts)}
          />
        </Tabs>,
      ),
    );
    expect(screen.getByRole("tab", { name: "Interested · 2" })).toBeVisible();
    await act(async () => {
      navigateList?.("/triage?tab=not_interested");
    });
    expect(mocks.push).toHaveBeenCalledWith("/triage?tab=not_interested", {
      scroll: false,
    });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Interested",
      "Not interested",
      "Other",
      "Unmatched",
    ]);
  });
});
