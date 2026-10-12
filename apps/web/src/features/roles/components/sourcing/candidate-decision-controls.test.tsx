import { act, fireEvent, screen, within } from "@testing-library/react";
import { createRef } from "react";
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
  SourcingResultsReviewRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import {
  CandidateDecisionControls,
  type CandidateDecisionShortcuts,
} from "./candidate-decision-controls";

const roleId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
const threadId = "99999999-9999-4999-8999-999999999999";
const brainItemId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const brainVersionId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const reasons = Object.freeze({
  brain: Object.freeze([
    Object.freeze({
      itemId: brainItemId,
      stableKey: "moves_too_often",
      text: "Moves too often",
    }),
  ]),
  brainVersionId,
  standardCatalogVersion: 1,
  standards: Object.freeze([
    "too_senior",
    "too_junior",
    "wrong_industry",
    "tenure_too_long",
    "already_done_exact_role",
  ] as const),
});
const reviewable: SourcingResultsReviewRowView = Object.freeze({
  resultId: "33333333-3333-4333-8333-333333333333",
  candidacyId: "44444444-4444-4444-8444-444444444444",
  profileSnapshotId: "55555555-5555-4555-8555-555555555555",
  strategyVersionId: "66666666-6666-4666-8666-666666666666",
  candidacyLockVersion: "0",
  reviewDisposition: "pending",
  reviewable: true,
  unavailableReason: null,
  decision: null,
  profile: null,
});
const approvedDecision: SourcingResultsDecisionView = Object.freeze({
  action: "approve",
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: null,
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: null,
});
const rejectedDecision: SourcingResultsDecisionView = Object.freeze({
  action: "reject",
  actorDisplayName: "Synthetic Operator",
  actorMemberId: "77777777-7777-4777-8777-777777777777",
  note: "Leadership scope",
  occurredAt: "2026-09-21T12:00:00.000Z",
  reasonText: "Too senior",
});

function render(
  row: SourcingResultsReviewRowView = reviewable,
  onDecided: (decision: SourcingResultsDecisionView) => void = vi.fn(),
  approveLabel?: string,
) {
  return renderWithIntl(
    <CandidateDecisionControls
      approveLabel={approveLabel}
      onDecided={onDecided}
      reasons={reasons}
      roleId={roleId}
      row={row}
      runId={runId}
      threadId={threadId}
    />,
  );
}

function submission(index: number) {
  const posted = mocks.approve.mock.calls[index]?.[1] as FormData | undefined;
  if (posted === undefined) throw new Error("Expected an approve request.");
  return Object.fromEntries(posted.entries());
}

async function clickApprove() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  });
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
});

describe("CandidateDecisionControls shortcuts", () => {
  function renderWithShortcuts(onPendingChange = vi.fn()) {
    const approveFormRef = createRef<HTMLFormElement>();
    const rejectTriggerRef = createRef<HTMLButtonElement>();
    const shortcuts: CandidateDecisionShortcuts = {
      approveFormRef,
      approveHint: (
        <kbd aria-hidden="true" data-testid="approve-hint">
          A
        </kbd>
      ),
      onPendingChange,
      rejectHint: (
        <kbd aria-hidden="true" data-testid="reject-hint">
          R
        </kbd>
      ),
      rejectTriggerRef,
    };
    const result = renderWithIntl(
      <CandidateDecisionControls
        reasons={reasons}
        roleId={roleId}
        row={reviewable}
        runId={runId}
        shortcuts={shortcuts}
        threadId={threadId}
      />,
    );
    return { ...result, approveFormRef, onPendingChange, rejectTriggerRef };
  }

  it("prints no hint and reaches no ref without shortcuts", () => {
    render();
    expect(document.querySelector("kbd")).toBeNull();
  });

  it("prints the hints inside the buttons and points the refs at the form and the trigger", () => {
    const { approveFormRef, rejectTriggerRef } = renderWithShortcuts();
    const approve = screen.getByRole("button", { name: "Approve" });
    const reject = screen.getByRole("button", { name: "Reject" });
    expect(within(approve).getByTestId("approve-hint")).toBeInTheDocument();
    expect(within(reject).getByTestId("reject-hint")).toBeInTheDocument();
    expect(approveFormRef.current).toBe(approve.closest("form"));
    expect(rejectTriggerRef.current).toBe(reject);
  });

  it("reports pending while an approval is being saved, then settled", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const { onPendingChange } = renderWithShortcuts();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    await clickApprove();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByTestId("approve-hint")).toBeNull();
    await act(async () => {
      settle({ status: "success", decision: approvedDecision });
    });
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
  });

  it("reports settled when the controls go away mid-save", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const { onPendingChange, unmount } = renderWithShortcuts();
    await clickApprove();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    await act(async () => {
      settle({ status: "error", code: "unavailable" });
    });
  });

  it("leaves no ref behind on a decided row", () => {
    const approveFormRef = createRef<HTMLFormElement>();
    const rejectTriggerRef = createRef<HTMLButtonElement>();
    renderWithIntl(
      <CandidateDecisionControls
        reasons={reasons}
        roleId={roleId}
        row={{
          ...reviewable,
          decision: approvedDecision,
          reviewable: false,
          reviewDisposition: "approved",
          unavailableReason: "already_decided",
        }}
        runId={runId}
        shortcuts={{
          approveFormRef,
          approveHint: null,
          onPendingChange: vi.fn(),
          rejectHint: null,
          rejectTriggerRef,
        }}
      />,
    );
    expect(approveFormRef.current).toBeNull();
    expect(rejectTriggerRef.current).toBeNull();
  });
});

describe("CandidateDecisionControls", () => {
  it("offers Approve and Reject on a reviewable pending row", () => {
    render();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("offers the same controls on a skipped row, which reads as undecided", () => {
    render({ ...reviewable, reviewDisposition: "skipped" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("posts exactly the nine fence fields, then shows the stored decision in place of the buttons", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const onDecided = vi.fn();
    render(reviewable, onDecided);
    await clickApprove();

    expect(mocks.approve).toHaveBeenCalledOnce();
    const posted = submission(0);
    expect(Object.keys(posted).sort()).toEqual(
      [
        "candidacyId",
        "expectedLockVersion",
        "expectedReviewDisposition",
        "idempotencyKey",
        "profileSnapshotId",
        "resultId",
        "roleId",
        "runId",
        "strategyVersionId",
      ].sort(),
    );
    expect(posted).toMatchObject({
      candidacyId: reviewable.candidacyId,
      expectedLockVersion: "0",
      expectedReviewDisposition: "pending",
      profileSnapshotId: reviewable.profileSnapshotId,
      resultId: reviewable.resultId,
      roleId,
      runId,
      strategyVersionId: reviewable.strategyVersionId,
    });
    expect(posted.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);

    const pendingButton = screen.getByRole("button", { name: "Approving…" });
    expect(pendingButton).toBeDisabled();
    expect(onDecided).not.toHaveBeenCalled();

    await act(async () => {
      settle({ status: "success", decision: approvedDecision });
    });
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
    expect(
      screen.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(onDecided).toHaveBeenCalledExactlyOnceWith(approvedDecision);
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("shows a stored approval without controls or an announcement", () => {
    render({
      ...reviewable,
      decision: approvedDecision,
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    });
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows a stored rejection with its reason, note, Member and date", () => {
    render({
      ...reviewable,
      decision: rejectedDecision,
      reviewable: false,
      reviewDisposition: "rejected",
      unavailableReason: "already_decided",
    });
    expect(
      screen.getByText("Rejected · Too senior — Leadership scope"),
    ).toBeVisible();
    expect(
      screen.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("reads a stored rejection with no saved reason as Rejected alone", () => {
    render({
      ...reviewable,
      decision: { ...rejectedDecision, note: null, reasonText: null },
      reviewable: false,
      reviewDisposition: "rejected",
      unavailableReason: "already_decided",
    });
    expect(screen.getByText("Rejected")).toBeVisible();
  });

  it("draws the stored decision with a decorative icon, not colour alone", () => {
    const { container } = render({
      ...reviewable,
      decision: approvedDecision,
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    });
    const badge = screen.getByText("Approved · in the Ready pool");
    expect(badge.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelectorAll("svg")).toHaveLength(1);
  });

  it("labels Approve with the label it is given and still reads Approving… while saving", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    render(reviewable, vi.fn(), "Approve and next");
    expect(
      screen.getByRole("button", { name: "Approve and next" }),
    ).toBeEnabled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve and next" }));
    });
    expect(screen.getByRole("button", { name: "Approving…" })).toBeDisabled();
    await act(async () => {
      settle({ status: "success", decision: approvedDecision });
    });
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
  });

  it("names a Member with no display name", () => {
    render({
      ...reviewable,
      decision: { ...approvedDecision, actorDisplayName: null },
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    });
    expect(screen.getByText("by a Member · Sep 21, 2026")).toBeVisible();
  });

  it("shows the stored decision by name after a conflict and removes the buttons", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior" },
    });
    render();
    await clickApprove();
    expect(
      screen.getByText("This candidate was already rejected: Too senior"),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("reads an existing approval after a conflict", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
    render();
    await clickApprove();
    expect(
      screen.getByText("This candidate was already approved."),
    ).toBeVisible();
  });

  it("links a superseded run to the newest run of the chat", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "superseded" });
    render();
    await clickApprove();
    expect(
      screen.getByRole("link", { name: "Go to the newest run" }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("retries an uncertain response under the same key and request", async () => {
    mocks.approve
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce({ status: "success", decision: approvedDecision });
    render();
    await clickApprove();
    expect(
      screen.getByText(/could not confirm whether the decision was recorded/u),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Retry same request" }),
      );
    });
    expect(submission(1)).toEqual(submission(0));
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
  });

  it("regenerates the key after a definitive refusal", async () => {
    mocks.approve
      .mockResolvedValueOnce({ status: "error", code: "forbidden" })
      .mockResolvedValueOnce({ status: "error", code: "forbidden" });
    render();
    await clickApprove();
    expect(
      screen.getByText("Your Member access changed. Reload before continuing."),
    ).toBeVisible();
    await clickApprove();
    expect(submission(1).idempotencyKey).not.toBe(submission(0).idempotencyKey);
    expect(submission(1)).toMatchObject({
      ...submission(0),
      idempotencyKey: submission(1).idempotencyKey,
    });
  });

  it.each([
    [
      "a row that is not reviewable",
      { reviewable: false, unavailableReason: "suppressed" as const },
    ],
    [
      "a row with no Candidacy",
      {
        candidacyId: null,
        reviewable: false,
        unavailableReason: "ineligible" as const,
      },
    ],
    ["a row with no lock version", { candidacyLockVersion: null }],
    [
      "a not-reviewable disposition",
      { reviewDisposition: "not_reviewable" as const },
    ],
  ])("renders nothing for %s", (_label, overrides) => {
    const { container } = render({ ...reviewable, ...overrides });
    expect(container).toBeEmptyDOMElement();
  });

  it("records a Reject through the dialog and shows it in place of the buttons", async () => {
    mocks.reject.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null },
    });
    const onDecided = vi.fn();
    render(reviewable, onDecided);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    expect(mocks.reject).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Rejected · Too senior")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(onDecided).toHaveBeenCalledOnce();
  });

  it("fills a Role Brain reason's words from the item the dialog offered", async () => {
    mocks.reject.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null, reasonText: null },
    });
    render();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Moves too often" }),
      );
    });
    expect(screen.getByText("Rejected · Moves too often")).toBeVisible();
  });
});
