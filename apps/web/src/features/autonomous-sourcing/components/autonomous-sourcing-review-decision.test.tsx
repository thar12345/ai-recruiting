import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  decisionId,
  resultId,
  roleId,
} from "../autonomous-sourcing-review-test-fixtures";
import {
  AutonomousSourcingReviewDecision,
  type AutonomousSourcingReviewSubmission,
} from "./autonomous-sourcing-review-decision";

const copy = englishMessages.Product.AutonomousSourcing.role.review.decision;

function setup(
  props: Partial<Parameters<typeof AutonomousSourcingReviewDecision>[0]> = {},
) {
  const onSubmit =
    vi.fn<(submission: AutonomousSourcingReviewSubmission) => void>();
  renderWithIntl(
    <AutonomousSourcingReviewDecision
      fullName="Zed Quillfeather"
      getDwellMs={() => 4_200}
      onSubmit={onSubmit}
      pending={false}
      resultId={resultId}
      roleId={roleId}
      {...props}
    />,
  );
  return onSubmit;
}

const fieldsOf = (submission: AutonomousSourcingReviewSubmission) =>
  Object.fromEntries(
    Array.from(submission.formData.entries()).map(([key, value]) => [
      key,
      String(value),
    ]),
  );

describe("AutonomousSourcingReviewDecision", () => {
  it("offers Approve and Reject at a touch-sized height and opens nothing until one is chosen", () => {
    setup();

    expect(screen.getByRole("button", { name: copy.approve })).toHaveClass(
      "min-h-11",
    );
    expect(screen.getByRole("button", { name: copy.reject })).toHaveClass(
      "min-h-11",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("approves with no reason and no note", () => {
    const onSubmit = setup();

    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));

    expect(onSubmit).toHaveBeenCalledOnce();
    const submission = onSubmit.mock.calls[0]![0];
    expect(submission.decision).toBe("approved");
    expect(submission.fullName).toBe("Zed Quillfeather");
    expect(fieldsOf(submission)).toEqual({
      dwellMs: "4200",
      expectedDecisionId: "",
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      note: "",
      quickPicks: "",
      resultId,
      roleId,
    });
  });

  it("offers only the approval picks on an approval and the rejection picks on a rejection, Other on both", () => {
    setup();

    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    expect(
      screen
        .getAllByRole("button", { pressed: false })
        .map((b) => b.textContent),
    ).toEqual([
      copy.picks.great_fit,
      copy.picks.strong_company,
      copy.picks.other,
    ]);

    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    fireEvent.click(screen.getByRole("button", { name: copy.reject }));
    expect(
      screen
        .getAllByRole("button", { pressed: false })
        .map((b) => b.textContent),
    ).toEqual([
      copy.picks.wrong_level,
      copy.picks.wrong_background,
      copy.picks.wrong_company_type,
      copy.picks.company_too_strong,
      copy.picks.job_hopper,
      copy.picks.location,
      copy.picks.other,
    ]);
  });

  it("posts Company too strong as a reject pick", () => {
    const onSubmit = setup();

    fireEvent.click(screen.getByRole("button", { name: copy.reject }));
    fireEvent.click(
      screen.getByRole("button", { name: copy.picks.company_too_strong }),
    );
    fireEvent.click(screen.getByRole("button", { name: copy.confirmReject }));

    expect(fieldsOf(onSubmit.mock.calls[0]![0]).quickPicks).toBe(
      "company_too_strong",
    );
  });

  it("holds Reject back until a pick or a note exists", () => {
    const onSubmit = setup();

    fireEvent.click(screen.getByRole("button", { name: copy.reject }));
    const confirm = screen.getByRole("button", { name: copy.confirmReject });
    expect(confirm).toBeDisabled();
    expect(screen.getByText(copy.needReason)).toBeInTheDocument();
    fireEvent.click(confirm);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "   " } });
    expect(confirm).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Not a fit" },
    });
    expect(confirm).toBeEnabled();
    expect(screen.queryByText(copy.needReason)).not.toBeInTheDocument();
  });

  it("enables Reject for a pick alone and posts the picks in a field and the note beside them", () => {
    const onSubmit = setup();

    fireEvent.click(screen.getByRole("button", { name: copy.reject }));
    fireEvent.click(
      screen.getByRole("button", { name: copy.picks.wrong_level }),
    );
    fireEvent.click(screen.getByRole("button", { name: copy.picks.location }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmReject }));

    const fields = fieldsOf(onSubmit.mock.calls[0]![0]);
    expect(onSubmit.mock.calls[0]![0].decision).toBe("rejected");
    expect((fields.quickPicks ?? "").split(",").sort()).toEqual([
      "location",
      "wrong_level",
    ]);
    expect(fields).not.toHaveProperty("expectedDecisionId");
  });

  it("needs a note when Other is picked, on either side", () => {
    setup();

    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    fireEvent.click(screen.getByRole("button", { name: copy.picks.other }));
    const confirm = screen.getByRole("button", { name: copy.confirmApprove });
    expect(confirm).toBeDisabled();
    expect(screen.getByText(copy.needNote)).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Spoke at a conference" },
    });
    expect(confirm).toBeEnabled();
  });

  it("sends no dwell time when the card was not showing", () => {
    const first = setup({ getDwellMs: () => null });
    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));
    expect(fieldsOf(first.mock.calls[0]![0]).dwellMs).toBe("");
  });

  it("names the rejection an approval replaces, and opens straight onto Approve", () => {
    const onCancel = vi.fn();
    const onSubmit = setup({
      expectedDecisionId: decisionId,
      initialDecision: "approved",
      onCancel,
    });

    expect(
      screen.queryByRole("button", { name: copy.reject }),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));
    expect(fieldsOf(onSubmit.mock.calls[0]![0]).expectedDecisionId).toBe(
      decisionId,
    );

    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("repeats one intent with one key until the form is opened again", () => {
    const onSubmit = setup();

    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));
    const keys = onSubmit.mock.calls.map(
      (call) => fieldsOf(call[0]).idempotencyKey,
    );
    expect(keys[0]).toBe(keys[1]);

    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));
    fireEvent.click(screen.getByRole("button", { name: copy.approve }));
    fireEvent.click(screen.getByRole("button", { name: copy.confirmApprove }));
    expect(fieldsOf(onSubmit.mock.calls[2]![0]).idempotencyKey).not.toBe(
      keys[0],
    );
  });

  it("disables every control while a decision is being saved", () => {
    setup({ pending: true });
    expect(screen.getByRole("button", { name: copy.approve })).toBeDisabled();
    expect(screen.getByRole("button", { name: copy.reject })).toBeDisabled();
  });

  it("limits the note to the database's length", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: copy.approve }));

    expect(screen.getByRole("textbox")).toHaveAttribute("maxlength", "2000");
  });
});
