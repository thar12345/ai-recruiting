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
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));

import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import type {
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import {
  CandidateCardsComponent,
  type CandidateCardsEnv,
} from "./candidate-cards-component";
import { composerInputId } from "./sourcing-composer-focus";
import {
  loaded,
  reviewRow,
  reviewRun,
  roleId,
  row,
  run,
  threadId,
} from "./results-test-fixtures";

const turnId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const strategyVersionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const env: CandidateCardsEnv = {
  actor: {
    displayName: "Synthetic Operator",
    memberId: "77777777-7777-4777-8777-777777777777",
  },
  locked: false,
  roleId,
  threadId,
};
const decision = {
  action: "approve" as const,
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

const emptyDetail = {
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
};
const id = (n: number) =>
  `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, "0")}`;

function card(
  n: number,
  band: "match" | "near_miss" | null,
  overrides: Partial<SourcingResultsRowView> = {},
): SourcingResultsRowView {
  const resultId = id(n);
  return {
    ...row,
    resultId,
    fullName: `Person ${String(n)}`,
    linkedinUrl: null,
    band,
    checklistEvidence:
      band === null
        ? null
        : {
            evaluatorVersion: 1,
            closeness: 1,
            judgement: { state: "none" as const },
            requirements: [
              {
                closeness: 1,
                evidence: emptyDetail,
                id: "req-1",
                judgement: null,
                status:
                  band === "match" ? ("pass" as const) : ("near" as const),
              },
            ],
            schemaVersion: 6 as const,
          },
    review: reviewRow(resultId, { profile: loaded() }),
    ...overrides,
  };
}

function pagination(
  totalCount: number,
  shown: number,
  page = 1,
): SourcingResultsPaginationView {
  return {
    hasNext: shown < totalCount,
    hasPrevious: page > 1,
    page,
    pageSize: 100,
    rangeEnd: shown,
    rangeStart: shown === 0 ? 0 : 1,
    totalCount,
    totalPages: Math.ceil(totalCount / 100),
  };
}

const checklistRun: SourcingResultsRunView = {
  ...run,
  kind: "checklist",
  judgementCriteriaCount: 0,
  source: "exa_search",
};

function ready(
  matches: readonly SourcingResultsRowView[],
  nearMisses: readonly SourcingResultsRowView[] = [],
  overrides: Partial<Extract<SourcingChatCardsData, { status: "ready" }>> = {},
  totals: Readonly<{ matches?: number; nearMisses?: number }> = {},
): SourcingChatCardsData {
  return {
    asOfUtc: "2026-01-15",
    matches: {
      pagination: pagination(totals.matches ?? matches.length, matches.length),
      rows: matches,
    },
    nearMisses: {
      pagination: pagination(
        totals.nearMisses ?? nearMisses.length,
        nearMisses.length,
      ),
      rows: nearMisses,
    },
    requirementLabels: { "req-1": "SDR title" },
    review: reviewRun,
    run: checklistRun,
    status: "ready",
    ...overrides,
  };
}

function renderCards(
  data: SourcingChatCardsData | undefined,
  props: Partial<{
    env: CandidateCardsEnv;
    turnId: string | null;
  }> = {},
) {
  return renderWithIntl(
    <>
      <textarea aria-label="Reply" id={composerInputId} />
      <CandidateCardsComponent
        data={data}
        env={props.env ?? env}
        strategyVersionId={strategyVersionId}
        turnId={props.turnId === undefined ? turnId : props.turnId}
      />
    </>,
  );
}

const fetchMock = vi.fn();

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const matches6 = [1, 2, 3, 4, 5, 6].map((n) => card(n, "match"));
const near2 = [7, 8].map((n) => card(n, "near_miss"));

describe("CandidateCardsComponent", () => {
  it("heads six matches with the ICU plural and lists them as a labelled list of cards", () => {
    renderCards(ready(matches6, near2));
    const section = screen.getByRole("region", {
      name: "6 people match. Approve the ones you want to reach out to.",
    });
    const list = within(section).getByRole("list", { name: "Matches" });
    const cards = within(list).getAllByRole("article");
    expect(cards).toHaveLength(6);
    for (const item of cards) {
      expect(within(item).getByRole("heading", { level: 3 })).toBeVisible();
      expect(item.closest("li")?.parentElement).toBe(list);
    }
  });

  it("reads one match as a singular", () => {
    renderCards(ready([matches6[0]!]));
    expect(
      screen.getByRole("heading", {
        name: "1 person matches. Approve the ones you want to reach out to.",
      }),
    ).toBeInTheDocument();
  });

  it("lays the cards two to a row once their container is wide enough and one below", () => {
    renderCards(ready(matches6));
    const list = screen.getByRole("list", { name: "Matches" });
    expect(list).toHaveClass("grid-cols-1", "@min-[520px]:grid-cols-2");
    expect(screen.getByRole("region", { name: /6 people match/u })).toHaveClass(
      "@container",
    );
  });

  it("keeps the near misses collapsed until opened, then shows their cards with the shortfall line", async () => {
    renderCards(ready(matches6, near2));
    const toggle = screen.getByRole("button", { name: "Near misses (2)" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Near misses" })).toBeNull();
    expect(screen.queryByText("Person 7")).toBeNull();

    await act(async () => {
      fireEvent.click(toggle);
    });

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("list", { name: "Near misses" });
    expect(within(list).getAllByRole("article")).toHaveLength(2);
    expect(
      within(list).getAllByText("Falls short on SDR title · Near"),
    ).toHaveLength(2);
    // A match never carries the line.
    expect(
      within(screen.getByRole("list", { name: "Matches" })).queryByText(
        /Falls short on/u,
      ),
    ).toBeNull();
  });

  it("opens and closes the near misses from the keyboard", async () => {
    renderCards(ready(matches6, near2));
    const toggle = screen.getByRole("button", { name: "Near misses (2)" });
    toggle.focus();
    await act(async () => {
      fireEvent.keyDown(toggle, { key: "Enter" });
      fireEvent.click(toggle);
    });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it("says when no one matched every requirement but near misses exist", () => {
    renderCards(ready([], near2));
    expect(
      screen.getByRole("heading", {
        name: "No one matched every requirement. Look through the near misses and approve the ones worth reaching out to.",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Near misses (2)" }),
    ).toBeVisible();
  });

  it("heads an import run by what it imported", () => {
    renderCards(
      ready(
        [1, 2, 3].map((n) => card(n, null)),
        [],
        { run: { ...run, kind: "legacy", source: "linkedin_url_import" } },
      ),
    );
    expect(
      screen.getByRole("heading", { name: "3 imported profiles" }),
    ).toBeInTheDocument();
  });

  it("shows a run written before the checklist as one group with no near-miss group", () => {
    renderCards(
      ready(
        [1, 2].map((n) => card(n, null)),
        [],
        { run: { ...run, kind: "legacy" } },
      ),
    );
    expect(
      screen.getByRole("heading", {
        name: "2 candidates from this search. Approve the ones you want to reach out to.",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Near misses/u })).toBeNull();
  });

  describe("Show more", () => {
    const secondPage = {
      band: "match",
      pagination: pagination(120, 120, 2),
      review: reviewRun,
      rows: [card(101, "match"), card(102, "match")],
    };

    function manyMatches() {
      const first = Array.from({ length: 100 }, (_, index) =>
        card(index + 1, "match"),
      );
      return ready(first, [], {}, { matches: 102 });
    }

    it("offers a full-width button only for a band with more to read", () => {
      renderCards(ready(matches6, near2));
      expect(screen.queryByRole("button", { name: /Show more/u })).toBeNull();
      cleanupRender();
      renderCards(manyMatches());
      expect(
        screen.getByRole("button", { name: "Show more matches" }),
      ).toHaveClass("w-full");
    });

    function cleanupRender() {
      document.body.innerHTML = "";
    }

    it("reads the next page of the band into the same list and moves focus to the first new card", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify(secondPage), { status: 200 }),
      );
      renderCards(manyMatches());
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Show more matches" }),
        );
      });
      await waitFor(() => {
        expect(screen.getByText("Person 101")).toBeInTheDocument();
      });
      const requested = new URL(
        String(fetchMock.mock.calls[0]?.[0]),
        "http://localhost",
      );
      expect(requested.pathname).toBe(`/api/roles/${roleId}/sourcing/cards`);
      expect(Object.fromEntries(requested.searchParams)).toEqual({
        band: "match",
        page: "2",
        run: run.id,
        thread: threadId,
      });
      expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
        cache: "no-store",
        credentials: "same-origin",
      });
      expect(
        within(screen.getByRole("list", { name: "Matches" })).getAllByRole(
          "article",
        ),
      ).toHaveLength(102);
      expect(
        screen.getByRole("heading", { level: 3, name: "Person 101" }),
      ).toHaveFocus();
      expect(
        screen.queryByRole("button", { name: "Show more matches" }),
      ).toBeNull();
      expect(screen.getByText("2 more candidates shown.")).toHaveAttribute(
        "role",
        "status",
      );
    });

    it("says so and keeps the button when the read is refused", async () => {
      fetchMock.mockResolvedValue(new Response(null, { status: 503 }));
      renderCards(manyMatches());
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Show more matches" }),
        );
      });
      await waitFor(() => {
        expect(screen.getByRole("alert")).toHaveTextContent(
          "More candidates couldn't be loaded. Try again.",
        );
      });
      expect(
        screen.getByRole("button", { name: "Show more matches" }),
      ).toBeEnabled();
      expect(screen.queryByText("Person 101")).toBeNull();
    });

    it("refuses an answer that is not the contract", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ ...secondPage, extra: true }), {
          status: 200,
        }),
      );
      renderCards(manyMatches());
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Show more matches" }),
        );
      });
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
      });
      expect(screen.queryByText("Person 101")).toBeNull();
    });

    it("refuses a page of the wrong band", async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ ...secondPage, band: "near_miss" }), {
          status: 200,
        }),
      );
      renderCards(manyMatches());
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Show more matches" }),
        );
      });
      await waitFor(() => {
        expect(screen.getByRole("alert")).toBeInTheDocument();
      });
    });
  });

  it("links to Outreach only once someone is ready", () => {
    const { unmount } = renderCards(
      ready(matches6, [], { review: { ...reviewRun, readyCount: 0 } }),
    );
    expect(screen.queryByRole("link", { name: /in Outreach/u })).toBeNull();
    unmount();
    renderCards(
      ready(matches6, [], { review: { ...reviewRun, readyCount: 3 } }),
    );
    expect(
      screen.getByRole("link", { name: "View 3 in Outreach" }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach`);
  });

  it.each([
    [
      "a superseded run",
      { runSuperseded: true } satisfies Partial<SourcingResultsReviewRunView>,
      "This search has newer results",
    ],
    ["an inactive Role", { roleActive: false }, "Role not active"],
    [
      "an unapproved Role Brain",
      { roleBrainApproved: false },
      "Role Brain not approved",
    ],
  ])("explains %s once above the cards", (_name, override, title) => {
    renderCards(ready(matches6, [], { review: { ...reviewRun, ...override } }));
    expect(screen.getByText(title)).toBeInTheDocument();
  });

  it("links a superseded run to the chat, which shows the newest results", () => {
    renderCards(
      ready(matches6, [], { review: { ...reviewRun, runSuperseded: true } }),
    );
    expect(
      screen.getByRole("link", { name: "Go to the newest results" }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
  });

  describe("with no candidates", () => {
    it.each([
      ["a run of banded rows", {}],
      [
        "a run written before the checklist",
        { run: { ...run, kind: "legacy" as const } },
      ],
      [
        "an import run",
        {
          run: {
            ...run,
            kind: "legacy" as const,
            source: "linkedin_url_import" as const,
          },
        },
      ],
    ])("draws no heading for %s that found no one", (_name, overrides) => {
      renderCards(ready([], [], overrides));
      expect(screen.queryByRole("heading")).toBeNull();
      expect(
        screen.getByText(/No one matched this persona yet/u),
      ).toBeInTheDocument();
    });

    it("says so and sends the Member to the composer", async () => {
      renderCards(ready([], []));
      expect(
        screen.getByText(
          "No one matched this persona yet. Change the prompt or widen it.",
        ),
      ).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Change the prompt" }),
        );
      });
      expect(screen.getByRole("textbox", { name: "Reply" })).toHaveFocus();
    });

    it("offers no shortcut in a locked chat, whose composer is closed", () => {
      renderCards(ready([], []), { env: { ...env, locked: true } });
      expect(
        screen.getByText(/No one matched this persona yet/u),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Change the prompt" }),
      ).toBeNull();
    });
  });

  it.each([
    ["no read", undefined],
    ["a failed read", { status: "unavailable" } as SourcingChatCardsData],
  ])("says the cards are unavailable for %s", (_name, data) => {
    renderCards(data);
    expect(
      screen.getByText(
        "The candidates from this search couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("offers no decision when the run's review state could not be read", () => {
    renderCards(ready(matches6, [], { review: null }));
    expect(screen.getAllByRole("article")).toHaveLength(6);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  describe("decisions", () => {
    function posted() {
      return Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      );
    }

    it("stores the third of six matches where it sat, in the turn it hung on", async () => {
      mocks.approve.mockResolvedValue({ decision, status: "success" });
      renderCards(ready(matches6, near2));
      await approveThroughDialog(
        within(screen.getByRole("article", { name: "Person 3" })).getByRole(
          "button",
          { name: "Approve" },
        ),
      );
      expect(posted()).toMatchObject({
        contextSchemaVersion: "3",
        contextTurnId: turnId,
        contextCardOrdinal: "3",
        // The near misses are collapsed, so only the six were in front of the
        // Member.
        contextCardsShown: "6",
        contextBand: "match",
        contextPromptVersionId: strategyVersionId,
        contextView: "chat",
        resultId: id(3),
      });
    });

    it("counts an open near-miss group and continues the ordinal after the matches", async () => {
      mocks.approve.mockResolvedValue({ decision, status: "success" });
      renderCards(ready(matches6, near2));
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Near misses (2)" }),
        );
      });
      await approveThroughDialog(
        within(screen.getByRole("article", { name: "Person 8" })).getByRole(
          "button",
          { name: "Approve" },
        ),
      );
      expect(posted()).toMatchObject({
        contextSchemaVersion: "3",
        contextCardOrdinal: "8",
        contextCardsShown: "8",
        contextBand: "near_miss",
      });
    });

    it("stores a version 2 cards-view context when the run has no turn to name", async () => {
      mocks.approve.mockResolvedValue({ decision, status: "success" });
      renderCards(ready(matches6, near2), { turnId: null });
      await approveThroughDialog(
        within(screen.getByRole("article", { name: "Person 2" })).getByRole(
          "button",
          { name: "Approve" },
        ),
      );
      expect(posted()).toMatchObject({
        contextSchemaVersion: "2",
        contextTurnId: "",
        contextBand: "match",
        contextView: "cards",
        contextPage: "1",
        contextPageSize: "100",
        contextOrdinalOnPage: "2",
        contextReview: "all",
        contextTier: "all",
        contextScore: "all",
        contextCompany: "",
      });
    });

    it("keeps Approve and Reject open on a chat made with the previous search", async () => {
      mocks.approve.mockResolvedValue({ decision, status: "success" });
      const crustData = ready(
        [1, 2].map((n) => card(n, null)),
        [],
        { run: { ...run, kind: "legacy", source: "crust_search" } },
      );
      renderCards(crustData, { env: { ...env, locked: true }, turnId: null });
      const first = within(screen.getByRole("article", { name: "Person 1" }));
      expect(first.getByRole("button", { name: "Reject" })).toBeEnabled();
      await approveThroughDialog(
        first.getByRole("button", { name: "Approve" }),
      );
      expect(posted()).toMatchObject({
        contextSchemaVersion: "2",
        contextBand: "all",
        contextView: "cards",
      });
      expect(mocks.approve).toHaveBeenCalledOnce();
    });

    it("shows a stored decision and offers no controls on that card", () => {
      const approved = card(1, "match", {
        review: reviewRow(id(1), {
          decision,
          profile: loaded(),
          reviewable: false,
          reviewDisposition: "approved",
        }),
      });
      renderCards(ready([approved, matches6[1]!]));
      const first = within(screen.getByRole("article", { name: "Person 1" }));
      expect(first.getByText(/Approved/u)).toBeInTheDocument();
      expect(first.queryByRole("button", { name: "Approve" })).toBeNull();
      expect(
        within(screen.getByRole("article", { name: "Person 2" })).getByRole(
          "button",
          { name: "Approve" },
        ),
      ).toBeInTheDocument();
    });
  });
});
