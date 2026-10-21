import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { candidatePipelineStates } from "@provena/domain";

const mocks = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import type { RoleCandidatesData } from "@/features/roles/role-candidates-data";
import type {
  CandidateRowView,
  RoleCandidatesView,
} from "@/features/roles/role-candidates-view-model";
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

function renderTable(
  data: Exclude<RoleCandidatesData, { status: "not_found" }>,
) {
  return renderWithIntl(<CandidatesTable data={data} roleId={roleId} />);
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

    renderWithIntl(
      <CandidatesScreen
        table={<CandidatesTable data={ready()} roleId={roleId} />}
      />,
    );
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
