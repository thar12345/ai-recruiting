import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  shown: vi.fn(),
}));
vi.mock(
  "@/features/autonomous-sourcing/autonomous-sourcing-review-actions",
  () => ({
    approveAutonomousSourcingResultAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.approve(state, formData),
    recordAutonomousSourcingResultShownAction: (formData: FormData) =>
      mocks.shown(formData),
    rejectAutonomousSourcingResultAction: (
      state: unknown,
      formData: FormData,
    ) => mocks.reject(state, formData),
  }),
);
vi.mock("./use-autonomous-sourcing-result-profile", () => ({
  useAutonomousSourcingResultProfile: () => ({
    retry: vi.fn(),
    state: { status: "loading" },
  }),
}));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  cardView,
  decidedView,
  decisionId,
  resultId,
  reviewView,
  roleId,
  secondResultId,
} from "../autonomous-sourcing-review-test-fixtures";
import { AutonomousSourcingReviewScreen } from "./autonomous-sourcing-review-screen";

const copy = englishMessages.Product.AutonomousSourcing.role.review;

function posted(call: ReturnType<typeof vi.fn>): Record<string, string> {
  const formData = call.mock.calls[0]![1] as FormData;
  return Object.fromEntries(
    Array.from(formData.entries()).map(([key, value]) => [key, String(value)]),
  );
}

describe("AutonomousSourcingReviewScreen", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.approve.mockResolvedValue({
      decision: "approved",
      status: "success",
    });
    mocks.reject.mockResolvedValue({ decision: "rejected", status: "success" });
  });

  it("says how many wait and the mix, and shows the strongest person first", () => {
    renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [
            cardView(),
            cardView({
              fullName: "Maybe Person",
              resultId: secondResultId,
              verdict: "maybe",
            }),
          ],
          maybeCount: 1,
          strongCount: 1,
          waitingCount: 2,
        })}
      />,
    );

    expect(
      screen.getByRole("heading", { level: 2, name: copy.title }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("2 people are waiting for your decision."),
    ).toBeInTheDocument();
    expect(screen.getByText("1 strong, 1 maybe.")).toBeInTheDocument();
    // One card at a time: the next person is not drawn until this one is decided.
    expect(
      screen.getByRole("heading", { name: "Zed Quillfeather" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Maybe Person")).not.toBeInTheDocument();
  });

  it("says how many AI-rejected people are included as a check, only when there are some", () => {
    const { rerender } = renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [
            cardView(),
            cardView({
              fullName: "Judged Out",
              rejectSample: true,
              resultId: secondResultId,
              verdict: "no",
            }),
          ],
          rejectSampleCount: 2,
          waitingCount: 3,
        })}
      />,
    );

    expect(
      screen.getByText("2 AI-rejected people are included as a check."),
    ).toBeInTheDocument();
    expect(screen.getByText("1 strong, 0 maybe.")).toBeInTheDocument();

    rerender(
      <AutonomousSourcingReviewScreen
        view={reviewView({ rejectSampleCount: 1, waitingCount: 2 })}
      />,
    );
    expect(
      screen.getByText("1 AI-rejected person is included as a check."),
    ).toBeInTheDocument();

    rerender(<AutonomousSourcingReviewScreen view={reviewView()} />);
    expect(screen.queryByText(/AI-rejected/u)).not.toBeInTheDocument();
  });

  it("labels the AI-rejected person at the front of the queue", () => {
    renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [cardView({ rejectSample: true, verdict: "no" })],
          rejectSampleCount: 1,
          strongCount: 0,
          waitingCount: 1,
        })}
      />,
    );

    expect(screen.getByText(copy.aiRejected, { exact: true })).toBeVisible();
    expect(screen.getByText(copy.aiRejectedHint)).toBeVisible();
  });

  it("says who was left out and when the list was cut", () => {
    renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          inPipelineCount: 1,
          suppressedCount: 2,
          truncated: true,
          waitingCount: 70,
        })}
      />,
    );

    expect(
      screen.getByText("2 people on the do-not-contact list aren't shown."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("1 person already in the pipeline isn't shown."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Showing the first 1. The rest follow as you decide."),
    ).toBeInTheDocument();
  });

  it("says nothing is waiting when the queue is empty, and still shows the decisions", () => {
    renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [],
          decided: [decidedView()],
          strongCount: 0,
          waitingCount: 0,
        })}
      />,
    );

    expect(
      screen.getByRole("heading", { name: copy.empty.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.empty.description)).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: copy.decided.title }),
    ).toBeInTheDocument();
    expect(screen.queryByText(copy.mix)).not.toBeInTheDocument();
  });

  it("approves through the approve action and says so in the status region", async () => {
    renderWithIntl(<AutonomousSourcingReviewScreen view={reviewView()} />);

    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.approve }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.confirmApprove }),
    );

    await waitFor(() =>
      expect(
        within(screen.getByRole("status")).getByText(
          "Zed Quillfeather was approved and is in the Ready pool. Nothing was sent.",
        ),
      ).toBeInTheDocument(),
    );
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(mocks.reject).not.toHaveBeenCalled();
    expect(posted(mocks.approve)).toMatchObject({
      expectedDecisionId: "",
      quickPicks: "",
      resultId,
      roleId,
    });
  });

  it("rejects through the reject action and says so", async () => {
    renderWithIntl(<AutonomousSourcingReviewScreen view={reviewView()} />);

    fireEvent.click(screen.getByRole("button", { name: copy.decision.reject }));
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.picks.location }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.confirmReject }),
    );

    await waitFor(() =>
      expect(
        within(screen.getByRole("status")).getByText(
          "Zed Quillfeather was rejected.",
        ),
      ).toBeInTheDocument(),
    );
    expect(mocks.reject).toHaveBeenCalledOnce();
    expect(mocks.approve).not.toHaveBeenCalled();
    expect(posted(mocks.reject)).toMatchObject({
      quickPicks: "location",
      resultId,
      roleId,
    });
  });

  it.each([
    ["suppressed", copy.errors.suppressed],
    ["already_in_pipeline", copy.errors.already_in_pipeline],
    ["state_conflict", copy.errors.state_conflict],
    ["unavailable", copy.errors.unavailable],
  ] as const)(
    "says why a refused decision was %s in the alert region",
    async (code, words) => {
      mocks.approve.mockResolvedValue({ code, status: "error" });
      renderWithIntl(<AutonomousSourcingReviewScreen view={reviewView()} />);

      fireEvent.click(
        screen.getByRole("button", { name: copy.decision.approve }),
      );
      fireEvent.click(
        screen.getByRole("button", { name: copy.decision.confirmApprove }),
      );

      await waitFor(() =>
        expect(
          within(screen.getByRole("alert")).getByText(words),
        ).toBeInTheDocument(),
      );
      expect(within(screen.getByRole("status")).queryByText(/.+/u)).toBeNull();
    },
  );

  it("changes a rejected person's mind through the approve action, naming the rejection", async () => {
    renderWithIntl(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [],
          decided: [decidedView()],
          waitingCount: 0,
          strongCount: 0,
        })}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.confirmApprove }),
    );

    await waitFor(() => expect(mocks.approve).toHaveBeenCalledOnce());
    expect(posted(mocks.approve)).toMatchObject({
      dwellMs: "",
      expectedDecisionId: decisionId,
      resultId: secondResultId,
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole("status")).getByText(
          "Ada Byron was approved and is in the Ready pool. Nothing was sent.",
        ),
      ).toBeInTheDocument(),
    );
  });

  it("starts a new card with a fresh form when the page shows the next person", () => {
    const { rerender } = renderWithIntl(
      <AutonomousSourcingReviewScreen view={reviewView()} />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.approve }),
    );
    expect(screen.getByRole("textbox")).toBeInTheDocument();

    rerender(
      <AutonomousSourcingReviewScreen
        view={reviewView({
          cards: [
            cardView({ fullName: "Next Person", resultId: secondResultId }),
          ],
        })}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Next Person" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(roleId).toBeTruthy();
  });
});
