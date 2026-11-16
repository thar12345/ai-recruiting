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

import { sourcingCardsPageSize } from "@/features/roles/sourcing-cards-contract";
import type { SourcingChatCardsData } from "@/features/roles/sourcing-chat-cards-data";
import type {
  SourcingResultsPaginationView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
  SourcingResultsRunView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "@/features/roles/components/candidate-review/approve-through-dialog";
import {
  CandidateCardsComponent,
  EarlierRunCards,
  type CandidateCardsEnv,
} from "./candidate-cards-component";
import { composerInputId } from "./sourcing-composer-focus";
import {
  idsReviewRow,
  loaded,
  reviewRow,
  reviewRun,
  roleId,
  row,
  run,
  threadId,
} from "@/features/roles/components/candidate-review/results-test-fixtures";

const turnId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const env: CandidateCardsEnv = {
  actor: {
    displayName: "Synthetic Operator",
    memberId: "77777777-7777-4777-8777-777777777777",
  },
  asOfUtc: "2026-01-15",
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
    pageSize: sourcingCardsPageSize,
    rangeEnd: shown,
    rangeStart: shown === 0 ? 0 : 1,
    totalCount,
    totalPages: Math.ceil(totalCount / sourcingCardsPageSize),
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

  it("heads a banded import run by every person it brought in, near misses included", async () => {
    renderCards(
      ready(
        [1, 2].map((n) => card(n, "match")),
        [card(3, "near_miss")],
        { run: { ...checklistRun, source: "linkedin_url_import" } },
      ),
      { turnId: null },
    );
    expect(
      screen.getByRole("heading", { name: "3 imported profiles" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Near misses (1)" }),
    ).toBeVisible();
  });

  it("stores a decision on an import's card with the page it sat on, since it hangs on no turn", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderCards(
      ready([card(1, "match")], [], {
        run: { ...checklistRun, source: "linkedin_url_import" },
      }),
      { turnId: null },
    );

    await approveThroughDialog(
      within(screen.getByRole("article", { name: "Person 1" })).getByRole(
        "button",
        { name: "Approve" },
      ),
    );

    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      contextSchemaVersion: "2",
      contextTurnId: "",
      contextView: "cards",
      contextBand: "match",
      contextPage: "1",
      resultId: id(1),
    });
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
      requirementLabels: { "req-1": "SDR title" },
      review: reviewRun,
      rows: [card(101, "match"), card(102, "match")],
      run: checklistRun,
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

    it("marks the button busy and closes the other group's button as soon as it is clicked", async () => {
      fetchMock.mockReturnValue(new Promise<Response>(() => undefined));
      const firstMatches = Array.from({ length: 100 }, (_, index) =>
        card(index + 1, "match"),
      );
      const firstNear = Array.from({ length: 100 }, (_, index) =>
        card(index + 201, "near_miss"),
      );
      renderCards(
        ready(firstMatches, firstNear, {}, { matches: 102, nearMisses: 102 }),
      );
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: "Near misses (102)" }),
        );
      });
      const matchButton = screen.getByRole("button", {
        name: "Show more matches",
      });
      const nearButton = screen.getByRole("button", {
        name: "Show more near misses",
      });
      expect(matchButton).toHaveAttribute("aria-busy", "false");
      expect(nearButton).toBeEnabled();

      await act(async () => {
        fireEvent.click(matchButton);
      });

      expect(matchButton).toHaveAttribute("aria-busy", "true");
      expect(matchButton).toBeDisabled();
      expect(nearButton).toHaveAttribute("aria-busy", "false");
      expect(nearButton).toBeDisabled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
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
    [
      "a failed read",
      { reason: "read", status: "unavailable" } as SourcingChatCardsData,
    ],
  ])("says the cards are unavailable for %s", (_name, data) => {
    renderCards(data);
    expect(
      screen.getByText(
        "The candidates from this search couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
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
        // The version the row is fenced to, which the action checks.
        contextPromptVersionId: idsReviewRow.strategyVersion,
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
        contextPageSize: "25",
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

const answer = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200 });

function page(
  band: "match" | "near_miss" | "all",
  rows: readonly SourcingResultsRowView[],
  overrides: Record<string, unknown> = {},
) {
  return {
    band,
    pagination: pagination(rows.length, rows.length),
    requirementLabels: { "req-1": "SDR title" },
    review: reviewRun,
    rows,
    run: checklistRun,
    ...overrides,
  };
}

describe("Show more beside the server's own render", () => {
  function hundredMatches(start = 1) {
    return Array.from({ length: 100 }, (_, index) =>
      card(start + index, "match"),
    );
  }
  const more = () => screen.getByRole("button", { name: "Show more matches" });

  it("keeps the Outreach link, the banners and the reasons from the render that follows a decision", async () => {
    fetchMock.mockResolvedValue(
      answer(
        page("match", [card(101, "match")], {
          pagination: pagination(101, 101, 2),
          review: { ...reviewRun, readyCount: 0 },
        }),
      ),
    );
    const first = ready(
      hundredMatches(),
      [],
      {
        review: { ...reviewRun, readyCount: 0 },
      },
      { matches: 101 },
    );
    const { rerender } = renderCards(first);
    await act(async () => {
      fireEvent.click(more());
    });
    await waitFor(() => {
      expect(screen.getByText("Person 101")).toBeInTheDocument();
    });
    expect(screen.queryByRole("link", { name: /in Outreach/u })).toBeNull();

    // A decision refreshes the page: the server's reading is newer than the
    // one Show more brought, so the link it carries is the one shown.
    rerender(
      <>
        <textarea aria-label="Reply" id={composerInputId} />
        <CandidateCardsComponent
          data={
            {
              ...first,
              review: {
                ...reviewRun,
                readyCount: 2,
                roleBrainApproved: false,
                runSuperseded: false,
              },
            } as SourcingChatCardsData
          }
          env={env}
          turnId={turnId}
        />
      </>,
    );
    expect(
      await screen.findByRole("link", { name: "View 2 in Outreach" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Role Brain not approved")).toBeInTheDocument();
  });

  it("shows a person once however many pages and groups hold them", async () => {
    const duplicate = card(101, "match");
    fetchMock.mockResolvedValue(
      answer(
        page(
          "match",
          // The same person twice in one page, and one the near-miss group
          // already holds.
          [duplicate, duplicate, card(7, "match")],
          { pagination: pagination(103, 103, 2) },
        ),
      ),
    );
    renderCards(
      ready(
        hundredMatches(200),
        [card(7, "near_miss")],
        {},
        {
          matches: 103,
          nearMisses: 1,
        },
      ),
    );
    await act(async () => {
      fireEvent.click(more());
    });
    await waitFor(() => {
      expect(screen.getByText("Person 101")).toBeInTheDocument();
    });

    expect(screen.getAllByRole("heading", { name: "Person 101" })).toHaveLength(
      1,
    );
    // The near miss stays a near miss: the match page's copy of them is
    // dropped, not shown twice.
    expect(
      within(screen.getByRole("list", { name: "Matches" })).queryByRole(
        "heading",
        { name: "Person 7" },
      ),
    ).toBeNull();
  });

  it("stores the place of a row Show more added from the list as de-duplicated", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const duplicate = card(101, "match");
    fetchMock.mockResolvedValue(
      answer(
        page("match", [duplicate, duplicate, card(102, "match")], {
          pagination: pagination(102, 102, 2),
        }),
      ),
    );
    renderCards(ready(hundredMatches(), [], {}, { matches: 102 }));
    await act(async () => {
      fireEvent.click(more());
    });
    await waitFor(() => {
      expect(screen.getByText("Person 102")).toBeInTheDocument();
    });
    await approveThroughDialog(
      within(screen.getByRole("article", { name: "Person 102" })).getByRole(
        "button",
        { name: "Approve" },
      ),
    );
    // One hundred and one cards precede it, not one hundred and two.
    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      contextCardOrdinal: "102",
      contextCardsShown: "102",
      resultId: id(102),
    });
  });

  it("reads the pages Show more added again when the server renders again, and takes the newer row", async () => {
    fetchMock
      .mockResolvedValueOnce(
        answer(
          page("match", [card(101, "match")], {
            pagination: pagination(101, 101, 2),
          }),
        ),
      )
      .mockResolvedValueOnce(
        answer(
          page(
            "match",
            [
              card(101, "match", {
                review: reviewRow(id(101), {
                  decision,
                  profile: loaded(),
                  reviewable: false,
                  reviewDisposition: "approved",
                }),
              }),
            ],
            { pagination: pagination(101, 101, 2) },
          ),
        ),
      );
    const first = ready(hundredMatches(), [], {}, { matches: 101 });
    const { rerender } = renderCards(first);
    await act(async () => {
      fireEvent.click(more());
    });
    await waitFor(() => {
      expect(screen.getByText("Person 101")).toBeInTheDocument();
    });
    const person = () => screen.getByRole("article", { name: "Person 101" });
    expect(
      within(person()).getByRole("button", { name: "Approve" }),
    ).toBeInTheDocument();

    rerender(
      <>
        <textarea aria-label="Reply" id={composerInputId} />
        <CandidateCardsComponent
          data={{ ...first } as SourcingChatCardsData}
          env={env}
          turnId={turnId}
        />
      </>,
    );

    await waitFor(() => {
      expect(
        within(person()).queryByRole("button", { name: "Approve" }),
      ).toBeNull();
    });
    expect(within(person()).getByText(/Approved/u)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain("page=2");
  });

  describe("when the server renders again with pages opened", () => {
    const nearMore = () =>
      screen.getByRole("button", { name: "Show more near misses" });
    const readOf = (url: unknown) => {
      const query = new URL(String(url), "http://localhost").searchParams;
      return { band: query.get("band")!, page: Number(query.get("page")) };
    };
    /** Opens page 2 and 3 of both bands, each page one row of its own. */
    async function openPages() {
      fetchMock.mockImplementation(async (url) => {
        const { band, page: number } = readOf(url);
        const base = band === "match" ? 100 * number : 5_000 + 100 * number;
        return answer(
          page(band as "match" | "near_miss", [card(base, band as "match")], {
            pagination: pagination(300, sourcingCardsPageSize * number, number),
          }),
        );
      });
      const first = ready(
        matches6,
        near2,
        {},
        {
          matches: 300,
          nearMisses: 300,
        },
      );
      const view = renderCards(first);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: /^Near misses/u }));
      });
      for (const button of [more, more, nearMore, nearMore]) {
        await act(async () => {
          fireEvent.click(button());
        });
      }
      await waitFor(() => {
        expect(screen.getByText("Person 5300")).toBeInTheDocument();
      });
      expect(screen.getByText("Person 300")).toBeInTheDocument();
      fetchMock.mockClear();
      return { first, view };
    }

    function again(first: SourcingChatCardsData) {
      return (
        <>
          <textarea aria-label="Reply" id={composerInputId} />
          <CandidateCardsComponent
            data={{ ...first } as SourcingChatCardsData}
            env={env}
            turnId={turnId}
          />
        </>
      );
    }

    /** Holds each read until the test answers it, in the order it chooses. */
    function holdReads() {
      const started: string[] = [];
      const resolvers = new Map<string, (response: Response) => void>();
      fetchMock.mockImplementation((url) => {
        const { band, page: number } = readOf(url);
        const key = `${band}:${String(number)}`;
        started.push(key);
        return new Promise<Response>((resolve) => resolvers.set(key, resolve));
      });
      const settle = async (band: "match" | "near_miss", number: number) => {
        const base = band === "match" ? 100 * number : 5_000 + 100 * number;
        await act(async () => {
          resolvers.get(`${band}:${String(number)}`)!(
            answer(
              page(band, [card(base, band)], {
                pagination: pagination(
                  300,
                  sourcingCardsPageSize * number,
                  number,
                ),
              }),
            ),
          );
        });
      };
      return { settle, started };
    }

    it("reads the opened pages of both bands at once, three at a time", async () => {
      const { first, view } = await openPages();
      const { settle, started } = holdReads();

      view.rerender(again(first));

      // Three reads are out before any is answered; the fourth waits for one.
      await waitFor(() => {
        expect(started).toEqual(["match:2", "match:3", "near_miss:2"]);
      });
      await settle("near_miss", 2);
      await waitFor(() => {
        expect(started).toEqual([
          "match:2",
          "match:3",
          "near_miss:2",
          "near_miss:3",
        ]);
      });
    });

    it("lands the rows in page order whichever read answers first", async () => {
      const { first, view } = await openPages();
      const { settle, started } = holdReads();
      view.rerender(again(first));
      await waitFor(() => {
        expect(started).toHaveLength(3);
      });

      await settle("match", 3);
      await settle("near_miss", 2);
      await waitFor(() => {
        expect(started).toHaveLength(4);
      });
      await settle("near_miss", 3);
      await settle("match", 2);

      await waitFor(() => {
        const names = within(screen.getByRole("list", { name: "Matches" }))
          .getAllByRole("heading", { level: 3 })
          .map((heading) => heading.textContent);
        expect(names.slice(-2)).toEqual(["Person 200", "Person 300"]);
      });
      const nearNames = within(
        screen.getByRole("list", { name: "Near misses" }),
      )
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent);
      expect(nearNames.slice(-2)).toEqual(["Person 5200", "Person 5300"]);
    });

    it("keeps the rows a band had when one of its pages cannot be read, and still updates the other band", async () => {
      const { first, view } = await openPages();
      fetchMock.mockImplementation(async (url) => {
        const { band, page: number } = readOf(url);
        if (band === "match" && number === 3) {
          return new Response("{}", { status: 503 });
        }
        return answer(
          page(
            band as "match" | "near_miss",
            [
              card(
                band === "match" ? 100 * number : 6_000 + number,
                band as "match",
              ),
            ],
            {
              pagination: pagination(
                300,
                sourcingCardsPageSize * number,
                number,
              ),
            },
          ),
        );
      });

      view.rerender(again(first));

      await waitFor(() => {
        expect(screen.getByText("Person 6003")).toBeInTheDocument();
      });
      expect(screen.getByText("Person 200")).toBeInTheDocument();
      expect(screen.getByText("Person 300")).toBeInTheDocument();
    });

    it("starts no further read once it is unmounted", async () => {
      const { first, view } = await openPages();
      const { settle, started } = holdReads();
      view.rerender(again(first));
      await waitFor(() => {
        expect(started).toHaveLength(3);
      });

      view.unmount();
      await settle("match", 2);

      expect(started).toHaveLength(3);
    });

    it("reads nothing when only the poller's own figures moved and the server rendered the same data", async () => {
      const { first, view } = await openPages();

      view.rerender(
        <>
          <textarea aria-label="Reply" id={composerInputId} />
          <CandidateCardsComponent data={first} env={env} turnId={turnId} />
        </>,
      );
      await act(async () => {});

      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

describe("an earlier search's group", () => {
  const earlier = {
    runId: run.id,
    runNumber: 1,
    turnId: null,
    undecidedCount: 3,
  } as const;

  function renderEarlier(
    props: Partial<{ env: CandidateCardsEnv; turnId: string | null }> = {},
  ) {
    return renderWithIntl(
      <EarlierRunCards
        env={props.env ?? env}
        run={{ ...earlier, turnId: props.turnId ?? null }}
        turnId={props.turnId === undefined ? null : props.turnId}
      />,
    );
  }

  it("starts collapsed, naming how many are undecided, and reads nothing", () => {
    renderEarlier();
    const toggle = screen.getByRole("button", {
      name: "3 undecided from an earlier search",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("reads both bands through the cards route when opened and lets the Member decide", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    fetchMock
      .mockResolvedValueOnce(answer(page("match", [card(1, "match")])))
      .mockResolvedValueOnce(answer(page("near_miss", [card(2, "near_miss")])));
    renderEarlier({ turnId: turnId });

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "3 undecided from an earlier search",
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByRole("article", { name: "Person 1" })).toBeVisible();
    });
    const bands = fetchMock.mock.calls.map(([url]) =>
      new URL(String(url), "http://localhost").searchParams.get("band"),
    );
    expect(bands).toEqual(["match", "near_miss"]);
    await approveThroughDialog(
      within(screen.getByRole("article", { name: "Person 1" })).getByRole(
        "button",
        { name: "Approve" },
      ),
    );
    // Its status turn is where the card sat: version 3, with that turn.
    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      contextSchemaVersion: "3",
      contextTurnId: turnId,
      contextCardOrdinal: "1",
      contextPromptVersionId: idsReviewRow.strategyVersion,
    });
  });

  it("reads a run written before the checklist as one group of every row", async () => {
    fetchMock
      .mockResolvedValueOnce(
        answer(
          page("match", [], {
            run: { ...run, kind: "legacy" },
          }),
        ),
      )
      .mockResolvedValueOnce(
        answer(
          page("all", [card(1, null)], { run: { ...run, kind: "legacy" } }),
        ),
      );
    renderEarlier();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "3 undecided from an earlier search",
        }),
      );
    });

    await waitFor(() => {
      expect(screen.getByRole("article", { name: "Person 1" })).toBeVisible();
    });
    expect(
      fetchMock.mock.calls.map(([url]) =>
        new URL(String(url), "http://localhost").searchParams.get("band"),
      ),
    ).toEqual(["match", "all"]);
  });

  it("asks the route for the run's labels with its first read, and for none with the second", async () => {
    fetchMock
      .mockResolvedValueOnce(answer(page("match", [card(1, "match")])))
      .mockResolvedValueOnce(answer(page("near_miss", [])));
    renderEarlier();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "3 undecided from an earlier search",
        }),
      );
    });
    await screen.findByRole("article", { name: "Person 1" });

    expect(
      fetchMock.mock.calls.map(([url]) =>
        new URL(String(url), "http://localhost").searchParams.get("labels"),
      ),
    ).toEqual(["1", null]);
  });

  it("draws no cards when the requirements of its version cannot be read", async () => {
    fetchMock
      .mockResolvedValueOnce(
        answer(page("match", [card(1, "match")], { requirementLabels: null })),
      )
      .mockResolvedValueOnce(answer(page("near_miss", [])));
    renderEarlier();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "3 undecided from an earlier search",
        }),
      );
    });

    expect(
      await screen.findByText(
        "The candidates from this search couldn't be loaded. Reload the page to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("says so and offers another try when the read fails", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(answer(page("match", [card(1, "match")])))
      .mockResolvedValueOnce(answer(page("near_miss", [])));
    renderEarlier();

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "3 undecided from an earlier search",
        }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This earlier search's candidates couldn't be loaded. Try again.",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });

    expect(
      await screen.findByRole("article", { name: "Person 1" }),
    ).toBeVisible();
  });

  it("is not read at all where the chat around it was not given", () => {
    renderWithIntl(
      <EarlierRunCards env={undefined} run={earlier} turnId={null} />,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
