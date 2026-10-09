import { act, fireEvent, screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import type { SourcingResultsPageQuery } from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { data, query as baseQuery } from "./results-test-fixtures";
import { hasActiveResultsFilters, ResultsFilters } from "./results-filters";

function loadedView() {
  const fixture = data();
  if (fixture.status !== "ready" || fixture.view.outcome !== "loaded")
    throw new Error("Fixture must be a loaded view.");
  return fixture.view;
}

function Harness({
  navigate,
  query,
  hideTier = false,
}: Readonly<{
  navigate: (next: SourcingResultsPageQuery) => void;
  query: SourcingResultsPageQuery;
  hideTier?: boolean;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <ResultsFilters
      busy={false}
      hideTier={hideTier}
      navigate={navigate}
      query={query}
      t={t}
      view={loadedView()}
    />
  );
}

async function choose(name: string, option: string) {
  const trigger = screen.getByRole("combobox", { name });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
  });
}

describe("ResultsFilters", () => {
  it("shows the Decision filter with All selected by default", () => {
    renderWithIntl(<Harness navigate={vi.fn()} query={baseQuery} />);
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("All");
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("selects Undecided by navigating to the first page with that filter", async () => {
    const navigate = vi.fn();
    renderWithIntl(
      <Harness navigate={navigate} query={{ ...baseQuery, page: 4 }} />,
    );
    await choose("Decision", "Undecided");
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      ...baseQuery,
      page: 1,
      review: "undecided",
    });
  });

  it.each(["Approved", "Rejected"])("offers %s", async (option) => {
    const navigate = vi.fn();
    renderWithIntl(<Harness navigate={navigate} query={baseQuery} />);
    await choose("Decision", option);
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ review: option.toLowerCase() }),
    );
  });

  it("offers Clear for a Decision-only filter and resets it with the others", async () => {
    const navigate = vi.fn();
    renderWithIntl(
      <Harness
        navigate={navigate}
        query={{ ...baseQuery, page: 3, review: "approved" }}
      />,
    );
    expect(
      screen.getByRole("combobox", { name: "Decision" }),
    ).toHaveTextContent("Approved");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    });
    expect(navigate).toHaveBeenCalledExactlyOnceWith({
      ...baseQuery,
      company: null,
      page: 1,
      review: "all",
      score: "all",
      tier: "all",
    });
  });

  it("hides the legacy Tier filter for a checklist run but keeps Decision", () => {
    renderWithIntl(<Harness hideTier navigate={vi.fn()} query={baseQuery} />);
    expect(screen.queryByRole("combobox", { name: "Tier" })).toBeNull();
    expect(screen.getByRole("combobox", { name: "Decision" })).toBeVisible();
  });
});

describe("hasActiveResultsFilters", () => {
  it("is false for the defaults", () => {
    expect(hasActiveResultsFilters(baseQuery, false)).toBe(false);
  });

  it.each([
    ["a Company", { company: "name:ramp" }],
    ["a Tier", { tier: "2" as const }],
    ["a Score", { score: "below_50" as const }],
    ["a Decision", { review: "undecided" as const }],
  ])("is true for %s", (_label, patch) => {
    expect(hasActiveResultsFilters({ ...baseQuery, ...patch }, false)).toBe(
      true,
    );
  });

  it("ignores a Tier the checklist run hides", () => {
    expect(hasActiveResultsFilters({ ...baseQuery, tier: "2" }, true)).toBe(
      false,
    );
    expect(
      hasActiveResultsFilters({ ...baseQuery, review: "rejected" }, true),
    ).toBe(true);
  });
});
