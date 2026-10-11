import { screen, within } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ approve: vi.fn() }));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: vi.fn(),
}));

import type {
  SourcingResultsPageQuery,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import {
  data,
  query as baseQuery,
  reviewRow,
  reviewRun,
  roleId,
  row,
  threadId,
} from "./results-test-fixtures";
import { ResultsTable } from "./results-table";

function loadedView(rows: readonly SourcingResultsRowView[]) {
  const fixture = data({
    rows,
    ...(rows.length > 0
      ? {}
      : {
          pagination: {
            hasNext: false,
            hasPrevious: false,
            page: 1,
            pageSize: 25,
            rangeEnd: 0,
            rangeStart: 0,
            totalCount: 0,
            totalPages: 0,
          },
        }),
  });
  if (fixture.status !== "ready" || fixture.view.outcome !== "loaded")
    throw new Error("Fixture must be a loaded view.");
  return fixture.view;
}

function Harness({
  rows,
  review = reviewRun,
  query = baseQuery,
}: Readonly<{
  rows: readonly SourcingResultsRowView[];
  review?: SourcingResultsReviewRunView | null;
  query?: SourcingResultsPageQuery;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  return (
    <ResultsTable
      onDecided={vi.fn()}
      query={query}
      requirementLabels={{}}
      review={review}
      roleId={roleId}
      t={t}
      threadId={threadId}
      view={loadedView(rows)}
    />
  );
}

const withReview = (
  overrides: Parameters<typeof reviewRow>[1] = {},
  rowOverrides: Partial<SourcingResultsRowView> = {},
): SourcingResultsRowView => ({
  ...row,
  ...rowOverrides,
  review: reviewRow(rowOverrides.resultId ?? row.resultId, overrides),
});

function bodyRow(name: string) {
  const found = screen
    .getAllByRole("row")
    .find((candidate) => within(candidate).queryByText(name) !== null);
  if (found === undefined) throw new Error(`No row for ${name}.`);
  return within(found);
}

describe("ResultsTable", () => {
  it("posts each row's place on the served page and the filters of the page (PRO-344)", async () => {
    mocks.approve.mockReset();
    mocks.approve.mockResolvedValue({ status: "error", code: "unavailable" });
    const second = {
      resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      fullName: "John Roe",
    };
    renderWithIntl(
      <Harness
        query={{ ...baseQuery, band: "match", company: "unknown" }}
        rows={[withReview(), withReview({}, second)]}
      />,
    );
    await approveThroughDialog(
      bodyRow("John Roe").getByRole("button", { name: "Approve" }),
    );
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      resultId: second.resultId,
      contextBand: "match",
      contextCompany: "unknown",
      contextOrdinalOnPage: "2",
      contextPage: "1",
      contextPageSize: "25",
      contextView: "table",
    });
  });

  it("shows Approve and Reject on a reviewable row only", () => {
    renderWithIntl(<Harness rows={[withReview()]} />);
    expect(
      screen.getByRole("columnheader", { name: "Decision" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject" })).toBeInTheDocument();
  });

  it("shows the stored decision on a decided row, whatever else is true of it", () => {
    renderWithIntl(
      <Harness
        rows={[
          withReview({
            decision: {
              action: "reject",
              actorDisplayName: "Synthetic Operator",
              actorMemberId: "77777777-7777-4777-8777-777777777777",
              note: null,
              occurredAt: "2026-09-21T12:00:00.000Z",
              reasonText: "Too senior",
            },
            reviewable: false,
            reviewDisposition: "rejected",
            unavailableReason: "already_decided",
          }),
        ]}
      />,
    );
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    expect(screen.getByText("Too senior")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it.each([
    [
      "an awaiting-judgement row",
      { eligibility: "awaiting_judgement" as const, candidacyId: null },
      { reviewable: false, unavailableReason: "candidate_changed" as const },
    ],
    [
      "a duplicate row",
      { eligibility: "duplicate" as const, candidacyId: null },
      { reviewable: false, unavailableReason: "ineligible" as const },
    ],
    [
      "a suppressed row",
      { eligibility: "suppressed" as const, candidacyId: null },
      { reviewable: false, unavailableReason: "suppressed" as const },
    ],
    [
      "an error row",
      { eligibility: "error" as const, candidacyId: null },
      { reviewable: false, unavailableReason: "ineligible" as const },
    ],
    [
      "a row of a superseded run",
      {},
      { reviewable: false, unavailableReason: "run_superseded" as const },
    ],
  ])("offers no control on %s", (_label, rowOverrides, reviewOverrides) => {
    renderWithIntl(
      <Harness
        rows={[
          withReview(reviewOverrides, {
            ...rowOverrides,
            fullName: "Other Person",
          }),
        ]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("gives a duplicate row's Decision cell no content and no hidden label", () => {
    renderWithIntl(
      <Harness
        rows={[
          withReview(
            { reviewable: false, unavailableReason: "ineligible" },
            {
              eligibility: "duplicate",
              candidacyId: null,
              fullName: "Dana Duplicate",
              resultId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
              alsoIn: {
                decision: "skipped",
                runId: "44444444-4444-4444-8444-444444444444",
                runNumber: 3,
                strategyId: threadId,
                threadNumber: 1,
                threadTitle: null,
              },
            },
          ),
        ]}
      />,
    );
    const cells = bodyRow("Dana Duplicate").getAllByRole("cell");
    const decisionCell = cells[cells.length - 1]!;
    expect(decisionCell).toBeEmptyDOMElement();
    // D4: a skipped Candidacy reads as undecided.
    expect(
      screen.getByRole("link", { name: "Run 3" }).parentElement,
    ).toHaveTextContent("Also in Run 3 · Pending");
  });

  it("labels a filled Decision cell for the stacked narrow layout", () => {
    renderWithIntl(<Harness rows={[withReview()]} />);
    const cells = bodyRow("Jane Doe").getAllByRole("cell");
    const decisionCell = cells[cells.length - 1]!;
    expect(within(decisionCell).getByText("Decision")).toHaveClass("sr-only");
  });

  it("keeps the Decision column header and renders no control when the review read failed", () => {
    renderWithIntl(<Harness review={null} rows={[withReview()]} />);
    expect(
      screen.getByRole("columnheader", { name: "Decision" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
  });

  it("renders no control for a row the facet read did not name", () => {
    renderWithIntl(<Harness rows={[row]} />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("explains an empty page narrowed by the Decision filter", () => {
    renderWithIntl(
      <Harness query={{ ...baseQuery, review: "approved" }} rows={[]} />,
    );
    expect(screen.getByText("No matching candidates")).toBeInTheDocument();
  });
});
