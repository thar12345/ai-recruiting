import { createRef, type ReactNode } from "react";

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

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRunView,
  SourcingResultsRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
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

const presentation: SourcingResultsDecisionPresentation = Object.freeze({
  band: "match",
  review: "undecided",
  tier: "all",
  score: "all",
  company: null,
  view: "focus",
  page: 2,
  pageSize: 25,
  ordinalOnPage: 3,
});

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
    approveHint?: ReactNode;
    approveTriggerRef?: React.RefObject<HTMLButtonElement | null>;
    corrections?: readonly CriterionCorrectionDraft[];
    decision?: SourcingResultsDecisionView | null;
    onDecided?: (decision: SourcingResultsDecisionView) => void;
    onPendingChange?: (pending: boolean) => void;
    rejectHint?: ReactNode;
    rejectTriggerRef?: React.RefObject<HTMLButtonElement | null>;
    review?: SourcingResultsReviewRunView | null;
    row?: SourcingResultsRowView;
  }> = {},
) {
  return renderWithIntl(
    <ReviewActionBar
      approveHint={props.approveHint}
      approveTriggerRef={props.approveTriggerRef}
      corrections={props.corrections ?? []}
      decision={props.decision ?? null}
      onDecided={props.onDecided ?? vi.fn()}
      onPendingChange={props.onPendingChange}
      presentation={presentation}
      rejectHint={props.rejectHint}
      rejectTriggerRef={props.rejectTriggerRef}
      review={props.review === undefined ? reviewRun : props.review}
      roleId={roleId}
      row={props.row ?? withReview()}
      runId={runId}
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

  it("prints the shortcut hints in the buttons, keeping each name", () => {
    renderBar({
      approveHint: <kbd aria-hidden="true">A</kbd>,
      rejectHint: <kbd aria-hidden="true">R</kbd>,
    });
    expect(
      screen.getByRole("button", { name: "Approve and next" }),
    ).toHaveTextContent("Approve and nextA");
    expect(screen.getByRole("button", { name: "Reject" })).toHaveTextContent(
      "RejectR",
    );
  });

  it("reports a decision being saved to the view", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const onPendingChange = vi.fn();
    renderBar({ onPendingChange });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    await act(async () => {
      settle({ decision, status: "success" });
    });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("posts the same fence fields the card does", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const decided = withReview();
    renderBar({ row: decided });
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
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
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(onDecided).toHaveBeenCalledExactlyOnceWith(decision);
  });

  it("stores where the candidate sat in the Focus view (PRO-344)", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    renderBar();
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(
      Object.fromEntries(
        (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
      ),
    ).toMatchObject({
      contextBand: "match",
      contextReview: "undecided",
      contextView: "focus",
      contextPage: "2",
      contextPageSize: "25",
      contextOrdinalOnPage: "3",
    });
  });

  it("sends the verdicts the Member disagreed with beside the decision (PRO-347)", async () => {
    mocks.approve.mockResolvedValue({ decision, status: "success" });
    const draft: CriterionCorrectionDraft = {
      criterionEvaluationId: "99999999-9999-4999-8999-999999999999",
      humanVerdict: "partly",
      note: "Adjacent work only.",
    };
    renderBar({ corrections: [draft] });
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    const posted = Object.fromEntries(
      (mocks.approve.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(JSON.parse(String(posted.criterionCorrections))).toEqual([draft]);
  });

  it("hands the two triggers to a keyboard shortcut", () => {
    const approveTriggerRef = createRef<HTMLButtonElement>();
    const rejectTriggerRef = createRef<HTMLButtonElement>();
    renderBar({ approveTriggerRef, rejectTriggerRef });
    expect(approveTriggerRef.current).toBe(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(rejectTriggerRef.current).toBe(
      screen.getByRole("button", { name: "Reject" }),
    );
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
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(
      screen.getByRole("button", { name: "Retry same request" }),
    ).toBeInTheDocument();
    rerender(
      <ReviewActionBar
        corrections={[]}
        decision={null}
        onDecided={vi.fn()}
        presentation={presentation}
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
