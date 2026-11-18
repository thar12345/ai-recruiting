import { act, fireEvent, screen, within } from "@testing-library/react";
import { createRef, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approve: vi.fn(),
  reject: vi.fn(),
  switchToApproved: vi.fn(),
  switchToRejected: vi.fn(),
}));
const actions = {
  approve: (state: unknown, formData: FormData) =>
    mocks.approve(state, formData),
  reject: (state: unknown, formData: FormData) => mocks.reject(state, formData),
  switchToApproved: (state: unknown, formData: FormData) =>
    mocks.switchToApproved(state, formData),
  switchToRejected: (state: unknown, formData: FormData) =>
    mocks.switchToRejected(state, formData),
};

import type { CriterionCorrectionDraft } from "@/features/roles/criterion-verdict-corrections";
import type {
  SourcingResultsDecisionPresentation,
  SourcingResultsDecisionView,
  SourcingResultsReviewRowView,
} from "@/features/roles/sourcing-results-view-model";
import { renderWithIntl } from "@/test/render-with-intl";
import { approveThroughDialog } from "./approve-through-dialog";
import { CandidateDecisionControls } from "./candidate-decision-controls";
import { WithDecisionSaves } from "./results-test-harness";

const roleId = "11111111-1111-4111-8111-111111111111";
const runId = "22222222-2222-4222-8222-222222222222";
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
  decisionRow: null,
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
  kind: "page",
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
const chatPresentation: SourcingResultsDecisionPresentation = Object.freeze({
  kind: "chat",
  turnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  cardOrdinal: 3,
  cardsShown: 8,
  band: "near_miss",
  promptVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
});
const contextFieldNames = [
  "contextSchemaVersion",
  "contextConversationId",
  "contextToolCallId",
  "contextTurnId",
  "contextCardOrdinal",
  "contextCardsShown",
  "contextPromptVersionId",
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

/** The controls inside the queue a results screen mounts them in, with `row`
 * as the one candidate on the page. */
function renderControls(
  row: SourcingResultsReviewRowView,
  props: Partial<ComponentProps<typeof CandidateDecisionControls>> = {},
) {
  return renderWithIntl(
    <WithDecisionSaves
      actions={actions}
      rows={[{ fullName: "Jane Doe", resultId: row.resultId, review: row }]}
    >
      <CandidateDecisionControls
        presentation={presentation}
        reasons={reasons}
        roleId={roleId}
        row={row}
        runId={runId}
        {...props}
      />
    </WithDecisionSaves>,
  );
}

function render(
  row: SourcingResultsReviewRowView = reviewable,
  onConfirm: (resultId: string) => void = vi.fn(),
  corrections: readonly CriterionCorrectionDraft[] = [],
  approveLabel?: string,
) {
  return renderControls(row, { approveLabel, corrections, onConfirm });
}

/** The words the controls say, read from the one status region they own. */
const decisionStatus = () =>
  screen
    .getAllByRole("status")
    .find((region) => region.getAttribute("tabindex") === "-1");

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
  mocks.switchToApproved.mockReset();
  mocks.switchToRejected.mockReset();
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

  it("posts a duplicate's decision to the earlier row it is made on, and keeps it on this card (PRO-501)", async () => {
    mocks.approve.mockResolvedValue({
      status: "success",
      decision: approvedDecision,
    });
    const onConfirm = vi.fn();
    const duplicate: SourcingResultsReviewRowView = {
      ...reviewable,
      decisionRow: {
        resultId: "99999999-9999-4999-8999-999999999990",
        runId: "99999999-9999-4999-8999-99999999999a",
      },
    };
    render(duplicate, onConfirm);
    await clickApprove();

    expect(submission(0)).toMatchObject({
      candidacyId: reviewable.candidacyId,
      resultId: "99999999-9999-4999-8999-999999999990",
      runId: "99999999-9999-4999-8999-99999999999a",
    });
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(reviewable.resultId);
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
  });

  it("offers the same controls on a skipped row, which reads as undecided", () => {
    render({ ...reviewable, reviewDisposition: "skipped" });
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
  });

  it("posts the nine fence fields, the twelve context fields and the reason, and shows the decision at once in place of the buttons", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockImplementation(
      () => new Promise((resolve) => (settle = resolve)),
    );
    const onConfirm = vi.fn();
    render(reviewable, onConfirm);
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
      contextSchemaVersion: "2",
      contextConversationId: "",
      contextToolCallId: "",
      contextTurnId: "",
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

    // The server has not answered, and the decision is already on screen, as
    // the Member who made it, with no dialog and no controls.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
    expect(screen.getByText(/^by Synthetic Operator · /u)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(reviewable.resultId);
    expect(decisionStatus()).toHaveFocus();

    await act(async () => {
      settle({ status: "success", decision: approvedDecision });
    });
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
    expect(
      screen.getByText("by Synthetic Operator · Sep 21, 2026"),
    ).toBeVisible();
    expect(onConfirm).toHaveBeenCalledOnce();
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
    // Nothing was decided here, so nothing is announced or focused.
    expect(decisionStatus()).toBeUndefined();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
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
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
  });

  it("hands both triggers to the caller for a keyboard shortcut", () => {
    const approve = createRef<HTMLButtonElement>();
    const reject = createRef<HTMLButtonElement>();
    renderControls(reviewable, {
      approveTriggerRef: approve,
      rejectTriggerRef: reject,
    });
    expect(approve.current).toBe(
      screen.getByRole("button", { name: "Approve" }),
    );
    expect(reject.current).toBe(screen.getByRole("button", { name: "Reject" }));
  });

  it("prints a hint after each trigger's label without renaming it", () => {
    renderControls(reviewable, {
      approveHint: <kbd aria-hidden="true">A</kbd>,
      rejectHint: <kbd aria-hidden="true">R</kbd>,
    });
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

  it("puts the controls back with the stored decision named after a conflict", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior" },
    });
    render();
    await clickApprove();
    expect(screen.queryByRole("dialog")).toBeNull();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not record the decision");
    expect(alert).toHaveTextContent(
      "This candidate was already rejected: Too senior",
    );
    // The refused approval is not shown as a decision.
    expect(screen.queryByText(/^Approved/u)).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Reject" })).toBeEnabled();
    // Only an uncertain outcome can be retried.
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).toBeNull();
  });

  it("reads an existing approval after a conflict", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
    render();
    await clickApprove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This candidate was already approved.",
    );
  });

  it("shows another Member's stored decision beside the refusal once the page carries it", async () => {
    mocks.approve.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
    const stored = {
      ...reviewable,
      decision: { ...approvedDecision, actorDisplayName: "Second Reviewer" },
      reviewable: false,
      reviewDisposition: "approved" as const,
      unavailableReason: "already_decided" as const,
    };
    const { rerender } = renderControls(reviewable);
    await clickApprove();
    rerender(
      <WithDecisionSaves
        actions={actions}
        rows={[
          { fullName: "Jane Doe", resultId: stored.resultId, review: stored },
        ]}
      >
        <CandidateDecisionControls
          presentation={presentation}
          reasons={reasons}
          roleId={roleId}
          row={stored}
          runId={runId}
        />
      </WithDecisionSaves>,
    );
    expect(screen.getByText("by Second Reviewer · Sep 21, 2026")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This candidate was already approved.",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("links a superseded run to the Candidates tab", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "superseded" });
    render();
    await clickApprove();
    expect(
      await within(await screen.findByRole("alert")).findByRole("link", {
        name: "Go to the Candidates tab",
      }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates`);
  });

  it("tells a Member a suppressed person was not recorded, without offering a retry", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "suppressed" });
    render();
    await clickApprove();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This person is on a do-not-contact list for this Company, so the decision was not recorded.",
    );
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).toBeNull();
  });

  it("retries an uncertain response under the same key and request", async () => {
    mocks.approve
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce({ status: "success", decision: approvedDecision });
    render();
    await clickApprove();
    expect(
      await screen.findByText(
        /could not confirm whether the decision was recorded/u,
      ),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Retry same request" }),
      );
    });
    expect(mocks.approve).toHaveBeenCalledTimes(2);
    expect(submission(1)).toEqual(submission(0));
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("confirms again under a new key after a definitive refusal", async () => {
    mocks.approve
      .mockResolvedValueOnce({ status: "error", code: "forbidden" })
      .mockResolvedValueOnce({ status: "error", code: "forbidden" });
    render();
    await clickApprove();
    expect(
      await screen.findByText(
        "Your Member access changed. Reload before continuing.",
      ),
    ).toBeVisible();
    // The dialog comes back with the tag the refused decision carried.
    const dialog = await openApproveDialog();
    expect(
      within(dialog).getByRole("button", { name: "Strong trajectory" }),
    ).toHaveAttribute("aria-pressed", "true");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    expect(mocks.approve).toHaveBeenCalledTimes(2);
    expect(submission(1).idempotencyKey).not.toBe(submission(0).idempotencyKey);
    expect(submission(1)).toMatchObject({
      ...submission(0),
      contextDialogOpenedAt: expect.any(String),
      idempotencyKey: submission(1).idempotencyKey,
    });
  });

  it("offers an approval's note and tags again after a reason refusal", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "reason" });
    render();
    const dialog = await openApproveDialog();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Exact skill match" }),
      );
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      );
    });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Note" }), {
      target: { value: "Led the migration" },
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Pick between one and three tags",
    );
    const reopened = await openApproveDialog();
    expect(within(reopened).getByRole("textbox", { name: "Note" })).toHaveValue(
      "Led the migration",
    );
    for (const [name, pressed] of [
      ["Exact skill match", "true"],
      ["Strong trajectory", "true"],
      ["Other", "false"],
    ] as const)
      expect(within(reopened).getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        pressed,
      );
    // Sent again under a new key, with the first pick the Member made.
    await act(async () => {
      fireEvent.click(
        within(reopened).getByRole("button", { name: "Approve" }),
      );
    });
    expect(submission(1)).toMatchObject({
      contextFirstReasonCode: "exact_skill_match",
      reasonCodes: "exact_skill_match,strong_trajectory",
      reasonText: "Led the migration",
    });
    expect(submission(1).idempotencyKey).not.toBe(submission(0).idempotencyKey);
  });

  it("keeps a rejection's note for a stale Role Brain reason, as the refusal says", async () => {
    mocks.reject.mockResolvedValue({ status: "error", code: "stale_reason" });
    render();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Leadership scope" },
    });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Moves too often" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your picks and note are still here",
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const reopened = await screen.findByRole("dialog");
    expect(within(reopened).getByRole("textbox")).toHaveValue(
      "Leadership scope",
    );
    expect(
      within(reopened).getByRole("button", { name: "Moves too often" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("settles an uncertain save once the page stores the decision, and says nothing more", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "unavailable" });
    const stored = {
      ...reviewable,
      decision: approvedDecision,
      reviewable: false,
      reviewDisposition: "approved" as const,
      unavailableReason: "already_decided" as const,
    };
    const ui = (row: SourcingResultsReviewRowView) => (
      <WithDecisionSaves
        actions={actions}
        rows={[{ fullName: "Jane Doe", resultId: row.resultId, review: row }]}
      >
        <CandidateDecisionControls
          presentation={presentation}
          reasons={reasons}
          roleId={roleId}
          row={row}
          runId={runId}
        />
      </WithDecisionSaves>
    );
    const { rerender } = renderWithIntl(ui(reviewable));
    await clickApprove();
    expect(
      await screen.findByRole("button", { name: "Retry same request" }),
    ).toBeVisible();
    // A later refresh shows the write landed after all.
    rerender(ui(stored));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).toBeNull();
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
  });

  it("moves focus to what says why when a refusal brings the controls back", async () => {
    mocks.approve.mockResolvedValue({ status: "error", code: "forbidden" });
    render();
    await clickApprove();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveFocus();
  });

  it("leaves focus alone when the Member is already elsewhere", async () => {
    let settle: (value: unknown) => void = () => undefined;
    mocks.approve.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    renderWithIntl(
      <>
        <button type="button">elsewhere</button>
        <WithDecisionSaves
          actions={actions}
          rows={[
            {
              fullName: "Jane Doe",
              resultId: reviewable.resultId,
              review: reviewable,
            },
          ]}
        >
          <CandidateDecisionControls
            presentation={presentation}
            reasons={reasons}
            roleId={roleId}
            row={reviewable}
            runId={runId}
          />
        </WithDecisionSaves>
      </>,
    );
    await clickApprove();
    screen.getByRole("button", { name: "elsewhere" }).focus();
    await act(async () => {
      settle({ status: "error", code: "forbidden" });
    });
    expect(await screen.findByRole("alert")).not.toHaveFocus();
    expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus();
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
    // Only the queue's own announcement region is left.
    expect(
      container.querySelectorAll(":scope > :not([role=status])"),
    ).toHaveLength(0);
  });

  it("records a Reject through the dialog and shows it in place of the buttons", async () => {
    mocks.reject.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null },
    });
    const onConfirm = vi.fn();
    render(reviewable, onConfirm);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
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
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("posts where a chat card sat as version 3 fields", async () => {
    mocks.reject.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null },
    });
    renderControls(reviewable, { presentation: chatPresentation });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    const rejection = Object.fromEntries(
      (mocks.reject.mock.calls[0]?.[1] as FormData).entries(),
    );
    expect(rejection).toMatchObject({
      contextSchemaVersion: "3",
      contextConversationId: "",
      contextToolCallId: "",
      contextTurnId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      contextCardOrdinal: "3",
      contextCardsShown: "8",
      contextPromptVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      contextBand: "near_miss",
      contextView: "chat",
      contextPage: "",
      contextPageSize: "",
      contextOrdinalOnPage: "",
    });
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
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(screen.getByText("Rejected · Moves too often")).toBeVisible();
  });
});

const packPresentation: SourcingResultsDecisionPresentation = Object.freeze({
  kind: "pack_panel",
  band: "match",
  cardOrdinal: 2,
  cardsShown: 5,
  conversationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  promptVersionId: reviewable.strategyVersionId,
  toolCallId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb01",
  turnId: "cccccccc-cccc-4ccc-8ccc-cccccccccc01",
});
const reviewActionId = "dddddddd-dddd-4ddd-8ddd-dddddddddd01";
const approvedRow: SourcingResultsReviewRowView = Object.freeze({
  ...reviewable,
  candidacyLockVersion: "7",
  decision: approvedDecision,
  reviewable: false,
  reviewDisposition: "approved",
  unavailableReason: "already_decided",
});
const rejectedRow: SourcingResultsReviewRowView = Object.freeze({
  ...reviewable,
  candidacyLockVersion: "7",
  decision: rejectedDecision,
  reviewable: false,
  reviewDisposition: "rejected",
  unavailableReason: "already_decided",
});
const approvalOffer = Object.freeze({
  action: "approve" as const,
  candidacyLockVersion: "9",
  reviewActionId,
});
const rejectionOffer = Object.freeze({
  action: "reject" as const,
  candidacyLockVersion: "9",
  reviewActionId,
});

function renderSwitch(
  row: SourcingResultsReviewRowView,
  decisionSwitch: ComponentProps<
    typeof CandidateDecisionControls
  >["decisionSwitch"],
  props: Partial<ComponentProps<typeof CandidateDecisionControls>> = {},
) {
  return renderControls(row, {
    decisionSwitch,
    presentation: packPresentation,
    ...props,
  });
}
function switchSubmission(
  mock: typeof mocks.switchToApproved,
  index = 0,
): Record<string, FormDataEntryValue> {
  const posted = mock.mock.calls[index]?.[1] as FormData | undefined;
  if (posted === undefined) throw new Error("Expected a switch request.");
  return Object.fromEntries(posted.entries());
}
const changeButton = (name: "Change to approved" | "Change to rejected") =>
  screen.queryByRole("button", { name });

describe("changing a stored decision", () => {
  it("offers a stored approval a change to rejected, beside its badge, and nothing else", () => {
    renderSwitch(approvedRow, approvalOffer);
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
    expect(changeButton("Change to rejected")).toBeEnabled();
    expect(changeButton("Change to approved")).toBeNull();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });

  it("offers a stored rejection a change to approved", () => {
    renderSwitch(rejectedRow, rejectionOffer);
    expect(changeButton("Change to approved")).toBeEnabled();
    expect(changeButton("Change to rejected")).toBeNull();
  });

  it.each([
    ["no offer from the database", null],
    ["an offer for the other decision than the page shows", rejectionOffer],
  ])("offers no change for %s", (_label, offer) => {
    renderSwitch(approvedRow, offer);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers no change on an undecided row: the decide buttons stay", () => {
    renderSwitch(reviewable, approvalOffer);
    expect(changeButton("Change to rejected")).toBeNull();
    expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled();
  });

  it("changes an approval to a rejection with the same reasons, fenced to the decision the page showed, and does not move on", async () => {
    mocks.switchToRejected.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null },
    });
    const onConfirm = vi.fn();
    renderSwitch(approvedRow, approvalOffer, { onConfirm });
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Why are you changing this to rejected?",
      }),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });

    expect(mocks.switchToRejected).toHaveBeenCalledOnce();
    expect(mocks.reject).not.toHaveBeenCalled();
    expect(mocks.approve).not.toHaveBeenCalled();
    const posted = switchSubmission(mocks.switchToRejected);
    expect(posted).toMatchObject({
      candidacyId: reviewable.candidacyId,
      contextSchemaVersion: "5",
      contextView: "pack_panel",
      criterionCorrections: "[]",
      expectedLockVersion: "9",
      expectedReviewActionId: reviewActionId,
      profileSnapshotId: reviewable.profileSnapshotId,
      rejectionReasons: JSON.stringify([
        { kind: "standard", code: "too_senior", catalogVersion: 1 },
      ]),
      resultId: reviewable.resultId,
      roleId,
      runId,
      strategyVersionId: reviewable.strategyVersionId,
    });
    expect(posted).not.toHaveProperty("expectedReviewDisposition");
    expect(posted.idempotencyKey).toEqual(expect.any(String));
    // The saved decision replaces the badge and no change is offered while
    // the page still stores the superseded one.
    expect(screen.getByText("Rejected · Too senior")).toBeVisible();
    expect(changeButton("Change to approved")).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("changes an approval to a rejection with several reasons and a note, saved with Save", async () => {
    mocks.switchToRejected.mockResolvedValue({
      status: "success",
      decision: { ...rejectedDecision, note: null },
    });
    renderSwitch(approvedRow, approvalOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    for (const name of ["Too junior", "Too senior"])
      await act(async () => {
        fireEvent.click(within(dialog).getByRole("button", { name }));
      });
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Context" },
    });
    expect(mocks.switchToRejected).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    const posted = switchSubmission(mocks.switchToRejected);
    expect(JSON.parse(String(posted.rejectionReasons))).toEqual([
      { kind: "standard", code: "too_junior", catalogVersion: 1 },
      { kind: "standard", code: "too_senior", catalogVersion: 1 },
    ]);
    expect(posted).toMatchObject({
      contextFirstReasonCode: "too_junior",
      expectedReviewActionId: reviewActionId,
      reasonText: "Context",
    });
    expect(posted).not.toHaveProperty("reasonKind");
  });

  it("changes a rejection to an approval with tags and a note", async () => {
    mocks.switchToApproved.mockResolvedValue({
      status: "success",
      decision: { ...approvedDecision, reasonText: "Strong trajectory" },
    });
    renderSwitch(rejectedRow, rejectionOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to approved") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("heading", {
        name: "Why are you changing this to approved?",
      }),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    expect(mocks.switchToApproved).toHaveBeenCalledOnce();
    expect(switchSubmission(mocks.switchToApproved)).toMatchObject({
      expectedLockVersion: "9",
      expectedReviewActionId: reviewActionId,
      reasonCatalogVersion: "2",
      reasonCodes: "strong_trajectory",
    });
    expect(
      screen.getByText("Approved · Strong trajectory · in the Ready pool"),
    ).toBeVisible();
  });

  it("requires a reason for an approval, as the first approval does", async () => {
    renderSwitch(rejectedRow, rejectionOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to approved") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Approve" }),
    ).toBeDisabled();
    expect(mocks.switchToApproved).not.toHaveBeenCalled();
  });

  it("posts a repeat card's switch to the earlier row, naming the pack it was seen in", async () => {
    mocks.switchToRejected.mockResolvedValue({
      status: "success",
      decision: rejectedDecision,
    });
    renderSwitch(
      {
        ...approvedRow,
        decisionRow: {
          resultId: "99999999-9999-4999-8999-999999999990",
          runId: "99999999-9999-4999-8999-99999999999a",
        },
      },
      approvalOffer,
    );
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(switchSubmission(mocks.switchToRejected)).toMatchObject({
      contextPackId: runId,
      contextPackResultId: reviewable.resultId,
      resultId: "99999999-9999-4999-8999-999999999990",
      runId: "99999999-9999-4999-8999-99999999999a",
    });
  });

  it("puts the stored decision back and says why when the change is refused, then offers it again with the fresh fence", async () => {
    mocks.switchToRejected.mockResolvedValue({
      status: "error",
      code: "published",
    });
    renderSwitch(approvedRow, approvalOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not change the decision");
    expect(alert).toHaveTextContent(
      "This candidate is already published to a campaign, so an approval can no longer be changed to a rejection.",
    );
    expect(screen.getByText("Approved · in the Ready pool")).toBeVisible();
    expect(screen.queryByText(/^Rejected/u)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Retry same request" }),
    ).toBeNull();
    expect(changeButton("Change to rejected")).toBeEnabled();
  });

  it("says where the candidate stands after a conflict", async () => {
    mocks.switchToApproved.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
    renderSwitch(rejectedRow, rejectionOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to approved") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This candidate was already approved.",
    );
  });

  it("says someone else changed the candidate when a conflict leaves the old decision", async () => {
    mocks.switchToApproved.mockResolvedValue({
      status: "error",
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior" },
    });
    renderSwitch(rejectedRow, rejectionOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to approved") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Another reviewer or workflow changed this candidate.",
    );
    expect(alert).not.toHaveTextContent("already rejected");
  });

  it("retries an uncertain change under the same key and request", async () => {
    mocks.switchToRejected
      .mockResolvedValueOnce({ status: "error", code: "unavailable" })
      .mockResolvedValueOnce({
        status: "success",
        decision: { ...rejectedDecision, note: null },
      });
    renderSwitch(approvedRow, approvalOffer);
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(
      await screen.findByText(
        /could not confirm whether the change was recorded/u,
      ),
    ).toBeVisible();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Retry same request" }),
      );
    });
    expect(mocks.switchToRejected).toHaveBeenCalledTimes(2);
    expect(switchSubmission(mocks.switchToRejected, 1)).toEqual(
      switchSubmission(mocks.switchToRejected, 0),
    );
    expect(screen.getByText("Rejected · Too senior")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("hands no trigger to a keyboard shortcut for a decided row", () => {
    const approveRef = createRef<HTMLButtonElement>();
    const rejectRef = createRef<HTMLButtonElement>();
    renderSwitch(approvedRow, approvalOffer, {
      approveTriggerRef: approveRef,
      rejectTriggerRef: rejectRef,
    });
    expect(approveRef.current).toBeNull();
    expect(rejectRef.current).toBeNull();
  });

  it("sends the row's verdict corrections with the switch", async () => {
    mocks.switchToRejected.mockResolvedValue({
      status: "success",
      decision: rejectedDecision,
    });
    renderSwitch(approvedRow, approvalOffer, {
      corrections: [
        {
          criterionEvaluationId: "88888888-8888-4888-8888-888888888888",
          humanVerdict: "partly",
          note: null,
        },
      ],
    });
    await act(async () => {
      fireEvent.click(changeButton("Change to rejected") as HTMLElement);
    });
    const dialog = await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Too senior" }),
      );
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    });
    expect(
      JSON.parse(
        String(switchSubmission(mocks.switchToRejected).criterionCorrections),
      ),
    ).toEqual([
      {
        criterionEvaluationId: "88888888-8888-4888-8888-888888888888",
        humanVerdict: "partly",
        note: null,
      },
    ]);
  });
});
