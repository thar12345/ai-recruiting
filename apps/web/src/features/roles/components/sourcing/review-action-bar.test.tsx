import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
}));
vi.mock("@/features/roles/candidate-decision-actions", () => ({
  approveCandidateFromResultsAction: mocks.approve,
  rejectCandidateFromResultsAction: mocks.reject,
}));

import type {
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { createRef } from "react";
import type { CandidateDecisionShortcuts } from "./candidate-decision-controls";
import { ReviewActionBar } from "./review-action-bar";
import {
  reviewRow,
  reviewRun,
  roleId,
  row,
  runId,
  threadId,
} from "./results-test-fixtures";

const decision: SourcingResultsDecisionView = {
  action: "approve",
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
};

const withReview = (
  overrides: Parameters<typeof reviewRow>[1] = {},
  rowOverrides: Partial<SourcingResultsRowView> = {},
): SourcingResultsRowView => ({
  ...row,
  ...rowOverrides,
  review: reviewRow(rowOverrides.resultId ?? row.resultId, overrides),
});

function renderBar(
  props: Readonly<{
    decision?: SourcingResultsDecisionView | null;
    onDecided?: (decision: SourcingResultsDecisionView) => void;
    review?: SourcingResultsReviewRunView | null;
    row?: SourcingResultsRowView;
    shortcuts?: CandidateDecisionShortcuts;
  }> = {},
) {
  return renderWithIntl(
    <ReviewActionBar
      decision={props.decision ?? null}
      onDecided={props.onDecided ?? vi.fn()}
      review={props.review === undefined ? reviewRun : props.review}
      roleId={roleId}
      row={props.row ?? withReview()}
      runId={runId}
      shortcuts={props.shortcuts}
      threadId={threadId}
    />,
  );
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
});

describe("ReviewActionBar", () => {
  it("offers Approve and next and Reject on a reviewable row", () => {
    renderBar();
    expect(
      screen.getByRole("button", { name: "Approve and next" }),
    ).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("hands the shortcuts to the controls, keeping each button's name", () => {
    const approveFormRef = createRef<HTMLFormElement>();
    const rejectTriggerRef = createRef<HTMLButtonElement>();
    renderBar({
      shortcuts: {
        approveFormRef,
        approveHint: <kbd aria-hidden="true">A</kbd>,
        onPendingChange: vi.fn(),
        rejectHint: <kbd aria-hidden="true">R</kbd>,
        rejectTriggerRef,
      },
    });
    const approve = screen.getByRole("button", { name: "Approve and next" });
    const reject = screen.getByRole("button", { name: "Reject" });
    expect(approve).toHaveTextContent("Approve and nextA");
    expect(reject).toHaveTextContent("RejectR");
    expect(approveFormRef.current).toBe(approve.closest("form"));
    expect(rejectTriggerRef.current).toBe(reject);
  });

  it("prints no hint without shortcuts", () => {
    renderBar();
    expect(document.querySelector("kbd")).toBeNull();
  });

  it("posts the same fence fields the card does", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const decided = withReview();
    renderBar({ row: decided });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and next" }));
    });
    expect(mocks.approve).toHaveBeenCalledOnce();
    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(posted).toMatchObject({
      candidacyId: decided.candidacyId,
      expectedLockVersion: "0",
      expectedReviewDisposition: "pending",
      profileSnapshotId: decided.review?.profileSnapshotId,
      resultId: decided.resultId,
      roleId,
      runId,
      strategyVersionId: decided.review?.strategyVersionId,
    });
  });

  it("reports a confirmed Approve to the view, which moves on", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const onDecided = vi.fn();
    renderBar({ onDecided });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and next" }));
    });
    expect(onDecided).toHaveBeenCalledExactlyOnceWith(decision);
  });

  it("reports a confirmed Reject to the view too", async () => {
    mocks.reject.mockResolvedValue({
      decision: { ...decision, action: "reject", reasonText: "Too senior" },
      status: "success",
    });
    const onDecided = vi.fn();
    renderBar({ onDecided });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    expect(onDecided).toHaveBeenCalledOnce();
    expect(screen.getByText("Rejected · Too senior")).toBeVisible();
  });

  it("shows the stored decision on a decided row, whatever else is true of it", () => {
    renderBar({
      row: withReview({
        decision: {
          ...decision,
          action: "reject",
          reasonText: "Too senior",
        },
        reviewable: false,
        reviewDisposition: "rejected",
        unavailableReason: "already_decided",
      }),
    });
    expect(screen.getByText("Rejected · Too senior")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a decision made here before the refreshed page carries it", () => {
    renderBar({ decision });
    expect(
      screen.getByText("Approved · in the Ready pool"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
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
  ])("renders nothing for %s", (_label, rowOverrides, reviewOverrides) => {
    const { container } = renderBar({
      row: withReview(reviewOverrides, rowOverrides),
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing when the run's review read failed", () => {
    const { container } = renderBar({ review: null });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for a row the facet read did not name", () => {
    const { container } = renderBar({ row });
    expect(container).toBeEmptyDOMElement();
  });

  it("starts each candidate with its own idempotency key", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "unavailable",
    });
    const second = withReview(
      {},
      { resultId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
    );
    const { rerender } = renderBar();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and next" }));
    });
    expect(
      screen.getByRole("button", { name: "Retry same request" }),
    ).toBeInTheDocument();
    rerender(
      <ReviewActionBar
        decision={null}
        onDecided={vi.fn()}
        review={reviewRun}
        roleId={roleId}
        row={second}
        runId={runId}
        threadId={threadId}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Approve and next" }),
    ).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).toBeNull();
  });
});
