import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { candidateReviewApprovalReasonLabels } from "@provena/domain";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";
import { CandidateDecisionDialog } from "./candidate-decision-dialog";

const common = Object.freeze({
  roleId: "11111111-1111-4111-8111-111111111111",
  runId: "22222222-2222-4222-8222-222222222222",
  resultId: "33333333-3333-4333-8333-333333333333",
  candidacyId: "44444444-4444-4444-8444-444444444444",
  profileSnapshotId: "55555555-5555-4555-8555-555555555555",
  strategyVersionId: "66666666-6666-4666-8666-666666666666",
  expectedLockVersion: "0",
  expectedReviewDisposition: "pending" as const,
  criterionCorrections: JSON.stringify([
    {
      criterionEvaluationId: "99999999-9999-4999-8999-999999999999",
      humanVerdict: "partly",
      note: "Only adjacent work.",
    },
  ]),
  contextSchemaVersion: "2",
  contextConversationId: "",
  contextToolCallId: "",
  contextTurnId: "",
  contextCardOrdinal: "",
  contextCardsShown: "",
  contextPromptVersionId: "",
  contextBand: "match",
  contextReview: "all",
  contextTier: "all",
  contextScore: "all",
  contextCompany: "",
  contextView: "cards",
  contextPage: "1",
  contextPageSize: "25",
  contextOrdinalOnPage: "4",
});
const reasons = Object.freeze({
  brain: Object.freeze([]),
  brainVersionId: null,
  standardCatalogVersion: 1,
  standards: Object.freeze(["too_senior", "too_junior"] as const),
});
const labels = englishMessages.Product.Role.sourcing.results.decision;
const tagLabels = labels.approveDialog.tags;

const decisionActor = Object.freeze({
  displayName: "Synthetic Operator",
  memberId: "77777777-7777-4777-8777-777777777777",
});
const onConfirm = vi.fn();

function renderApprove() {
  return renderWithIntl(
    <CandidateDecisionDialog
      actor={decisionActor}
      common={common}
      onConfirm={onConfirm}
      readShownAt={() => "1790000000000"}
      variant="approve"
    />,
  );
}

function renderReject(readShownAt: () => string = () => "") {
  return renderWithIntl(
    <CandidateDecisionDialog
      actor={decisionActor}
      common={common}
      onConfirm={onConfirm}
      readShownAt={readShownAt}
      reasons={reasons}
      variant="reject"
    />,
  );
}

async function openApprove() {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
  });
  return screen.findByRole("dialog");
}

async function press(dialog: HTMLElement, name: string) {
  await act(async () => {
    fireEvent.click(within(dialog).getByRole("button", { name }));
  });
}

/** The request the dialog handed over for the nth confirmation. */
const posted = (index = 0) =>
  Object.fromEntries((onConfirm.mock.calls[index]?.[0] as FormData).entries());
/** The decision it showed in the meantime. */
const shown = (index = 0) => onConfirm.mock.calls[index]?.[1];

beforeEach(() => {
  onConfirm.mockReset();
});

describe("approval tags in the catalogue", () => {
  it("are the words the database stores", () => {
    expect(tagLabels).toEqual(candidateReviewApprovalReasonLabels);
  });
});

describe("CandidateDecisionDialog approve variant", () => {
  it("opens with no tag selected, Approve disabled and the first tag focused", async () => {
    renderApprove();
    const dialog = await openApprove();
    const group = within(dialog).getByRole("group", { name: "Reasons" });
    const chips = within(group).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(
      Object.values(tagLabels),
    );
    for (const chip of chips)
      expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(
      within(dialog).getByRole("button", { name: "Approve" }),
    ).toBeDisabled();
    await waitFor(() => expect(chips[0]).toHaveFocus());
    expect(
      within(dialog).getByRole("heading", {
        name: "Why are you approving this candidate?",
      }),
    ).toBeVisible();
    expect(
      within(dialog).getByText(/Space selects a tag, Enter approves/u),
    ).toBeVisible();
  });

  it("keeps Approve disabled until a tag is picked and again when it is unpicked", async () => {
    renderApprove();
    const dialog = await openApprove();
    const approve = within(dialog).getByRole("button", { name: "Approve" });
    await press(dialog, "Exact skill match");
    expect(approve).toBeEnabled();
    expect(
      within(dialog).getByRole("button", { name: "Exact skill match" }),
    ).toHaveAttribute("aria-pressed", "true");
    await press(dialog, "Exact skill match");
    expect(approve).toBeDisabled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("allows three tags and disables the others until one is unpicked", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    await press(dialog, "Exact skill match");
    await press(dialog, "Near miss worth a look");
    expect(
      within(dialog).getByRole("button", { name: "Other" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Target company match" }),
    ).toBeDisabled();
    expect(within(dialog).getByText(/You picked 3 tags/u)).toBeVisible();
    await press(dialog, "Exact skill match");
    expect(within(dialog).getByRole("button", { name: "Other" })).toBeEnabled();
  });

  it("requires a note for Other", async () => {
    renderApprove();
    const dialog = await openApprove();
    const approve = within(dialog).getByRole("button", { name: "Approve" });
    const note = within(dialog).getByRole("textbox", { name: "Note" });
    expect(within(dialog).getByText("Optional.")).toBeVisible();
    expect(note).not.toBeRequired();
    await press(dialog, "Other");
    expect(approve).toBeDisabled();
    expect(note).toBeRequired();
    expect(
      within(dialog).getByText("A note is required when you pick Other."),
    ).toBeVisible();
    fireEvent.change(note, { target: { value: "   " } });
    expect(approve).toBeDisabled();
    fireEvent.change(note, { target: { value: "Referred by a peer" } });
    expect(approve).toBeEnabled();
    expect(within(dialog).getByText("18 of 2,000 characters")).toBeVisible();
  });

  it("posts the tags in pick order with the note and the first pick", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Exact skill match");
    await press(dialog, "Strong trajectory");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Note" }), {
      target: { value: "Led the migration" },
    });
    await press(dialog, "Approve");
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(posted()).toMatchObject({
      ...common,
      reasonCodes: "exact_skill_match,strong_trajectory",
      reasonCatalogVersion: "2",
      reasonText: "Led the migration",
      contextFirstReasonCode: "exact_skill_match",
      contextShownAt: "1790000000000",
    });
    expect(posted().idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    expect(Number(posted().contextDialogOpenedAt)).toBeGreaterThan(1.7e12);
    // The dialog closes on its own and shows the decision it was asked for.
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(shown()).toEqual({
      action: "approve",
      actorDisplayName: "Synthetic Operator",
      actorMemberId: decisionActor.memberId,
      note: "Led the migration",
      occurredAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/u),
      reasonText: "Exact skill match, Strong trajectory",
    });
  });

  it("remembers the first pick even after it is unpicked", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    await press(dialog, "Other");
    await press(dialog, "Strong trajectory");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Note" }), {
      target: { value: "Context" },
    });
    await press(dialog, "Approve");
    expect(posted()).toMatchObject({
      reasonCodes: "other",
      contextFirstReasonCode: "strong_trajectory",
    });
  });

  it("confirms with Enter on a tag once the reason is valid, and never toggles", async () => {
    renderApprove();
    const dialog = await openApprove();
    const first = within(dialog).getByRole("button", {
      name: "Strong trajectory",
    });
    let notCancelled = true;
    await act(async () => {
      notCancelled = fireEvent.keyDown(first, { key: "Enter" });
    });
    expect(notCancelled).toBe(false);
    expect(first).toHaveAttribute("aria-pressed", "false");
    expect(onConfirm).not.toHaveBeenCalled();

    await press(dialog, "Strong trajectory");
    await act(async () => {
      fireEvent.keyDown(first, { key: "Enter" });
    });
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(posted().reasonCodes).toBe("strong_trajectory");
  });

  it("keeps Enter in the note for a new line", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    await act(async () => {
      fireEvent.keyDown(within(dialog).getByRole("textbox", { name: "Note" }), {
        key: "Enter",
      });
    });
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("cancels with Escape and starts the next opening with nothing selected", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Note" }), {
      target: { value: "Draft" },
    });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "Escape" });
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();

    const reopened = await openApprove();
    expect(
      within(reopened).getByRole("button", { name: "Strong trajectory" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(within(reopened).getByRole("textbox", { name: "Note" })).toHaveValue(
      "",
    );
    expect(
      within(reopened).getByRole("button", { name: "Approve" }),
    ).toBeDisabled();
  });

  it("cancels with the Cancel button", async () => {
    renderApprove();
    const dialog = await openApprove();
    // The corner close button carries the same name; the footer one has text.
    const footerCancel = within(dialog)
      .getAllByRole("button", { name: "Cancel" })
      .find((button) => button.textContent === "Cancel");
    await act(async () => {
      fireEvent.click(footerCancel!);
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("gives every confirmation its own idempotency key and starts each opening empty", async () => {
    renderApprove();
    for (let confirmation = 0; confirmation < 2; confirmation += 1) {
      const dialog = await openApprove();
      expect(
        within(dialog).getByRole("button", { name: "Strong trajectory" }),
      ).toHaveAttribute("aria-pressed", "false");
      await press(dialog, "Strong trajectory");
      await press(dialog, "Approve");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    }
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(posted(1).idempotencyKey).toMatch(/^[0-9a-f-]{36}$/u);
    expect(posted(1).idempotencyKey).not.toBe(posted(0).idempotencyKey);
    expect(posted(1)).toMatchObject({
      ...common,
      reasonCodes: "strong_trajectory",
    });
  });

  it("does not wait for the server: it closes at once and shows no saving state of its own", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    await press(dialog, "Approve");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("a refused decision's words", () => {
  it("come back into an approval once, as the refusal arrives, and later edits are the Member's own", async () => {
    const refused = new FormData();
    refused.set("reasonCodes", "exact_skill_match,not_a_tag,strong_trajectory");
    refused.set("reasonText", "Led the migration");
    const ui = (seed: FormData | undefined) => (
      <CandidateDecisionDialog
        actor={decisionActor}
        common={common}
        onConfirm={onConfirm}
        readShownAt={() => "1790000000000"}
        seed={seed}
        variant="approve"
      />
    );
    const { rerender } = renderWithIntl(ui(undefined));
    rerender(ui(refused));
    const dialog = await openApprove();
    expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue(
      "Led the migration",
    );
    for (const [name, pressed] of [
      ["Exact skill match", "true"],
      ["Strong trajectory", "true"],
      ["Near miss worth a look", "false"],
    ] as const)
      expect(within(dialog).getByRole("button", { name })).toHaveAttribute(
        "aria-pressed",
        pressed,
      );
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Note" }), {
      target: { value: "Edited" },
    });
    rerender(ui(refused));
    expect(within(dialog).getByRole("textbox", { name: "Note" })).toHaveValue(
      "Edited",
    );
  });

  it("come back into a rejection as its note", async () => {
    const refused = new FormData();
    refused.set("reasonText", "Leadership scope");
    renderWithIntl(
      <CandidateDecisionDialog
        actor={decisionActor}
        common={common}
        onConfirm={onConfirm}
        readShownAt={() => ""}
        reasons={reasons}
        seed={refused}
        variant="reject"
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    expect(
      within(await screen.findByRole("dialog")).getByRole("textbox"),
    ).toHaveValue("Leadership scope");
  });
});

describe("verdict corrections", () => {
  it("travel with an approval exactly as the row sent them", async () => {
    renderApprove();
    const dialog = await openApprove();
    await press(dialog, "Strong trajectory");
    await press(dialog, "Approve");
    expect(posted().criterionCorrections).toBe(common.criterionCorrections);
  });

  it("travel with a rejection exactly as the row sent them", async () => {
    renderReject();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await press(dialog, "Too senior");
    expect(posted().criterionCorrections).toBe(common.criterionCorrections);
  });
});

describe("CandidateDecisionDialog reject variant", () => {
  it("posts the standard as the first reason with the dialog's open time", async () => {
    renderReject(() => "1790000000000");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    await press(dialog, "Too senior");
    const rejection = posted();
    expect(rejection).toMatchObject({
      reasonKind: "standard",
      reasonCode: "too_senior",
      reasonCatalogVersion: "1",
      contextFirstReasonCode: "too_senior",
    });
    expect(Number(rejection.contextDialogOpenedAt)).toBeGreaterThan(1.7e12);
  });

  it("posts no first reason for a custom reason", async () => {
    renderReject();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "Not a fit" },
    });
    await press(dialog, "Save");
    expect(posted()).toMatchObject({
      reasonKind: "custom",
      reasonText: "Not a fit",
      contextFirstReasonCode: "",
      contextShownAt: "",
    });
    expect(shown()).toMatchObject({
      action: "reject",
      note: null,
      reasonText: "Not a fit",
    });
  });

  it("shows a standard with its note, and a Role Brain reason in its own words", async () => {
    renderWithIntl(
      <CandidateDecisionDialog
        actor={decisionActor}
        common={common}
        onConfirm={onConfirm}
        readShownAt={() => ""}
        reasons={{
          ...reasons,
          brain: [
            {
              itemId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
              stableKey: "moves_too_often",
              text: "Moves too often",
            },
          ],
          brainVersionId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        }}
        variant="reject"
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    let dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "  Leadership scope  " },
    });
    await press(dialog, "Too senior");
    expect(shown(0)).toMatchObject({
      note: "Leadership scope",
      reasonText: "Too senior",
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    dialog = await screen.findByRole("dialog");
    await press(dialog, "Moves too often");
    expect(posted(1)).toMatchObject({
      reasonItemId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      reasonKind: "brain",
    });
    expect(shown(1)).toMatchObject({
      note: null,
      reasonText: "Moves too often",
    });
  });

  it("keeps the dialog open and says why when the words are too long for the command", async () => {
    renderReject();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    });
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox"), {
      target: { value: "x".repeat(2_001) },
    });
    await press(dialog, "Too senior");
    expect(onConfirm).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Enter a reason no longer than 2,000 characters",
    );
  });
});
