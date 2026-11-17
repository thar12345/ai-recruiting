import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { candidatePipelineStates } from "@provena/domain";

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));

import englishMessages from "../../../../messages/en.json";
import { IntlTestProvider, renderWithIntl } from "@/test/render-with-intl";
import type { RoleCandidatesData } from "@/features/roles/role-candidates-data";
import type {
  CandidateRowView,
  RoleCandidatesView,
} from "@/features/roles/role-candidates-view-model";
import type { SourcingReviewFacetsProfile } from "@provena/application";

import type { CandidateDetailResponse } from "@/features/roles/candidate-detail-contract";

/** What the route sends, before the browser parses it. */
type DetailBody = Omit<CandidateDetailResponse, "profile"> &
  Readonly<{ profile: SourcingReviewFacetsProfile | null }>;
import { riverProfile } from "@/features/roles/components/candidate-review/results-test-fixtures";
import { CandidatesTable } from "./candidates-table";
import { CandidatesScreen, CandidatesTableSkeleton } from "./candidates-screen";

const copy = englishMessages.Product.Role.candidates;
const roleId = "11111111-1111-4111-8111-111111111111";

function row(
  index: number,
  overrides: Partial<CandidateRowView> = {},
): CandidateRowView {
  return {
    candidacyId: `00000000-0000-4000-8000-00000000000${index}`,
    currentCompanyName: "Northwind",
    currentTitle: "Staff Engineer",
    foundBy: { kind: "none" },
    fullName: `Candidate ${index}`,
    linkedinOnly: false,
    score: 87.5,
    state: "cpl_approved",
    tier: 1,
    ...overrides,
  };
}

function view(overrides: Partial<RoleCandidatesView> = {}): RoleCandidatesView {
  const stateCounts = {
    ...Object.fromEntries(candidatePipelineStates.map((state) => [state, 0])),
    cpl_approved: 32,
    hired: 2,
    surfaced: 87,
  } as unknown as RoleCandidatesView["stateCounts"];
  return {
    activeState: null,
    filteredTotal: 213,
    page: 1,
    pageCount: 5,
    roleId,
    rows: [row(1)],
    stateCounts,
    total: 213,
    ...overrides,
  };
}

function ready(overrides: Partial<RoleCandidatesView> = {}) {
  return { status: "ready", view: view(overrides) } as const;
}

function tableElement(
  data: Exclude<RoleCandidatesData, { status: "not_found" }>,
  initialCandidacyId: string | null = null,
  linkFoundBy = true,
) {
  return (
    <CandidatesTable
      data={data}
      initialCandidacyId={initialCandidacyId}
      linkFoundBy={linkFoundBy}
      roleId={roleId}
    />
  );
}

function renderTable(
  data: Exclude<RoleCandidatesData, { status: "not_found" }>,
  initialCandidacyId: string | null = null,
  linkFoundBy = true,
) {
  return renderWithIntl(tableElement(data, initialCandidacyId, linkFoundBy));
}

describe("CandidatesTable", () => {
  beforeEach(() => {
    mocks.push.mockReset();
  });

  it("lists each candidate with company and title, tier and score, and state", () => {
    renderTable(
      ready({
        rows: [
          row(1),
          row(2, {
            currentCompanyName: "Contoso",
            currentTitle: null,
            score: 12.3456,
            state: "in_sequence",
            tier: 3,
          }),
        ],
      }),
    );

    const table = screen.getByRole("table");
    const first = within(table).getByRole("row", { name: /Candidate 1/u });
    expect(within(first).getByText("Northwind · Staff Engineer")).toBeVisible();
    expect(within(first).getByText("87.5 · Tier 1")).toBeVisible();
    expect(within(first).getByText(copy.states.cplApproved)).toBeVisible();
    const second = within(table).getByRole("row", { name: /Candidate 2/u });
    expect(within(second).getByText("Contoso")).toBeVisible();
    expect(within(second).getByText("12.346 · Tier 3")).toBeVisible();
    expect(within(second).getByText(copy.states.inSequence)).toBeVisible();
  });

  it("draws a Found by column between Company and role and Tier", () => {
    renderTable(ready());

    expect(
      within(screen.getByRole("table"))
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([
      copy.table.columns.candidate,
      copy.table.columns.companyRole,
      copy.foundBy.column,
      copy.table.columns.tier,
      copy.table.columns.state,
    ]);
  });

  it("links a candidate to the chat that found them, and words the rest", () => {
    const threadId = "22222222-2222-4222-8222-222222222222";
    renderTable(
      ready({
        rows: [
          row(1, {
            foundBy: { kind: "chat", threadId, title: "SDRs from competitors" },
          }),
          row(2, { foundBy: { kind: "chat", threadId, title: null } }),
          row(3, { foundBy: { kind: "import" } }),
          row(4),
        ],
      }),
    );

    const table = screen.getByRole("table");
    const first = within(table).getByRole("row", { name: /Candidate 1/u });
    expect(
      within(first).getByRole("link", { name: "SDRs from competitors" }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
    const second = within(table).getByRole("row", { name: /Candidate 2/u });
    expect(
      within(second).getByRole("link", {
        name: englishMessages.Product.Role.sourcing.threads.untitled,
      }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
    const third = within(table).getByRole("row", { name: /Candidate 3/u });
    expect(within(third).getByText(copy.foundBy.import)).toBeVisible();
    expect(within(third).queryByRole("link")).toBeNull();
    const fourth = within(table).getByRole("row", { name: /Candidate 4/u });
    expect(within(fourth).getByText(copy.foundBy.none)).toBeVisible();
    expect(within(fourth).queryByRole("link")).toBeNull();
  });

  it("names the chat that found a candidate as text, with no link, when found-by is not linked", () => {
    const threadId = "22222222-2222-4222-8222-222222222222";
    renderTable(
      ready({
        rows: [
          row(1, {
            foundBy: { kind: "chat", threadId, title: "SDRs from competitors" },
          }),
          row(2, { foundBy: { kind: "chat", threadId, title: null } }),
        ],
      }),
      null,
      false,
    );

    const table = screen.getByRole("table");
    const first = within(table).getByRole("row", { name: /Candidate 1/u });
    expect(within(first).getByText("SDRs from competitors")).toBeVisible();
    expect(within(first).queryByRole("link")).toBeNull();
    const second = within(table).getByRole("row", { name: /Candidate 2/u });
    expect(
      within(second).getByText(
        englishMessages.Product.Role.sourcing.threads.untitled,
      ),
    ).toBeVisible();
    expect(within(second).queryByRole("link")).toBeNull();
  });

  it("shows no sample candidate or count it was not given", () => {
    renderTable(ready({ rows: [row(1)] }));

    expect(screen.queryByText("Maya Chen")).toBeNull();
    expect(screen.queryByText(/Select a candidate name/u)).toBeNull();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("draws the chips from the counts it was given", () => {
    renderTable(ready());

    const chips = screen.getByRole("group", { name: copy.filters.label });
    expect(
      within(chips).getByRole("button", { name: "All 213" }),
    ).toBeVisible();
    expect(
      within(chips).getByRole("button", { name: "Surfaced 87" }),
    ).toBeVisible();
    expect(
      within(chips).getByRole("button", { name: "CPL-approved 32" }),
    ).toBeVisible();
    expect(
      within(chips).getByRole("button", { name: "In sequence 0" }),
    ).toBeVisible();
    expect(within(chips).getAllByRole("button")).toHaveLength(7);
  });

  it("presses All with no filter and the active chip with one", () => {
    const { unmount } = renderTable(ready());
    expect(screen.getByRole("button", { name: "All 213" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    unmount();

    renderTable(ready({ activeState: "cpl_approved", filteredTotal: 32 }));
    expect(
      screen.getByRole("button", { name: "CPL-approved 32" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All 213" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("puts a chosen chip in the address and starts at the first page", () => {
    renderTable(ready({ page: 3 }));

    fireEvent.click(screen.getByRole("button", { name: "CPL-approved 32" }));

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
      `/roles/${roleId}/candidates?state=cpl_approved`,
      { scroll: false },
    );
  });

  it("clears the filter from All", () => {
    renderTable(ready({ activeState: "surfaced", filteredTotal: 87 }));

    fireEvent.click(screen.getByRole("button", { name: "All 213" }));

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
      `/roles/${roleId}/candidates`,
      { scroll: false },
    );
  });

  it("does not navigate when the active chip is pressed again", () => {
    renderTable(ready({ activeState: "surfaced", filteredTotal: 87 }));

    fireEvent.click(screen.getByRole("button", { name: "Surfaced 87" }));

    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("offers the other states, with counts, in the More states menu", async () => {
    renderTable(ready());

    const trigger = screen.getByRole("combobox", {
      name: copy.filters.moreLabel,
    });
    expect(trigger).toHaveTextContent(copy.filters.more);
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
    });

    expect(await screen.findAllByRole("option")).toHaveLength(11);
    const hired = await screen.findByRole("option", { name: "Hired 2" });
    await act(async () => {
      hired.focus();
      fireEvent.keyDown(hired, { key: "Enter" });
    });

    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
      `/roles/${roleId}/candidates?state=hired`,
      { scroll: false },
    );
  });

  it("names a state from the menu on the trigger and presses no chip", () => {
    renderTable(ready({ activeState: "hired", filteredTotal: 2 }));

    expect(
      screen.getByRole("combobox", { name: copy.filters.moreLabel }),
    ).toHaveTextContent("Hired 2");
    for (const chip of within(
      screen.getByRole("group", { name: copy.filters.label }),
    ).getAllByRole("button")) {
      expect(chip).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.getByText("Candidates currently in Hired.")).toBeVisible();
  });

  it("flags a LinkedIn-only candidate in words", () => {
    renderTable(ready({ rows: [row(1, { linkedinOnly: true }), row(2)] }));

    const first = screen.getByRole("row", { name: /Candidate 1/u });
    expect(within(first).getByText(copy.delivery.linkedinOnly)).toBeVisible();
    const second = screen.getByRole("row", { name: /Candidate 2/u });
    expect(within(second).queryByText(copy.delivery.linkedinOnly)).toBeNull();
  });

  it("says a candidate with no tier is not scored", () => {
    renderTable(ready({ rows: [row(1, { score: null, tier: null })] }));

    expect(
      within(screen.getByRole("row", { name: /Candidate 1/u })).getByText(
        copy.table.notScored,
      ),
    ).toBeVisible();
  });

  it("shows a tier alone when there is no score", () => {
    renderTable(ready({ rows: [row(1, { score: null, tier: 2 })] }));

    expect(screen.getByText("Tier 2")).toBeVisible();
  });

  it("says when a candidate has no company or title", () => {
    renderTable(
      ready({
        rows: [row(1, { currentCompanyName: null, currentTitle: null })],
      }),
    );

    expect(screen.getByText(copy.table.unknownCompanyRole)).toBeVisible();
  });

  it("shows a title alone when there is no company", () => {
    renderTable(ready({ rows: [row(1, { currentCompanyName: null })] }));

    expect(screen.getByText("Staff Engineer")).toBeVisible();
  });

  it("labels every state, including the final outcomes", () => {
    renderTable(
      ready({
        rows: [
          row(1, { state: "hired" }),
          row(2, { state: "offer_declined" }),
          row(3, { state: "rejected_by_client" }),
        ],
      }),
    );

    for (const [index, label] of [
      [1, copy.states.hired],
      [2, copy.states.offerDeclined],
      [3, copy.states.rejectedByClient],
    ] as const) {
      expect(
        within(
          screen.getByRole("row", {
            name: new RegExp(`Candidate ${index}`, "u"),
          }),
        ).getByText(label),
      ).toBeVisible();
    }
  });

  it("reports how many of the filtered total are shown", () => {
    renderTable(ready({ rows: [row(1), row(2)] }));

    expect(screen.getByText("Showing 2 of 213")).toBeVisible();
    expect(screen.getByText("213 total")).toBeVisible();
  });

  it("pages through the address and keeps the filter", () => {
    renderTable(
      ready({
        activeState: "surfaced",
        filteredTotal: 87,
        page: 2,
        pageCount: 2,
      }),
    );

    const pages = screen.getByRole("navigation", {
      name: copy.pagination.label,
    });
    expect(within(pages).getByText("Page 2 of 2")).toBeVisible();
    expect(
      within(pages).getByRole("link", { name: copy.pagination.previous }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates?state=surfaced`);
    expect(
      within(pages).getByRole("link", { name: copy.pagination.next }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("links to the next page from the first", () => {
    renderTable(ready({ page: 1, pageCount: 3 }));

    expect(
      screen.getByRole("link", { name: copy.pagination.next }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates?candidatesPage=2`);
    expect(
      screen.getByRole("link", { name: copy.pagination.previous }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("draws no pagination for a single page", () => {
    renderTable(ready({ pageCount: 1 }));

    expect(
      screen.queryByRole("navigation", { name: copy.pagination.label }),
    ).toBeNull();
  });

  it("says a Role with no candidates has none, with All 0", () => {
    renderTable(
      ready({
        filteredTotal: 0,
        pageCount: 0,
        rows: [],
        stateCounts: Object.fromEntries(
          candidatePipelineStates.map((state) => [state, 0]),
        ) as unknown as RoleCandidatesView["stateCounts"],
        total: 0,
      }),
    );

    expect(screen.getByRole("button", { name: "All 0" })).toBeVisible();
    expect(screen.getByText(copy.table.emptyAllTitle)).toBeVisible();
    expect(screen.getByText("Showing 0 of 0")).toBeVisible();
    expect(
      screen.queryByRole("link", { name: copy.table.clearFilter }),
    ).toBeNull();
  });

  it("offers a way back from a filter that matches nothing", () => {
    renderTable(
      ready({
        activeState: "offer",
        filteredTotal: 0,
        pageCount: 0,
        rows: [],
      }),
    );

    expect(screen.getByText(copy.table.emptyTitle)).toBeVisible();
    expect(
      screen.getByRole("link", { name: copy.table.clearFilter }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates`);
  });

  it("says the pipeline is unavailable instead of drawing an empty table", () => {
    renderTable({ status: "unavailable" });

    const alert = screen.getByRole("status");
    expect(within(alert).getByText(copy.table.unavailableTitle)).toBeVisible();
    expect(
      within(alert).getByText(copy.table.unavailableDescription),
    ).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(copy.table.emptyAllTitle)).toBeNull();
    expect(screen.getByText(copy.table.title)).toBeVisible();
  });
});

const detailCopy = copy.detail;
const firstId = row(1).candidacyId;
const detailBody = (overrides: Partial<DetailBody> = {}): DetailBody => ({
  candidacyId: firstId,
  currentCompanyName: "Northwind",
  currentState: "cpl_approved",
  currentTitle: "Staff Engineer",
  foundBy: null,
  fullName: "Candidate 1",
  headline: "Builds distributed systems",
  history: [
    {
      actorDisplayName: null,
      actorKind: "system",
      fromState: null,
      occurredAt: "2026-09-01T10:00:00.000Z",
      sequenceNumber: 1,
      toState: "surfaced",
    },
    {
      actorDisplayName: "Detail Member",
      actorKind: "member",
      fromState: "surfaced",
      occurredAt: "2026-09-01T11:00:00.000Z",
      sequenceNumber: 2,
      toState: "cpl_approved",
    },
  ],
  linkedinOnly: false,
  profile: { profile: riverProfile, schemaVersion: 4, status: "loaded" },
  score: "87.5000",
  stateSince: "2026-09-01T11:00:00.000Z",
  tier: 1,
  ...overrides,
});
const detailUrl = (candidacyId: string) =>
  `/api/roles/${roleId}/candidates/detail?candidacy=${candidacyId}`;
const tabAddress = `/roles/${roleId}/candidates`;

describe("CandidatesTable candidate details", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    mocks.push.mockReset();
    fetchMock.mockReset();
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(detailBody())),
    );
    vi.stubGlobal("fetch", fetchMock);
    history.replaceState(null, "", tabAddress);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    history.replaceState(null, "", "/");
  });

  it("makes each candidate's name a button that opens a dialog", () => {
    renderTable(ready({ rows: [row(1), row(2)] }));

    const button = screen.getByRole("button", { name: "Candidate 1" });
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("opens a dialog titled with the name, draws the header at once and puts the candidate in the address", async () => {
    renderTable(ready({ rows: [row(1, { linkedinOnly: true }), row(2)] }));

    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));

    const dialog = await screen.findByRole("dialog", { name: "Candidate 1" });
    expect(
      within(dialog).getByText("Northwind · Staff Engineer"),
    ).toBeVisible();
    expect(within(dialog).getByText(copy.states.cplApproved)).toBeVisible();
    expect(within(dialog).getByText("87.5 · Tier 1")).toBeVisible();
    expect(within(dialog).getByText(copy.delivery.linkedinOnly)).toBeVisible();
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      detailCopy.loading,
    );
    expect(`${location.pathname}${location.search}`).toBe(
      `${tabAddress}?candidate=${firstId}`,
    );
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      detailUrl(firstId),
      expect.objectContaining({ credentials: "same-origin" }),
    );
    // An open modal dialog hides the page behind it from assistive tech.
    expect(
      screen.getByRole("button", { hidden: true, name: "Candidate 1" }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("row", { hidden: true, name: /Candidate 1/u }),
    ).toHaveAttribute("data-state", "selected");
    expect(
      screen.getByRole("row", { hidden: true, name: /Candidate 2/u }),
    ).not.toHaveAttribute("data-state");
  });

  it("shows the pipeline, the history, the experience and the education once the detail arrives", async () => {
    renderTable(ready());

    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));

    const dialog = await screen.findByRole("dialog", { name: "Candidate 1" });
    expect(
      await within(dialog).findByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Builds distributed systems"),
    ).toBeVisible();
    const steps = within(dialog).getByRole("list", {
      name: detailCopy.pipeline.stagesLabel,
    });
    expect(within(steps).getAllByRole("listitem")).toHaveLength(12);
    const current = within(steps)
      .getAllByRole("listitem")
      .filter((item) =>
        item.textContent?.includes(detailCopy.pipeline.marker.current),
      );
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(copy.states.cplApproved);
    expect(within(dialog).getByText(/CPL-approved since/u)).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: detailCopy.history.title }),
    ).toBeVisible();
    expect(within(dialog).getByText(/Detail Member/u)).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "Recent experience" }),
    ).toBeVisible();
    expect(within(dialog).getByText("Ping Identity")).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "Education" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("link", {
        name: "LinkedIn profile for Candidate 1",
      }),
    ).toHaveAttribute("href", riverProfile.linkedinUrl);
  });

  it("closes with Escape, clears the candidate from the address and returns focus to the name", async () => {
    history.replaceState(null, "", `${tabAddress}?state=cpl_approved`);
    renderTable(ready({ activeState: "cpl_approved" }));
    const button = screen.getByRole("button", { name: "Candidate 1" });
    button.focus();
    fireEvent.click(button);
    await screen.findByRole("dialog", { name: "Candidate 1" });
    expect(location.search).toBe(`?state=cpl_approved&candidate=${firstId}`);

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.search).toBe("?state=cpl_approved");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("row", { name: /Candidate 1/u }),
    ).not.toHaveAttribute("data-state");
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("closes from the close button, labelled for what it closes", async () => {
    renderTable(ready());
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Candidate 1" });

    fireEvent.click(
      within(dialog).getByRole("button", { name: detailCopy.close }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(location.search).toBe("");
  });

  it("opens another candidate in place of the first", async () => {
    renderTable(ready({ rows: [row(1), row(2)] }));
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    await screen.findByRole("dialog", { name: "Candidate 1" });
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        Response.json(
          detailBody({
            candidacyId: row(2).candidacyId,
            fullName: "Candidate 2",
          }),
        ),
      ),
    );

    // The overlay makes the table inert to the pointer, so the choice is made
    // from the keyboard path: closing the first and opening the second.
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Candidate 2" }));

    await screen.findByRole("dialog", { name: "Candidate 2" });
    expect(location.search).toBe(`?candidate=${row(2).candidacyId}`);
  });

  it("opens with the page when the address names a candidate on it", async () => {
    renderTable(ready({ rows: [row(1), row(2)] }), row(2).candidacyId);

    const dialog = await screen.findByRole("dialog", { name: "Candidate 2" });
    expect(dialog).toBeVisible();
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      detailUrl(row(2).candidacyId),
      expect.anything(),
    );
    expect(
      screen.getByRole("row", { hidden: true, name: /Candidate 2/u }),
    ).toHaveAttribute("data-state", "selected");
  });

  it("opens a candidate that is not on the page and lets the door decide", async () => {
    const elsewhere = "99999999-9999-4999-8999-999999999999";
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    renderTable(ready(), elsewhere);

    const dialog = await screen.findByRole("dialog", {
      name: detailCopy.title,
    });
    expect(within(dialog).queryAllByText(copy.states.cplApproved)).toHaveLength(
      0,
    );
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      detailCopy.loading,
    );
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      detailUrl(elsewhere),
      expect.anything(),
    );

    await act(async () => {
      answer(
        Response.json(
          detailBody({
            candidacyId: elsewhere,
            fullName: "Candidate Elsewhere",
          }),
        ),
      );
    });

    expect(
      await screen.findByRole("dialog", { name: "Candidate Elsewhere" }),
    ).toBeVisible();
    expect(
      screen.getByRole("row", { hidden: true, name: /Candidate 1/u }),
    ).not.toHaveAttribute("data-state");
  });

  it("returns focus to the table heading when a candidate that is not on the page closes", async () => {
    const elsewhere = "99999999-9999-4999-8999-999999999999";
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 404 })),
    );
    renderTable(ready(), elsewhere);
    const dialog = await screen.findByRole("dialog", {
      name: detailCopy.title,
    });
    await within(dialog).findByText(detailCopy.notFound);

    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const title = screen.getByText(copy.table.title, {
      selector: "[data-slot='card-title']",
    });
    expect(title).toHaveAttribute("tabindex", "-1");
    await waitFor(() => expect(title).toHaveFocus());
  });

  it("says a candidate of another Role is not available and offers no retry", async () => {
    const elsewhere = "99999999-9999-4999-8999-999999999999";
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 404 })),
    );
    renderTable(ready(), elsewhere);

    const dialog = await screen.findByRole("dialog", {
      name: detailCopy.title,
    });
    expect(await within(dialog).findByText(detailCopy.notFound)).toBeVisible();
    expect(
      within(dialog).queryByRole("button", {
        name: detailCopy.unavailable.retry,
      }),
    ).toBeNull();
    expect(
      within(dialog).queryByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeNull();
    expect(within(dialog).queryByText("Recent experience")).toBeNull();
  });

  it("says the detail could not be loaded and reads again only on Retry", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(null, { status: 503 })),
    );
    renderTable(ready());
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Candidate 1" });

    expect(
      await within(dialog).findByText(detailCopy.unavailable.title),
    ).toBeVisible();
    expect(
      within(dialog).getByText(detailCopy.unavailable.description),
    ).toBeVisible();
    expect(fetchMock).toHaveBeenCalledOnce();
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(detailBody())),
    );

    fireEvent.click(
      within(dialog).getByRole("button", {
        name: detailCopy.unavailable.retry,
      }),
    );

    expect(
      await within(dialog).findByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeVisible();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(within(dialog).queryByText(detailCopy.unavailable.title)).toBeNull();
  });

  it("keeps the pipeline and says the profile is unavailable when none is saved", async () => {
    fetchMock.mockImplementation(() =>
      Promise.resolve(Response.json(detailBody({ profile: null }))),
    );
    renderTable(ready());
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Candidate 1" });

    expect(
      await within(dialog).findByRole("heading", {
        name: detailCopy.pipeline.title,
      }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "Recent experience" }),
    ).toBeVisible();
    expect(
      within(dialog).getByText("Profile details aren't available right now"),
    ).toBeVisible();
    expect(within(dialog).queryByText("Education")).toBeNull();
  });

  it("closes the sheet when the filter or the page changes", async () => {
    const { rerender } = renderTable(ready({ page: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    await screen.findByRole("dialog", { name: "Candidate 1" });

    rerender(tableElement(ready({ page: 2 })));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Candidate 1" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps the sheet open when the page is read again with the same filter and page", async () => {
    const { rerender } = renderTable(ready({ page: 1 }));
    fireEvent.click(screen.getByRole("button", { name: "Candidate 1" }));
    await screen.findByRole("dialog", { name: "Candidate 1" });

    rerender(tableElement(ready({ page: 1, total: 214 })));

    expect(screen.getByRole("dialog", { name: "Candidate 1" })).toBeVisible();
  });

  it("renders on the server with a candidate to open, and leaves the dialog to the browser", () => {
    const html = renderToString(
      <IntlTestProvider>{tableElement(ready(), firstId)}</IntlTestProvider>,
    );

    expect(html).toContain("Candidate 1");
    expect(html).not.toContain('role="dialog"');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("draws no sheet when the pipeline is unavailable", () => {
    renderTable({ status: "unavailable" }, firstId);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("CandidatesScreen", () => {
  it("names the section after the table heading, loaded or loading", () => {
    const { unmount } = renderWithIntl(
      <CandidatesScreen
        stagesSection={<p>stages</p>}
        table={<CandidatesTableSkeleton />}
      />,
    );

    const section = screen.getByRole("region", { name: copy.table.title });
    expect(within(section).getByText("stages")).toBeVisible();
    expect(within(section).getByText(copy.table.title)).toBeVisible();
    unmount();

    renderWithIntl(<CandidatesScreen table={tableElement(ready())} />);
    expect(
      screen.getByRole("region", { name: copy.table.title }),
    ).toBeVisible();
  });
});

describe("CandidatesTableSkeleton", () => {
  it("holds the heading and is busy", () => {
    const { container } = renderWithIntl(<CandidatesTableSkeleton />);

    expect(screen.getByText(copy.table.title)).toBeVisible();
    expect(container.querySelector("[aria-busy='true']")).not.toBeNull();
  });
});
