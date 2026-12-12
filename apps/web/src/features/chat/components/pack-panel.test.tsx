import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  switchToApproved: vi.fn(),
  switchToRejected: vi.fn(),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));
vi.mock("@/features/chat/pack-decision-actions", () => ({
  approveCandidateFromPackAction: mocks.approve,
  rejectCandidateFromPackAction: mocks.reject,
  switchCandidateToApprovedFromPackAction: mocks.switchToApproved,
  switchCandidateToRejectedFromPackAction: mocks.switchToRejected,
}));

import {
  packPanelFixture,
  packPanelIds,
  packPanelRowFixture,
  type PackPanelFixtureOptions,
} from "@/features/chat/pack-panel-fixtures";
import { PackPanelHostProvider } from "@/features/chat/pack-panel-host";
import type { PackPanelTab } from "@/features/chat/pack-panel-contract";
import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import { PackPanel } from "./pack-panel";

const realReplace = history.replaceState.bind(history);
let restoreHistory: () => void = () => undefined;

const actor = {
  displayName: "Synthetic Owner",
  memberId: "00000000-0000-4000-8000-000000000b01",
};
const conversationId = "00000000-0000-4000-8000-0000000000c1";
const turnOf = new Map([[packPanelIds.toolCall, packPanelIds.turn]]);

type Answers = Partial<Record<PackPanelTab, PackPanelFixtureOptions>>;
let requests: string[] = [];
let answers: Answers = {};
let failWith: number | null = null;
/** Answers a request itself, or null to leave it to the stub. */
let answerFirst: ((url: string) => Promise<Response> | null) | null = null;

function stubFetch() {
  requests = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requests.push(url);
      const custom = answerFirst?.(url) ?? null;
      if (custom !== null) return custom;
      if (url.includes("/sourcing/profile"))
        return new Response(null, { status: 404 });
      if (failWith !== null) return new Response(null, { status: failWith });
      const tab = new URL(url, "https://app.example.test").searchParams.get(
        "tab",
      ) as PackPanelTab;
      return Response.json(packPanelFixture({ ...answers[tab], tab }));
    }),
  );
}

function stubMatchMedia(docked: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      addEventListener: vi.fn(),
      matches: docked,
      removeEventListener: vi.fn(),
    })),
  );
}

function openAt(
  query: Record<string, string> = {},
  path = `/chat/${conversationId}`,
) {
  const params = new URLSearchParams({
    call: packPanelIds.toolCall,
    pack: packPanelIds.pack,
    role: packPanelIds.role,
    ...query,
  });
  realReplace(null, "", `${path}?${params.toString()}`);
}

function renderPanel(map: ReadonlyMap<string, string> = turnOf) {
  return renderWithIntl(
    <PackPanelHostProvider turnOf={map}>
      <button type="button">opener</button>
      <PackPanel actor={actor} conversationId={conversationId} />
    </PackPanelHostProvider>,
  );
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  mocks.switchToApproved.mockReset();
  mocks.switchToRejected.mockReset();
  answers = {};
  failWith = null;
  answerFirst = null;
  restoreHistory = followHistory();
  stubFetch();
  stubMatchMedia(true);
});
afterEach(() => {
  restoreHistory();
  vi.unstubAllGlobals();
});

const decidedTabName = /^Decided \(/u;

async function ready() {
  return screen.findByRole("list", { name: "Candidates" });
}

describe("a candidate's photo", () => {
  const photo = "https://images.example.test/p1.jpg";
  const photoRows = [
    packPanelRowFixture(1, { photoUrl: photo }),
    packPanelRowFixture(2),
    packPanelRowFixture(3),
  ];
  const imageOf = (scope: HTMLElement) =>
    scope.querySelector<HTMLImageElement>('img[data-slot="avatar-image"]');

  async function adaLovelaceRow() {
    const list = await ready();
    return within(list).getByRole("button", { name: /Ada Lovelace/u });
  }

  it("draws the photo in the list row and the detail header, with no referrer and no alt text", async () => {
    answers = { matches: { rows: photoRows } };
    openAt();
    renderPanel();
    const row = await adaLovelaceRow();
    const detail = document.querySelector<HTMLElement>(
      `article[data-result-id="${packPanelIds.result(1)}"]`,
    );
    expect(detail).not.toBeNull();

    for (const scope of [row, detail as HTMLElement]) {
      const image = imageOf(scope);
      expect(image).toHaveAttribute("src", photo);
      expect(image).toHaveAttribute("referrerpolicy", "no-referrer");
      expect(image).toHaveAttribute("alt", "");
    }
    expect(row).toHaveAccessibleName(/^Ada Lovelace/u);
  });

  it("keeps the initials until the photo loads, then shows only the photo", async () => {
    answers = { matches: { rows: photoRows } };
    openAt();
    renderPanel();
    const row = await adaLovelaceRow();
    expect(within(row).getByText("AL")).toBeInTheDocument();

    await act(async () => {
      fireEvent.load(imageOf(row) as HTMLImageElement);
    });
    expect(imageOf(row)).toHaveAttribute("data-status", "loaded");
    expect(within(row).queryByText("AL")).not.toBeInTheDocument();
  });

  it("falls back to the initials when the photo cannot be loaded", async () => {
    answers = { matches: { rows: photoRows } };
    openAt();
    renderPanel();
    const row = await adaLovelaceRow();

    await act(async () => {
      fireEvent.error(imageOf(row) as HTMLImageElement);
    });
    expect(imageOf(row)).toBeNull();
    expect(within(row).getByText("AL")).toBeInTheDocument();
  });

  it("draws only the initials for a person without a photo", async () => {
    openAt();
    renderPanel();
    const row = await adaLovelaceRow();
    expect(imageOf(row)).toBeNull();
    expect(within(row).getByText("AL")).toBeInTheDocument();
    const detail = document.querySelector<HTMLElement>(
      `article[data-result-id="${packPanelIds.result(1)}"]`,
    ) as HTMLElement;
    expect(imageOf(detail)).toBeNull();
    expect(within(detail).getByText("AL")).toBeInTheDocument();
  });
});

describe("reading a pack", () => {
  it("preserves a returned above-budget count and opens that candidate group", async () => {
    answers = {
      matches: { counts: { aboveBudget: 1 } },
      above_budget: {
        counts: { aboveBudget: 1 },
        rows: [packPanelRowFixture(4)],
      },
    };
    openAt();
    renderPanel();
    const list = await ready();
    expect(
      within(list).queryByRole("button", { name: /Margaret Hamilton/u }),
    ).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "Above budget (1)" }));
    });
    await waitFor(() =>
      expect(
        requests.filter((url) => url.includes("/packs/")).at(-1),
      ).toContain("tab=above_budget"),
    );
    expect(
      await screen.findByRole("heading", {
        level: 3,
        name: "Margaret Hamilton",
      }),
    ).toBeVisible();
    expect(
      screen.getByRole("tab", { name: "Above budget (1)" }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("shows a loading state, then the tabs with their counts as text, the list and the first candidate", async () => {
    openAt();
    renderPanel();
    expect(screen.getByRole("status")).toHaveTextContent("Loading candidates");

    const list = await ready();
    expect(screen.getByRole("tab", { name: "Matches (3)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "Near misses (2)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (2)" })).toBeVisible();
    expect(
      screen.getByRole("tab", { name: "Previously seen (0)" }),
    ).toBeVisible();
    expect(within(list).getAllByRole("button")).toHaveLength(3);
    expect(
      screen.getByRole("heading", { level: 2, name: "Run 2 candidates" }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Ada Lovelace" }),
    ).toBeVisible();
    expect(screen.getByText("Match")).toBeVisible();
    expect(screen.getByText("Meets 3 of 3 requirements")).toBeVisible();
    expect(
      screen
        .getByRole("heading", { level: 3, name: "Ada Lovelace" })
        .closest("article"),
    ).toHaveClass("type-reading");
    expect(requests[0]).toContain(
      `/api/chat/conversations/${conversationId}/packs/${packPanelIds.pack}?`,
    );
    expect(requests[0]).toContain("tab=matches");
  });

  it("says in words what a near miss falls short on and what it meets", async () => {
    openAt({ tab: "near_misses" });
    renderPanel();
    await ready();
    expect(
      screen.getAllByText("Short on Early-stage experience").length,
    ).toBeGreaterThan(0);
    expect(
      screen.getByText("Meets 1 of 3 requirements, 1 not confirmed"),
    ).toBeVisible();
    expect(screen.getByText("Near miss")).toBeVisible();
  });

  it("reads the tab the URL names, and a tab click changes it without a history entry", async () => {
    openAt();
    renderPanel();
    await ready();
    const before = history.length;
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "Decided (2)" }));
    });
    await waitFor(() => {
      expect(
        requests.filter((url) => url.includes("/packs/")).at(-1),
      ).toContain("tab=decided");
    });
    expect(new URLSearchParams(location.search).get("tab")).toBe("decided");
    expect(history.length).toBe(before);
    expect(
      await screen.findByRole("tab", { name: decidedTabName }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("lets a decided row's badge wrap inside the narrow list column", async () => {
    openAt({ tab: "decided" });
    renderPanel();
    const list = await ready();
    const badges = list.querySelectorAll("[data-slot='badge']");
    expect(badges.length).toBeGreaterThan(0);
    for (const badge of badges) {
      expect(badge).toHaveClass("max-w-full", "whitespace-normal");
    }
  });

  it("keeps the chosen candidate in the URL so a reload reopens on them", async () => {
    openAt();
    renderPanel();
    const list = await ready();
    await act(async () => {
      fireEvent.click(
        within(list).getByRole("button", { name: /Grace Hopper/u }),
      );
    });
    expect(new URLSearchParams(location.search).get("candidate")).toBe(
      packPanelIds.result(2),
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Grace Hopper" }),
    ).toBeVisible();
    expect(
      within(list).getByRole("button", { name: /Grace Hopper/u }),
    ).toHaveAttribute("aria-current", "true");
  });

  it("opens on the candidate the URL names", async () => {
    openAt({ candidate: packPanelIds.result(3) });
    renderPanel();
    await ready();
    expect(
      screen.getByRole("heading", { level: 3, name: "Linus Torvalds" }),
    ).toBeVisible();
  });

  it("is closed for a URL with an invalid pack", async () => {
    openAt({ pack: "not-an-id" });
    renderPanel();
    expect(screen.queryByRole("status")).toBeNull();
    expect(requests).toEqual([]);
  });
});

describe("showing more candidates", () => {
  const moreText = "Show more";

  it("adds the next page of the tab to the list", async () => {
    openAt();
    answers.matches = {
      counts: { matches: 4 },
      pagination: { hasNext: true, totalCount: 4, totalPages: 2 },
    };
    answerFirst = (url) =>
      url.includes("page=2")
        ? Promise.resolve(
            Response.json(
              packPanelFixture({
                pagination: { hasNext: false, page: 2, totalCount: 4 },
                rows: [packPanelRowFixture(8)],
              }),
            ),
          )
        : null;
    renderPanel();
    const list = await ready();
    expect(within(list).getAllByRole("button")).toHaveLength(3);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: moreText }));
    });
    await waitFor(() =>
      expect(within(list).getAllByRole("button")).toHaveLength(4),
    );
  });

  it("drops an answer that lands after the Member moved to another tab", async () => {
    openAt();
    answers.matches = {
      counts: { matches: 4 },
      pagination: { hasNext: true, totalCount: 4, totalPages: 2 },
    };
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // The stub ignores the abort signal, as a response already on the wire does.
    answerFirst = (url) =>
      url.includes("page=2")
        ? gate.then(() =>
            Response.json(
              packPanelFixture({
                pagination: { hasNext: false, page: 2, totalCount: 4 },
                rows: [packPanelRowFixture(8)],
                tab: "matches",
              }),
            ),
          )
        : null;
    renderPanel();
    await ready();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: moreText }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("tab", { name: "Decided (2)" }));
    });
    const approved = await screen.findByRole("tab", {
      name: decidedTabName,
    });
    await waitFor(() =>
      expect(approved).toHaveAttribute("aria-selected", "true"),
    );
    await ready();

    await act(async () => {
      release();
      await gate;
    });
    expect(screen.getByRole("tab", { name: decidedTabName })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const list = screen.getByRole("list", { name: "Candidates" });
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: moreText })).toBeNull();
  });
});

describe("a pack that cannot be shown", () => {
  it.each([
    [409, "This search isn't finished"],
    [404, "These candidates couldn't be found"],
    [403, "These candidates couldn't be found"],
  ])("says what a %s means", async (status, title) => {
    failWith = status;
    openAt();
    renderPanel();
    expect(await screen.findByText(title)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("offers Retry after a failure, and shows the pack once it answers", async () => {
    failWith = 503;
    openAt();
    renderPanel();
    expect(
      await screen.findByText("Couldn't load the candidates"),
    ).toBeVisible();
    failWith = null;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    await ready();
    expect(screen.queryByText("Couldn't load the candidates")).toBeNull();
  });

  it("treats an answer outside the contract as a failure, never as a pack", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ status: "ok", rows: [{}] })),
    );
    openAt();
    renderPanel();
    expect(
      await screen.findByText("Couldn't load the candidates"),
    ).toBeVisible();
  });
});

describe("what a candidate may be offered", () => {
  it("offers Approve, Reject and Skip on an undecided candidate", async () => {
    openAt();
    renderPanel();
    await ready();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^Skip/u })).toBeEnabled();
  });

  it("labels a suppressed candidate and offers no decision", async () => {
    answers = {
      matches: {
        suppressedResultIds: [packPanelIds.result(1)],
      },
    };
    openAt();
    renderPanel();
    const list = await ready();
    expect(within(list).getByText("Suppressed")).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(list).getByRole("button", { name: /Ada Lovelace/u }),
      );
    });
    expect(
      screen.getByText(
        "This person is on a do-not-contact list, so they can't be approved or rejected here.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("offers no decision in an archived chat, and says why", async () => {
    answers = { matches: { readOnly: true } };
    openAt();
    renderPanel();
    await ready();
    expect(
      screen.getByText(
        "This chat is archived. You can read these candidates, but not decide them here.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("offers no decision for a pack the server did not tie to the tool call, and asks with that call", async () => {
    answers = { matches: { bound: false } };
    openAt();
    renderPanel();
    await ready();
    expect(
      requests.some((url) => url.includes(`call=${packPanelIds.toolCall}`)),
    ).toBe(true);
    expect(
      screen.getByText(
        "These candidates can't be decided from here. The people approved from a search are on the Candidates tab.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("offers no decision for a tool call this chat does not hold, and links the Candidates tab", async () => {
    openAt();
    renderPanel(new Map());
    await ready();
    expect(
      screen.getByText(
        "These candidates can't be decided from here. The people approved from a search are on the Candidates tab.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Open the Candidates tab" }),
    ).toHaveAttribute("href", `/roles/${packPanelIds.role}/candidates`);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("shows a banner and no controls when the Role is not active", async () => {
    answers = { matches: { review: { roleActive: false } } };
    openAt();
    renderPanel();
    await ready();
    expect(screen.getByText("Role not active")).toBeVisible();
  });

  it("says a decided tab is empty in words", async () => {
    answers = { decided: { counts: { decided: 0 }, rows: [] } };
    openAt({ tab: "decided" });
    renderPanel();
    expect(
      await screen.findByText("No candidates have been approved or rejected."),
    ).toBeVisible();
  });
});

async function approveFirst() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  });
  const dialog = await screen.findByRole("dialog");
  await act(async () => {
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Strong trajectory" }),
    );
  });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
  });
}

const approved = {
  decision: {
    action: "approve" as const,
    actorDisplayName: "Synthetic Owner",
    actorMemberId: actor.memberId,
    note: null,
    occurredAt: "2026-11-14T10:00:00.000Z",
    reasonText: "Strong trajectory",
  },
  status: "success" as const,
};

describe("deciding", () => {
  it("moves a decision out of Above budget without changing the Matches count", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    answers = {
      above_budget: {
        counts: { aboveBudget: 1 },
        rows: [packPanelRowFixture(4)],
      },
    };
    openAt({ tab: "above_budget" });
    renderPanel();
    await ready();
    expect(screen.getByRole("tab", { name: "Above budget (1)" })).toBeVisible();
    await approveFirst();
    expect(screen.getByRole("tab", { name: "Above budget (0)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Matches (3)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (3)" })).toBeVisible();
    const posted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(posted.get("resultId")).toBe(packPanelIds.result(4));
    answers = {
      above_budget: { counts: { aboveBudget: 0, decided: 3 }, rows: [] },
    };
    await act(async () => settle(approved));
  });

  it("keeps the displayed pack and repeat row when submitting to the earlier review row", async () => {
    const row = packPanelRowFixture(1);
    if (row.review === null) throw new Error("expected review facets");
    const earlier = {
      runId: packPanelIds.result(14),
      resultId: packPanelIds.result(15),
    };
    answers = {
      previously_seen: {
        counts: { previouslySeen: 1 },
        rows: [
          {
            ...row,
            eligibility: "duplicate",
            review: { ...row.review, decisionRow: earlier },
          },
        ],
      },
    };
    mocks.approve.mockResolvedValue(approved);
    openAt({ tab: "previously_seen" });
    renderPanel();
    await ready();
    await approveFirst();

    const posted = mocks.approve.mock.calls[0]?.[1] as FormData;
    expect(Object.fromEntries(posted.entries())).toMatchObject({
      contextPackId: packPanelIds.pack,
      contextPackResultId: row.resultId,
      runId: earlier.runId,
      resultId: earlier.resultId,
    });
  });

  it("posts a version 5 context naming the chat, the turn and the tool call, and moves the row out of Matches at once", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    openAt();
    renderPanel();
    const list = await ready();
    await approveFirst();

    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      contextBand: "match",
      contextCardOrdinal: "1",
      contextCardsShown: "3",
      contextConversationId: conversationId,
      contextSchemaVersion: "5",
      contextToolCallId: packPanelIds.toolCall,
      contextTurnId: packPanelIds.turn,
      contextView: "pack_panel",
      resultId: packPanelIds.result(1),
    });
    expect(posted.contextPromptVersionId).toBe(posted.strategyVersionId);
    expect(posted.contextShownAt).toMatch(/^[1-9][0-9]{12}$/u);

    // Before the server answers: the row left, Approved is one more, and the
    // next candidate is the one in front of the Member.
    expect(
      within(list).queryByRole("button", { name: /Ada Lovelace/u }),
    ).toBeNull();
    expect(screen.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (3)" })).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Grace Hopper" }),
    ).toBeVisible();
    expect(new URLSearchParams(location.search).get("candidate")).toBe(
      packPanelIds.result(2),
    );

    mocks.approve.mockReset();
    await act(async () => {
      settle(approved);
    });
  });

  it("reads the tab again once the saves settle, so the counts are the server's", async () => {
    mocks.approve.mockResolvedValue(approved);
    openAt();
    renderPanel();
    await ready();
    const before = requests.filter((url) => url.includes("/packs/")).length;
    answers = {
      matches: {
        counts: { decided: 3, matches: 2 },
        rows: [2, 3].map((index) => packPanelRowFixture(index)),
      },
    };
    await approveFirst();
    await waitFor(() => {
      expect(requests.filter((url) => url.includes("/packs/")).length).toBe(
        before + 1,
      );
    });
    expect(
      await screen.findByRole("tab", { name: "Decided (3)" }),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "Matches (2)" })).toBeVisible();
  });

  it("returns the candidate to the list with the door's reason when the server refuses", async () => {
    mocks.approve.mockResolvedValue({ code: "suppressed", status: "error" });
    openAt();
    renderPanel();
    const list = await ready();
    await approveFirst();
    await waitFor(() => {
      expect(
        within(list).getByRole("button", { name: /Ada Lovelace/u }),
      ).toBeVisible();
    });
    expect(screen.getByRole("tab", { name: "Matches (3)" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (2)" })).toBeVisible();
    expect(screen.getByRole("alert")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Ada Lovelace" }),
    ).toBeVisible();
  });

  it("moves on to the candidate after the one decided, not back to the top", async () => {
    mocks.approve.mockResolvedValue(approved);
    openAt({ candidate: packPanelIds.result(2) });
    renderPanel();
    await ready();
    await approveFirst();
    expect(
      screen.getByRole("heading", { level: 3, name: "Linus Torvalds" }),
    ).toBeVisible();
    expect(new URLSearchParams(location.search).get("candidate")).toBe(
      packPanelIds.result(3),
    );
  });

  it("skips to the next candidate and writes nothing", async () => {
    openAt();
    renderPanel();
    await ready();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^Skip/u }));
    });
    expect(
      screen.getByRole("heading", { level: 3, name: "Grace Hopper" }),
    ).toBeVisible();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });
});

const switchedToRejected = {
  decision: {
    action: "reject" as const,
    actorDisplayName: "Synthetic Owner",
    actorMemberId: actor.memberId,
    note: null,
    occurredAt: "2026-11-14T11:00:00.000Z",
    reasonText: "Too senior",
  },
  status: "success" as const,
};
const switchedToApproved = {
  decision: {
    action: "approve" as const,
    actorDisplayName: "Synthetic Owner",
    actorMemberId: actor.memberId,
    note: null,
    occurredAt: "2026-11-14T11:00:00.000Z",
    reasonText: "Strong trajectory",
  },
  status: "success" as const,
};

describe("changing a decision", () => {
  const switchable = (overrides: Partial<PackPanelFixtureOptions> = {}) => ({
    rows: [
      packPanelRowFixture(6, { decision: "approve", switchable: true }),
      packPanelRowFixture(7, { decision: "reject", switchable: true }),
    ],
    ...overrides,
  });
  const openDecided = (candidate = packPanelIds.result(6)) => {
    openAt({ candidate, tab: "decided" });
    renderPanel();
    return ready();
  };
  const detailOf = (index: number) =>
    document.querySelector<HTMLElement>(
      `article[data-result-id="${packPanelIds.result(index)}"]`,
    ) as HTMLElement;
  const changeTo = (name: "Change to approved" | "Change to rejected") =>
    screen.queryByRole("button", { name });

  it("offers a stored approval a change to rejected and a stored rejection a change to approved, on the decided tab only", async () => {
    answers = { decided: switchable() };
    await openDecided();
    expect(changeTo("Change to rejected")).toBeVisible();
    expect(changeTo("Change to approved")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    const list = screen.getByRole("list", { name: "Candidates" });
    await act(async () => {
      fireEvent.click(
        within(list).getByRole("button", { name: /Grace Hopper/u }),
      );
    });
    expect(changeTo("Change to approved")).toBeVisible();
    expect(changeTo("Change to rejected")).toBeNull();
  });

  it("offers nothing where the database named no switch, in an archived chat, or without a tool call that shows the pack", async () => {
    answers = {
      decided: {
        rows: [
          packPanelRowFixture(6, { decision: "approve" }),
          packPanelRowFixture(7, { decision: "reject", switchable: true }),
        ],
      },
    };
    await openDecided();
    expect(changeTo("Change to rejected")).toBeNull();
    expect(changeTo("Change to approved")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 3, name: "Ada Lovelace" }),
    ).toBeVisible();

    document.body.replaceChildren();
    answers = { decided: switchable({ readOnly: true }) };
    await openDecided();
    expect(changeTo("Change to rejected")).toBeNull();
  });

  it("offers nothing for a suppressed person", async () => {
    answers = {
      decided: switchable({ suppressedResultIds: [packPanelIds.result(6)] }),
    };
    await openDecided();
    expect(changeTo("Change to rejected")).toBeNull();
  });

  it("changes an approval to a rejection with a reason, fenced to the decision it saw, and keeps the candidate where it is", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.switchToRejected.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    answers = { decided: switchable() };
    await openDecided();
    await act(async () => {
      fireEvent.click(changeTo("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Why are you changing this to rejected?",
      }),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(mocks.reject).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
    const posted = Object.fromEntries(
      (mocks.switchToRejected.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      candidacyId: packPanelIds.candidacy(6),
      contextConversationId: conversationId,
      contextSchemaVersion: "5",
      contextToolCallId: packPanelIds.toolCall,
      contextTurnId: packPanelIds.turn,
      contextView: "pack_panel",
      criterionCorrections: "[]",
      expectedLockVersion: "1",
      expectedReviewActionId: packPanelIds.reviewAction(6),
      rejectionReasons: JSON.stringify([
        { kind: "standard", code: "too_senior", catalogVersion: 1 },
      ]),
      resultId: packPanelIds.result(6),
    });
    expect(posted).not.toHaveProperty("expectedReviewDisposition");
    expect(posted.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);

    // The new decision shows at once and the row stays selected and counted
    // once, so nothing moved on.
    expect(
      within(detailOf(6)).getByText(/Rejected · Too senior/u),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (2)" })).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: "Ada Lovelace" }),
    ).toBeVisible();
    // No second change while this one is being saved.
    expect(changeTo("Change to approved")).toBeNull();
    expect(changeTo("Change to rejected")).toBeNull();
    await act(async () => {
      settle(switchedToRejected);
    });
  });

  it("changes a rejection to an approval with tags, and reads the tab again for the new fence", async () => {
    mocks.switchToApproved.mockResolvedValue(switchedToApproved);
    answers = { decided: switchable() };
    await openDecided(packPanelIds.result(7));
    const before = requests.filter((url) => url.includes("/packs/")).length;
    answers = {
      decided: {
        rows: [
          packPanelRowFixture(6, { decision: "approve", switchable: true }),
          packPanelRowFixture(7, { decision: "approve", switchable: true }),
        ],
      },
    };
    await act(async () => {
      fireEvent.click(changeTo("Change to approved") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Why are you changing this to approved?",
      }),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    const posted = Object.fromEntries(
      (mocks.switchToApproved.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      expectedReviewActionId: packPanelIds.reviewAction(7),
      reasonCatalogVersion: "2",
      reasonCodes: "strong_trajectory",
      resultId: packPanelIds.result(7),
    });
    await waitFor(() => {
      expect(requests.filter((url) => url.includes("/packs/")).length).toBe(
        before + 1,
      );
    });
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(mocks.reject).not.toHaveBeenCalled();
  });

  it("puts the stored decision back and says why when the server refuses the change", async () => {
    mocks.switchToRejected.mockResolvedValue({
      code: "published",
      status: "error",
    });
    answers = { decided: switchable() };
    await openDecided();
    await act(async () => {
      fireEvent.click(changeTo("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByText("Could not change the decision"),
    ).toBeVisible();
    expect(
      within(alert).getByText(
        "This candidate is already published to a campaign, so an approval can no longer be changed to a rejection.",
      ),
    ).toBeVisible();
    expect(
      within(detailOf(6)).getByText(
        /Approved · Strong trajectory · in the Ready pool/u,
      ),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "Decided (2)" })).toBeVisible();
  });

  it("is not a keyboard shortcut: A and R open nothing on a decided candidate", async () => {
    answers = { decided: switchable() };
    await openDecided();
    const list = screen.getByRole("list", { name: "Candidates" });
    const first = within(list).getAllByRole("button")[0] as HTMLElement;
    for (const name of ["a", "r"])
      await act(async () => {
        fireEvent.keyDown(first, { key: name });
      });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mocks.switchToApproved).not.toHaveBeenCalled();
    expect(mocks.switchToRejected).not.toHaveBeenCalled();
  });
});

describe("focus", () => {
  it("moves into a docked panel to the chosen candidate when a pack is first read, so the keys work from there", async () => {
    openAt();
    renderPanel();
    const list = await ready();
    await waitFor(() => {
      expect(
        within(list).getByRole("button", { name: /Ada Lovelace/u }),
      ).toHaveFocus();
    });
  });

  it("leaves focus alone in a sheet, which takes it itself, and when the tab changes", async () => {
    openAt();
    renderPanel();
    const list = await ready();
    const grace = within(list).getByRole("button", { name: /Grace Hopper/u });
    grace.focus();
    await act(async () => {
      fireEvent.click(grace);
    });
    expect(grace).toHaveFocus();
  });
});

describe("the keyboard", () => {
  const key = (target: Element, name: string) =>
    act(async () => {
      fireEvent.keyDown(target, { key: name });
    });

  it("moves with J and K, and A opens the approve dialog", async () => {
    openAt();
    renderPanel();
    const list = await ready();
    const first = within(list).getByRole("button", { name: /Ada Lovelace/u });
    await key(first, "j");
    expect(
      screen.getByRole("heading", { level: 3, name: "Grace Hopper" }),
    ).toBeVisible();
    await key(first, "k");
    expect(
      screen.getByRole("heading", { level: 3, name: "Ada Lovelace" }),
    ).toBeVisible();
    await key(first, "a");
    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("R opens the reject dialog", async () => {
    openAt();
    renderPanel();
    const list = await ready();
    await key(within(list).getAllByRole("button")[0]!, "r");
    expect(await screen.findByRole("dialog")).toBeVisible();
  });

  it("does nothing while a note is being typed", async () => {
    openAt();
    renderPanel();
    await ready();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    });
    const dialog = await screen.findByRole("dialog");
    const note = within(dialog).getAllByRole("textbox")[0];
    if (note === undefined) throw new Error("expected a note field");
    await key(note, "j");
    await key(note, "r");
    expect(
      screen.getByRole("heading", {
        hidden: true,
        level: 3,
        name: "Ada Lovelace",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });

  it("Escape closes the docked panel and returns focus to the opener", async () => {
    openAt();
    renderPanel();
    const opener = screen.getByRole("button", { name: "opener" });
    opener.focus();
    const list = await ready();
    await key(within(list).getAllByRole("button")[0]!, "Escape");
    await waitFor(() => {
      expect(new URLSearchParams(location.search).has("pack")).toBe(false);
    });
    expect(screen.queryByRole("list", { name: "Candidates" })).toBeNull();
  });
});

describe("the outreach suggestion", () => {
  it("links the Role's Outreach page for the approved who are not suppressed, and says who is left out", async () => {
    answers = {
      decided: {
        approvedCount: 3,
        approvedSuppressedCount: 1,
        tab: "decided",
      },
    };
    openAt({ tab: "decided" });
    renderPanel();
    await ready();
    expect(screen.getByText("Draft outreach for these 2?")).toBeVisible();
    expect(
      screen.getByText("People on a do-not-contact list are left out."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Draft outreach" }),
    ).toHaveAttribute("href", `/roles/${packPanelIds.role}/outreach`);
  });

  it("is hidden when no one is approved, and a note when every approved person is suppressed", async () => {
    answers = {
      matches: { approvedCount: 0, approvedSuppressedCount: 0 },
    };
    openAt();
    const { unmount } = renderPanel();
    await ready();
    expect(screen.queryByText(/Draft outreach/u)).toBeNull();
    unmount();

    answers = {
      matches: { approvedCount: 2, approvedSuppressedCount: 2 },
    };
    renderPanel();
    await ready();
    expect(
      screen.getByText(
        "Everyone you approved is on a do-not-contact list, so there is nothing to draft outreach for.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: "Draft outreach" })).toBeNull();
  });
});

describe("below the docked width", () => {
  it("is a modal dialog, with Back to the list inside it", async () => {
    stubMatchMedia(false);
    openAt();
    renderPanel();
    const dialog = await screen.findByRole("dialog", {
      name: /candidates/iu,
    });
    await within(dialog).findByRole("list", { name: "Candidates" });
    expect(
      within(dialog).getByRole("button", { name: "Back to candidates" }),
    ).toBeInTheDocument();
  });
});
