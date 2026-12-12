import type {
  TriageInboxCursor,
  TriageInboxRow,
  TriageEmailInboxRow,
} from "@provena/application";
import type { TriageInboxTab, TriageThreadFacts } from "@provena/domain";
import { act, fireEvent, screen, within } from "@testing-library/react";
import {
  Suspense,
  startTransition,
  use,
  useLayoutEffect,
  useState,
} from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

const mocks = vi.hoisted(() => ({
  loadMoreTriageInboxAction: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));
vi.mock("../triage-actions", () => ({
  loadMoreTriageInboxAction: mocks.loadMoreTriageInboxAction,
  refreshTriageThreadAction: vi.fn(),
}));

import { IntlTestProvider, renderWithIntl } from "@/test/render-with-intl";

import {
  emptyTriageSearchQuery,
  type TriageSearchQuery,
} from "../triage-search-params";
import {
  toTriageInboxView,
  type TriageCountsView,
  type TriageRegionData,
} from "../view-model";
import { InboxList } from "./inbox-list";
import { TriageRefresher, useTriageRefresher } from "./triage-refresher";

function AutoSelectionProbe() {
  const { autoSelectedThreadId } = useTriageRefresher();
  return <output aria-label="auto-selected">{autoSelectedThreadId}</output>;
}

const generatedAt = "2026-09-16T10:00:00.000000+00:00";
const warp = "a0000000-0000-4000-8000-000000000001";
const nimbus = "a0000000-0000-4000-8000-000000000002";
const sdr = "b0000000-0000-4000-8000-000000000001";
const ml = "b0000000-0000-4000-8000-000000000002";

function facts(overrides: Partial<TriageThreadFacts> = {}): TriageThreadFacts {
  return {
    classificationJobLive: false,
    classificationState: "labelled",
    closeOutcome: null,
    currentLabel: "interested",
    currentLabelSource: "ai",
    edgeTag: null,
    handledAt: null,
    latestInboundContentAvailable: true,
    latestReplyFromDifferentAddress: false,
    providerStopPending: false,
    reopenedAt: null,
    status: "open",
    triageState: "unread",
    ...overrides,
  };
}

function row(
  id: number,
  name: string,
  overrides: Partial<TriageEmailInboxRow> = {},
): TriageEmailInboxRow {
  return {
    candidateName: name,
    companyId: warp,
    companyName: "Warp",
    conversationId: `c0000000-0000-4000-8000-${String(id).padStart(12, "0")}`,
    facts: facts(),
    lastActivityAt: "2026-09-16T08:00:00.000Z",
    latestMessageDirection: "inbound",
    channel: "email",
    receivingMailboxAddress: "sarah@warp.example",
    roleId: sdr,
    roleTitle: "Sr SDR",
    senderAddress: "candidate@example.test",
    snippet: `Snippet from ${name}`,
    subject: null,
    unread: true,
    ...overrides,
  };
}

const cursor: TriageInboxCursor = {
  companyId: warp,
  conversationId: "c0000000-0000-4000-8000-000000000002",
  groupLastActivityAt: generatedAt,
  lastInboundAt: generatedAt,
  roleId: sdr,
  unread: false,
};

function inbox(
  rows: readonly TriageInboxRow[],
  options: Readonly<{
    nextCursor?: TriageInboxCursor | null;
    search?: string | null;
    tab?: TriageInboxTab;
  }> = {},
) {
  return {
    status: "ready" as const,
    view: toTriageInboxView(
      {
        actorHasAssignedRoles: true,
        generatedAt,
        nextCursor: options.nextCursor ?? null,
        outcome: "loaded",
        rows,
      },
      {
        cursor: null,
        includeClosed: false,
        scope: "my_roles",
        search: options.search ?? null,
        tab: options.tab ?? "interested",
      },
    ),
  };
}

function counts(
  value: Partial<Record<TriageInboxTab, number>>,
  scope: "all_roles" | "my_roles" = "my_roles",
): TriageRegionData<TriageCountsView> {
  return {
    status: "ready",
    view: {
      actorHasAssignedRoles: true,
      counts: {
        interested: 0,
        not_interested: 0,
        other: 0,
        unmatched: 0,
        ...value,
      },
      generatedAt,
      linkedinReviewCount: 0,
      scope,
    },
  };
}

function renderList(
  props: Readonly<{
    counts?: TriageRegionData<TriageCountsView>;
    inbox: Parameters<typeof InboxList>[0]["inbox"];
    query?: Partial<TriageSearchQuery>;
    tab?: TriageInboxTab;
    hideEmptyState?: boolean;
  }>,
) {
  return renderWithIntl(
    <TriageRefresher>
      <InboxList
        counts={props.counts ?? counts({ interested: 2 })}
        inbox={props.inbox}
        hideEmptyState={props.hideEmptyState ?? false}
        query={{ ...emptyTriageSearchQuery, ...props.query }}
        tab={props.tab ?? "interested"}
      />
    </TriageRefresher>,
  );
}

let sideBySide = true;

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
}

describe("InboxList", () => {
  beforeEach(() => {
    sideBySide = true;
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: sideBySide })),
    );
    mocks.loadMoreTriageInboxAction.mockReset();
    mocks.refresh.mockReset();
    mocks.replace.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("draws one headed group per Company and Role, rows linking to their thread", () => {
    renderList({
      inbox: inbox([
        row(1, "Dana Fox"),
        row(2, "Marcus Webb", { unread: false }),
        row(3, "Ken Ito", {
          companyId: nimbus,
          companyName: "Nimbus Health",
          roleId: ml,
          roleTitle: "ML Engineer",
        }),
        row(4, "Orphan", {
          companyId: null,
          companyName: null,
          roleId: null,
          roleTitle: null,
        }),
      ]),
      query: { threadId: "c0000000-0000-4000-8000-000000000002" },
    });
    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Warp · Sr SDR",
      "Nimbus Health · ML Engineer",
      "Role not known",
    ]);
    expect(headings[0]).toHaveClass("sticky");
    const lists = screen.getAllByRole("list");
    expect(within(lists[0]!).getAllByRole("link")).toHaveLength(2);
    const marcus = screen.getByRole("link", { name: /Marcus Webb/u });
    expect(marcus).toHaveAttribute("aria-current", "true");
    expect(marcus).toHaveAttribute(
      "href",
      "/triage?tab=interested&thread=c0000000-0000-4000-8000-000000000002",
    );
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("TS1: selects the first group's first unread thread beside the list", () => {
    renderList({
      inbox: inbox([row(1, "Dana Fox"), row(2, "Marcus Webb")]),
      query: { scope: "all_roles" },
    });
    expect(mocks.replace).toHaveBeenCalledWith(
      "/triage?tab=interested&scope=all_roles&thread=c0000000-0000-4000-8000-000000000001",
      { scroll: false },
    );
  });

  it("TS1: records the selection as automatic until the Member presses that row", () => {
    const query = { ...emptyTriageSearchQuery, scope: "all_roles" as const };
    const view = renderWithIntl(
      <TriageRefresher>
        <InboxList
          counts={counts({ interested: 2 })}
          inbox={inbox([row(1, "Dana Fox"), row(2, "Marcus Webb")])}
          query={query}
          tab="interested"
        />
        <AutoSelectionProbe />
      </TriageRefresher>,
    );
    const probe = screen.getByRole("status", { name: "auto-selected" });
    expect(probe).toHaveTextContent("c0000000-0000-4000-8000-000000000001");

    view.rerender(
      <TriageRefresher>
        <InboxList
          counts={counts({ interested: 2 })}
          inbox={inbox([row(1, "Dana Fox"), row(2, "Marcus Webb")])}
          query={{
            ...query,
            threadId: "c0000000-0000-4000-8000-000000000001",
          }}
          tab="interested"
        />
        <AutoSelectionProbe />
      </TriageRefresher>,
    );
    const marcus = screen.getByRole("link", { name: /Marcus Webb/u });
    marcus.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(marcus);
    expect(probe).toHaveTextContent("c0000000-0000-4000-8000-000000000001");
    const dana = screen.getByRole("link", { name: /Dana Fox/u });
    dana.addEventListener("click", (event) => event.preventDefault());
    fireEvent.click(dana);
    expect(probe).toBeEmptyDOMElement();
  });

  it("TS1: marks the selection automatic by the time its thread is drawn, even from a hydrating list", async () => {
    // Next.js streams the page inside a Suspense boundary, which hydrates at
    // offscreen priority. An update made from that commit's effects is idle
    // work, and idle work waits behind the pending navigation transition, so
    // the selection must travel in the navigation's own transition.
    const selected = "c0000000-0000-4000-8000-000000000001";
    const drawnWith: (string | null)[] = [];
    let navigate: (threadId: string | null) => void = () => undefined;
    let arrive: () => void = () => undefined;

    function ThreadProbe({ threadId }: { threadId: string | null }) {
      const { autoSelectedThreadId } = useTriageRefresher();
      useLayoutEffect(() => {
        if (threadId !== null) drawnWith.push(autoSelectedThreadId);
      }, [autoSelectedThreadId, threadId]);
      return null;
    }

    function Route({ address }: { address: Promise<string | null> }) {
      const threadId = use(address);
      return (
        <TriageRefresher>
          <InboxList
            counts={counts({ interested: 1 })}
            inbox={inbox([row(1, "Dana Fox")])}
            query={{ ...emptyTriageSearchQuery, threadId }}
            tab="interested"
          />
          <ThreadProbe threadId={threadId} />
        </TriageRefresher>
      );
    }

    const landed = Object.assign(Promise.resolve(null), {
      status: "fulfilled",
      value: null,
    });
    function Router() {
      const [address, setAddress] = useState<Promise<string | null>>(landed);
      useLayoutEffect(() => {
        navigate = (threadId) =>
          setAddress(
            new Promise((resolve) => {
              arrive = () => resolve(threadId);
            }),
          );
      }, []);
      return <Route address={address} />;
    }
    mocks.replace.mockImplementation((href: string) => {
      const threadId = new URL(href, "http://triage.test").searchParams.get(
        "thread",
      );
      startTransition(() => navigate(threadId));
    });

    const page = (
      <IntlTestProvider>
        <Suspense>
          <Router />
        </Suspense>
      </IntlTestProvider>
    );
    const container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(page);
    const root = await act(async () => hydrateRoot(container, page));
    onTestFinished(() => {
      act(() => root.unmount());
      container.remove();
    });
    expect(mocks.replace).toHaveBeenCalledOnce();

    await act(async () => arrive());
    expect(drawnWith).toEqual([selected]);
  });

  it("TS1: opens nothing on a narrow screen or when the first group is all read", () => {
    sideBySide = false;
    const view = renderList({ inbox: inbox([row(1, "Dana Fox")]) });
    expect(mocks.replace).not.toHaveBeenCalled();
    view.unmount();
    sideBySide = true;
    renderList({ inbox: inbox([row(1, "Dana Fox", { unread: false })]) });
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("draws no empty Unmatched state beneath listed LinkedIn reviews", () => {
    renderList({
      counts: counts({ other: 1 }),
      inbox: inbox([], { tab: "unmatched" }),
      tab: "unmatched",
      hideEmptyState: true,
    });
    expect(screen.queryByText("Nothing to match.")).not.toBeInTheDocument();
  });
  it.each([
    [
      "interested",
      "Nothing in Interested.",
      "Replies the assistant labels Interested land here.",
    ],
    [
      "other",
      "Nothing in Other.",
      "Replies that need a human read or help getting a label land here.",
    ],
    [
      "unmatched",
      "Nothing to match.",
      "Email and LinkedIn replies Provena could not tie to a candidate land here.",
    ],
  ] as const)("TS49: an empty %s tab", (tab, title, description) => {
    renderList({
      counts: counts({ other: 1 }),
      inbox: inbox([], { tab }),
      tab,
    });
    expect(screen.getByText(title)).toBeVisible();
    expect(screen.getByText(description)).toBeVisible();
  });

  it("TS49: Not interested has a title alone", () => {
    renderList({
      counts: counts({ other: 1 }),
      inbox: inbox([], { tab: "not_interested" }),
      tab: "not_interested",
    });
    const state = document.querySelector('[data-triage-state="tab-empty"]');
    expect(state).toHaveTextContent("Nothing in Not interested.");
    expect(state?.querySelector('[data-slot="empty-description"]')).toBeNull();
  });

  it("TS50: nothing anywhere across All roles with no narrowing", () => {
    renderList({ counts: counts({}, "all_roles"), inbox: inbox([]) });
    expect(screen.getByText("No replies yet.")).toBeVisible();
  });

  it("TS50 is not drawn under My roles, a filter, or unknown counts", () => {
    const view = renderList({ counts: counts({}), inbox: inbox([]) });
    expect(screen.getByText("Nothing in Interested.")).toBeVisible();
    view.unmount();
    const filtered = renderList({
      counts: counts({}, "all_roles"),
      inbox: inbox([]),
      query: { companyId: warp },
    });
    expect(screen.getByText("Nothing in Interested.")).toBeVisible();
    filtered.unmount();
    renderList({
      counts: { correlationId: "synthetic", status: "unavailable" },
      inbox: inbox([]),
    });
    expect(screen.getByText("Nothing in Interested.")).toBeVisible();
  });

  it("TS3: no search results name the search and tab, with Clear search", () => {
    renderList({
      inbox: inbox([], { search: "zhang" }),
      query: { search: "zhang", tab: "interested" },
    });
    expect(
      screen.getByText("No threads match “zhang” in Interested."),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Clear search" })).toHaveAttribute(
      "href",
      "/triage?tab=interested",
    );
  });

  it("TS52: an unavailable list says so and Try again refreshes", async () => {
    renderList({
      inbox: { correlationId: "synthetic", status: "unavailable" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The reply list could not be loaded.",
    );
    await click(screen.getByRole("button", { name: "Try again" }));
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it("draws a refused list read as the tab's empty state", () => {
    renderList({ inbox: { status: "not_found" }, tab: "other" });
    expect(screen.getByText("Nothing in Other.")).toBeVisible();
  });

  it("TS11: Show more appends the next page, regrouped and deduplicated", async () => {
    mocks.loadMoreTriageInboxAction.mockResolvedValue({
      status: "ready",
      view: {
        ...inbox([
          row(2, "Duplicate of page one"),
          row(3, "Priya Shah", { unread: false }),
          row(4, "Ken Ito", {
            companyId: nimbus,
            companyName: "Nimbus Health",
            roleId: ml,
            roleTitle: "ML Engineer",
          }),
        ]).view,
        nextCursor: null,
      },
    });
    renderList({
      inbox: inbox([row(1, "Dana Fox"), row(2, "Marcus Webb")], {
        nextCursor: cursor,
      }),
      query: {
        companyId: warp,
        threadId: "c0000000-0000-4000-8000-000000000001",
      },
    });
    await click(screen.getByRole("button", { name: "Show more" }));
    expect(mocks.loadMoreTriageInboxAction).toHaveBeenCalledWith({
      companyId: warp,
      cursor,
      includeClosed: false,
      roleId: null,
      scope: "my_roles",
      search: null,
      tab: "interested",
    });
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Warp · Sr SDR", "Nimbus Health · ML Engineer"]);
    expect(screen.getByRole("link", { name: /Marcus Webb/u })).toBeVisible();
    expect(screen.queryByText("Duplicate of page one")).toBeNull();
    expect(screen.getByRole("link", { name: /Priya Shah/u })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("TS11: a failed Show more says so and keeps the button to try again", async () => {
    mocks.loadMoreTriageInboxAction
      .mockResolvedValueOnce({
        correlationId: "synthetic",
        status: "unavailable",
      })
      .mockRejectedValueOnce(new Error("synthetic"));
    renderList({
      inbox: inbox([row(1, "Dana Fox", { unread: false })], {
        nextCursor: cursor,
      }),
    });
    await click(screen.getByRole("button", { name: "Show more" }));
    expect(screen.getByText("More replies could not be loaded.")).toBeVisible();
    await click(screen.getByRole("button", { name: "Show more" }));
    expect(mocks.loadMoreTriageInboxAction).toHaveBeenCalledTimes(2);
    expect(mocks.loadMoreTriageInboxAction.mock.calls[1]?.[0]).toMatchObject({
      cursor,
    });
    expect(screen.getByText("More replies could not be loaded.")).toBeVisible();
  });

  it("keeps later pages and focus through a refresh of page one", async () => {
    mocks.loadMoreTriageInboxAction.mockResolvedValue({
      status: "ready",
      view: { ...inbox([row(3, "Priya Shah")]).view, nextCursor: null },
    });
    const query = { ...emptyTriageSearchQuery, threadId: "x" };
    const view = renderWithIntl(
      <TriageRefresher>
        <InboxList
          counts={counts({ interested: 3 })}
          inbox={inbox([row(1, "Dana Fox")], { nextCursor: cursor })}
          query={query}
          tab="interested"
        />
      </TriageRefresher>,
    );
    await click(screen.getByRole("button", { name: "Show more" }));
    const priya = screen.getByRole("link", { name: /Priya Shah/u });
    act(() => priya.focus());
    view.rerender(
      <TriageRefresher>
        <InboxList
          counts={counts({ interested: 3 })}
          inbox={inbox([row(5, "New reply"), row(1, "Dana Fox")])}
          query={query}
          tab="interested"
        />
      </TriageRefresher>,
    );
    expect(screen.getByRole("link", { name: /New reply/u })).toBeVisible();
    expect(screen.getByRole("link", { name: /Priya Shah/u })).toHaveFocus();
  });
});
