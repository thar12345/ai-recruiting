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

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { CandidateDecisionControls } from "./candidate-decision-controls";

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
  criteria: [],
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

const presentation: SourcingResultsDecisionPresentation = Object.freeze({
  band: "match",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "cards",
  page: 2,
  pageSize: 25,
  ordinalOnPage: 3,
});
const contextFieldNames = [
  "contextBand",
  "contextCompany",
  "contextOrdinalOnPage",
  "contextPage",
  "contextPageSize",
  "contextReview",
  "contextScore",
  "contextShownAt",
  "contextTier",
  "contextView",
  "contextFirstReasonCode",
  "contextDialogOpenedAt",
];

function render(
  row: SourcingResultsReviewRowView = reviewable,
  onDecided: (decision: SourcingResultsDecisionView) => void = vi.fn(),
  corrections: readonly CriterionCorrectionDraft[] = [],
  approveLabel?: string,
) {
  return renderWithIntl(
    <CandidateDecisionControls
      approveLabel={approveLabel}
      corrections={corrections}
      onDecided={onDecided}
      presentation={presentation}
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

async function openApproveDialog() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  });
  return screen.findByRole("dialog");
}

/** Opens the dialog, picks tags in the order given and presses its Approve. */
async function clickApprove(tags: readonly string[] = ["Strong trajectory"]) {
  const dialog = await openApproveDialog();
  for (const tag of tags)
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: tag }));
    });
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
  });
}

beforeEach(() => {
  mocks.approve.mockReset();
  mocks.reject.mockReset();
});

describe("CandidateDecisionControls", () => {
  it("offers Approve and Reject on a reviewable pending row", () => {
    render();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("posts the row's verdict corrections as one JSON field", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "unavailable" });
    const drafts = [
      {
        criterionEvaluationId: "99999999-9999-4999-8999-999999999991",
        humanVerdict: "partly" as const,
        note: "Only adjacent work.",
      },
      {
        criterionEvaluationId: "99999999-9999-4999-8999-999999999992",
        humanVerdict: "not" as const,
        note: null,
      },
    ];
    render(reviewable, vi.fn(), drafts);
    await clickApprove();
    expect(JSON.parse(String(submission(0).criterionCorrections))).toEqual(
      drafts,
    );
  });

  it("offers the same controls on a skipped row, which reads as undecided", () => {
    render({ ...reviewable, reviewDisposition: "skipped" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("posts the nine fence fields, the twelve context fields and the reason, then shows the stored decision in place of the buttons", async () => {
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
        "criterionCorrections",
        "reasonCodes",
        "reasonCatalogVersion",
        "reasonText",
        ...contextFieldNames,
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
      criterionCorrections: "[]",
    });
    expect(posted.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    expect(posted).toMatchObject({
      contextBand: "match",
      contextCompany: "",
      contextOrdinalOnPage: "3",
      contextPage: "2",
      contextPageSize: "25",
      contextReview: "all",
      contextScore: "all",
      contextTier: "all",
      contextView: "cards",
    });
    expect(posted.contextShownAt).toMatch(/^[1-9][0-9]{12}$/u);
    expect(posted.contextDialogOpenedAt).toMatch(/^[1-9][0-9]{12}$/u);
    expect(posted).toMatchObject({
      contextFirstReasonCode: "strong_trajectory",
      reasonCodes: "strong_trajectory",
      reasonCatalogVersion: "2",
      reasonText: "",
    });

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      "Saving approval…",
    );
    expect(
      within(dialog).getByRole("button", { name: "Approve" }),
    ).toBeDisabled();
    expect(onDecided).not.toHaveBeenCalled();

    await act(async () => {
      settle({ status: "success", decision: approvedDecision });
    });
    expect(screen.queryByRole("dialog")).toBeNull();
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

  it("names the Approve trigger with the label it is given, and the dialog keeps its own buttons", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: approvedDecision,
    });
    render(reviewable, vi.fn(), [], "Approve and next");
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    await approveThroughDialog(
      screen.getByRole("button", { name: "Approve and next" }),
    );
    expect(mocks.approve).toHaveBeenCalledOnce();
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
  });

  it("hands both triggers to the caller for a keyboard shortcut", () => {
    const approve = createRef<HTMLButtonElement>();
    const reject = createRef<HTMLButtonElement>();
    renderWithIntl(
      <CandidateDecisionControls
        approveTriggerRef={approve}
        presentation={presentation}
        reasons={reasons}
        rejectTriggerRef={reject}
        roleId={roleId}
        row={reviewable}
        runId={runId}
      />,
    );
    expect(approve.current).toBe(
      screen.getByRole("button", { name: "Approve" }),
    );
    expect(reject.current).toBe(screen.getByRole("button", { name: "Reject" }));
  });

  it("prints a hint after each trigger's label without renaming it", () => {
    renderWithIntl(
      <CandidateDecisionControls
        approveHint={<kbd aria-hidden="true">A</kbd>}
        presentation={presentation}
        reasons={reasons}
        rejectHint={<kbd aria-hidden="true">R</kbd>}
        roleId={roleId}
        row={reviewable}
        runId={runId}
      />,
    );
    expect(screen.getByRole("button", { name: "Approve" })).toHaveTextContent(
      "ApproveA",
    );
    expect(screen.getByRole("button", { name: "Reject" })).toHaveTextContent(
      "RejectR",
    );
  });

  it("prints no hint unless one is given", () => {
    render();
    expect(document.querySelector("kbd")).toBeNull();
  });

  it("reports pending while an approval is being saved, then settled", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const onPendingChange = vi.fn();
    renderWithIntl(
      <CandidateDecisionControls
        onPendingChange={onPendingChange}
        presentation={presentation}
        reasons={reasons}
        roleId={roleId}
        row={reviewable}
        runId={runId}
      />,
    );
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    await clickApprove();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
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
    const onPendingChange = vi.fn();
    const { unmount } = renderWithIntl(
      <CandidateDecisionControls
        onPendingChange={onPendingChange}
        presentation={presentation}
        reasons={reasons}
        roleId={roleId}
        row={reviewable}
        runId={runId}
      />,
    );
    await clickApprove();
    expect(onPendingChange).toHaveBeenLastCalledWith(true);
    unmount();
    expect(onPendingChange).toHaveBeenLastCalledWith(false);
    await act(async () => {
      settle({ status: "error", code: "unavailable" });
    });
  });

  it("folds an approval's reason into the badge", () => {
    render({
      ...reviewable,
      decision: { ...approvedDecision, reasonText: "Strong trajectory" },
      reviewable: false,
      reviewDisposition: "approved",
      unavailableReason: "already_decided",
    });
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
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

  it("shows the stored decision by name after a conflict, inside the dialog", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior" },
    });
    render();
    await clickApprove();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "This candidate was already rejected: Too senior",
      ),
    ).toBeVisible();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Could not record the decision",
    );
    // A retry of the same approval cannot succeed once it is settled.
    expect(
      within(dialog).getByRole("button", { name: "Approve" }),
    ).toBeDisabled();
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
      within(screen.getByRole("dialog")).getByText(
        "This candidate was already approved.",
      ),
    ).toBeVisible();
  });

  it("links a superseded run to the newest run of the chat", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "superseded" });
    render();
    await clickApprove();
    expect(
      within(screen.getByRole("dialog")).getByRole("link", {
        name: "Go to the newest run",
      }),
    ).toHaveAttribute("href", `/roles/${roleId}/sourcing?thread=${threadId}`);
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
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
  });

  it("regenerates the key after a definitive refusal", async () => {
    mocks.approve
      .mockResolvedValueOnce({ status: "error", code: "forbidden" })
      .mockResolvedValueOnce({ status: "error", code: "forbidden" });
    render();
    await clickApprove();
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByText(
        "Your Member access changed. Reload before continuing.",
      ),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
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
    const rejection = Object.fromEntries(
      (mocks.reject.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(rejection).toMatchObject({
      contextBand: "match",
      contextOrdinalOnPage: "3",
      contextPage: "2",
      contextView: "cards",
    });
    expect(rejection.contextShownAt).toMatch(/^[1-9][0-9]{12}$/u);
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
