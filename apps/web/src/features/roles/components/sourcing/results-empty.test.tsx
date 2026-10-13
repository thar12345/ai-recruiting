import { screen } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it } from "vitest";

import type {
  SourcingResultsPageQuery,
  SourcingResultsView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { ResultsEmptyCard, ResultsPageEmpty } from "./results-empty";
import { data, query as baseQuery, run } from "./results-test-fixtures";

const emptyPagination = {
  hasNext: false,
  hasPrevious: false,
  page: 1,
  pageSize: 25,
  rangeEnd: 0,
  rangeStart: 0,
  totalCount: 0,
  totalPages: 0,
} as const;

function emptyView(
  kind: "checklist" | "legacy" = "legacy",
): SourcingResultsView & Readonly<{ outcome: "loaded" }> {
  const fixture = data({
    pagination: emptyPagination,
    rows: [],
    run: { ...run, kind },
  });
  if (fixture.status !== "ready" || fixture.view.outcome !== "loaded")
    throw new Error("Fixture must be a loaded view.");
  return fixture.view;
}

function Harness({
  kind,
  query = baseQuery,
}: Readonly<{
  kind?: "checklist" | "legacy";
  query?: SourcingResultsPageQuery;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return <ResultsPageEmpty query={query} t={t} view={emptyView(kind)} />;
}

describe("ResultsEmptyCard", () => {
  it("shows its title and description", () => {
    renderWithIntl(<ResultsEmptyCard description="Why" title="Nothing here" />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByText("Why")).toBeInTheDocument();
  });
});

describe("ResultsPageEmpty", () => {
  it("explains an empty page narrowed by the Decision filter", () => {
    renderWithIntl(<Harness query={{ ...baseQuery, review: "approved" }} />);
    expect(screen.getByText("No matching candidates")).toBeInTheDocument();
    expect(
      screen.getByText("Try changing or clearing the filters."),
    ).toBeInTheDocument();
  });

  it("names an empty band of a checklist run", () => {
    renderWithIntl(<Harness kind="checklist" />);
    expect(screen.getByText("No candidates in this band")).toBeInTheDocument();
  });

  it("says a legacy run returned no candidates", () => {
    renderWithIntl(<Harness />);
    expect(screen.getByText("No candidates found")).toBeInTheDocument();
  });

  it("does not read the legacy Tier filter as a narrowing one for a checklist run", () => {
    renderWithIntl(
      <Harness kind="checklist" query={{ ...baseQuery, tier: "1" }} />,
    );
    expect(screen.getByText("No candidates in this band")).toBeInTheDocument();
  });
});
