import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("./strategy-feedback-review-actions", () => ({
  acceptStrategyFeedbackReviewAction: vi.fn(),
  rejectStrategyFeedbackReviewAction: vi.fn(),
  requestStrategyFeedbackReviewAction: vi.fn(),
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { StrategyFeedbackReviewPanel } from "./strategy-feedback-review-panel";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;

const workspace = {
  currentStrategyVersionId: id(1),
  latestCompletion: {
    completionRevisionId: id(2),
    countsChecksum: "a".repeat(64),
    sourcingRunId: id(3),
  },
  reason: "ready" as const,
  reviews: [
    {
      baseStrategyVersionId: id(1),
      completionRevisionId: id(2),
      countsChecksum: "a".repeat(64),
      createdAt: "2026-09-09T12:00:00Z",
      diffLines: [],
      failureCode: null,
      inputCount: 0,
      inputCutoff: "2026-09-09T12:00:00Z",
      outcome: "no_change" as const,
      reviewChecksum: "b".repeat(64),
      reviewId: id(4),
      sourceInputs: [],
      status: "pending" as const,
      warnings: [],
    },
  ],
  schemaVersion: 1 as const,
  strategyRootLockVersion: 7,
};

describe("StrategyFeedbackReviewPanel", () => {
  it("shows exact input cutoff and requires an explicit no-change acceptance", () => {
    renderWithIntl(
      <StrategyFeedbackReviewPanel
        actionIdempotencyKeys={{ [id(4)]: { accept: id(5), reject: id(6) } }}
        requestIdempotencyKey={id(7)}
        roleId={id(8)}
        workspace={workspace}
      />,
    );
    expect(
      screen.getByText(
        /0 exact feedback records through 2026-09-09T12:00:00Z/u,
      ),
    ).toBeVisible();
    expect(screen.getByText(/no grounded Strategy change/u)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept review" }));
    expect(
      screen.getByRole("dialog", { name: "Accept this feedback review?" }),
    ).toBeVisible();
    const form = screen.getByRole("dialog").querySelector("form");
    expect(form?.querySelector('input[name="confirmed"]')).toHaveValue("true");
    expect(form?.querySelector('input[name="sourceInputs"]')).toBeNull();
  });

  it("shows and requires acknowledgement for a firm-constraint warning", () => {
    renderWithIntl(
      <StrategyFeedbackReviewPanel
        actionIdempotencyKeys={{ [id(4)]: { accept: id(5), reject: id(6) } }}
        requestIdempotencyKey={id(7)}
        roleId={id(8)}
        workspace={{
          ...workspace,
          reviews: [
            {
              ...workspace.reviews[0]!,
              warnings: [
                {
                  code: "firm_constraint_changed" as const,
                  message: "This removes the required US location constraint.",
                  requiresAcknowledgement: true,
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByText("This removes the required US location constraint."),
    ).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept review" }));
    expect(
      screen.getByRole("checkbox", {
        name: /understand this proposal changes/u,
      }),
    ).toBeRequired();
  });

  it("renders readable grounded source reasons without unsafe links", () => {
    renderWithIntl(
      <StrategyFeedbackReviewPanel
        actionIdempotencyKeys={{}}
        requestIdempotencyKey={id(7)}
        roleId={id(8)}
        workspace={{
          ...workspace,
          reviews: [
            {
              ...workspace.reviews[0]!,
              inputCount: 1,
              outcome: "changed",
              diffLines: [
                {
                  path: "Filters",
                  kind: "changed",
                  before: "Targeting: Headline includes VP Engineering",
                  after: "Targeting: Headline includes Engineering",
                  sourceFeedbackEventIds: [id(9)],
                },
              ],
              sourceInputs: [
                {
                  feedbackEventId: id(9),
                  kind: "cpl_rejection",
                  label: "Candidate review",
                  reason: "The target title route is too narrow.",
                  sourceHref: "javascript:alert(1)",
                },
              ],
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByText("The target title route is too narrow."),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Open source record" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Feedback 1" })).toHaveAttribute(
      "href",
      `#feedback-${workspace.reviews[0]!.reviewId}-${id(9)}`,
    );
  });
});
