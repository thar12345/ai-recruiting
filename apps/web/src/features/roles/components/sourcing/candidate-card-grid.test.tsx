import { screen, within } from "@testing-library/react";
import { useTranslations } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ approve: vi.fn() }));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { CandidateCardGrid } from "./candidate-card-grid";
import { WithDecisionSaves } from "./results-test-harness";
import {
  data,
  query as baseQuery,
  reviewRow,
  reviewRun,
  roleId,
  row,
} from "./results-test-fixtures";

const second = {
  ...row,
  resultId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  fullName: "John Roe",
  review: reviewRow("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
};

function Harness() {
  const t = useTranslations("Product.Role.sourcing");
  const fixture = data({
    rows: [{ ...row, review: reviewRow(row.resultId) }, second],
    pagination: {
      hasNext: true,
      hasPrevious: true,
      page: 3,
      pageSize: 50,
      rangeEnd: 102,
      rangeStart: 101,
      totalCount: 140,
      totalPages: 3,
    },
  });
  if (fixture.status !== "ready" || fixture.view.outcome !== "loaded")
    throw new Error("Fixture must be a loaded view.");
  return (
    <WithDecisionSaves rows={fixture.view.rows}>
      <CandidateCardGrid
        asOfUtc="2026-01-15"
        focusHref={(resultId) =>
          `/roles/${roleId}/sourcing?candidate=${resultId}`
        }
        query={{
          ...baseQuery,
          band: "near_miss",
          pageSize: 25,
          review: "undecided",
          view: "cards",
        }}
        requirementLabels={{}}
        review={reviewRun}
        roleId={roleId}
        t={t}
        threadId={null}
        view={fixture.view}
      />
    </WithDecisionSaves>
  );
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.approve.mockResolvedValue({ status: "error", code: "unavailable" });
});

describe("CandidateCardGrid", () => {
  it("posts each card's place on the served page and the filters of the page (PRO-344)", async () => {
    renderWithIntl(<Harness />);
    await approveThroughDialog(
      within(screen.getByRole("article", { name: "John Roe" })).getByRole(
        "button",
        { name: "Approve" },
      ),
    );
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      resultId: second.resultId,
      contextBand: "near_miss",
      contextReview: "undecided",
      contextOrdinalOnPage: "2",
      contextPage: "3",
      contextPageSize: "50",
      contextView: "cards",
    });
  });
});
