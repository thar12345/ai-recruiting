import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import {
  decidedView,
  decisionId,
  roleId,
} from "../autonomous-sourcing-review-test-fixtures";
import { AutonomousSourcingDecidedList } from "./autonomous-sourcing-decided-list";

const copy = englishMessages.Product.AutonomousSourcing.role.review;

describe("AutonomousSourcingDecidedList", () => {
  it("draws nothing when nobody has been decided", () => {
    const { container } = renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("lists a rejection with its reasons, its note and who made it", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[
          decidedView({
            note: "Moves every year",
            quickPicks: ["wrong_level", "job_hopper"],
          }),
        ]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    const item = screen.getByRole("listitem");
    expect(within(item).getByText("Ada Byron")).toBeInTheDocument();
    expect(within(item).getByText(copy.decided.rejected)).toBeInTheDocument();
    expect(
      within(item).getByText("Reasons: Wrong level, Changes jobs too often"),
    ).toBeInTheDocument();
    expect(
      within(item).getByText("Note: Moves every year"),
    ).toBeInTheDocument();
    expect(
      within(item).getByText("Active Member on Nov 20, 2026"),
    ).toBeInTheDocument();
  });

  it("labels a decision on a person the judge turned away", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[
          decidedView({ rejectSample: true }),
          decidedView({
            decisionId: "00000000-0000-4000-8000-000000000402",
            fullName: "Grace Hopper",
            resultId: "00000000-0000-4000-8000-000000000303",
          }),
        ]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    const [sampled, queued] = screen.getAllByRole("listitem");
    expect(
      within(sampled!).getByText(copy.aiRejected, { exact: true }),
    ).toBeInTheDocument();
    expect(
      within(queued!).queryByText(copy.aiRejected),
    ).not.toBeInTheDocument();
  });

  it("links an approval to the Role's Ready pool and offers no change of mind", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[
          decidedView({
            canApprove: false,
            decision: "approved",
            quickPicks: [],
          }),
        ]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByRole("link", { name: copy.decided.readyPool }),
    ).toHaveAttribute("href", `/roles/${roleId}/outreach`);
    expect(screen.getByText(copy.decided.approved)).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Approve .* instead/u }),
    ).not.toBeInTheDocument();
  });

  it("offers Approve instead only for a rejection that can still be approved", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[
          decidedView(),
          decidedView({
            canApprove: false,
            decisionId: "00000000-0000-4000-8000-000000000402",
            fullName: "Suppressed Person",
            resultId: "00000000-0000-4000-8000-000000000303",
          }),
        ]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    expect(
      screen.getAllByRole("button", { name: /Approve .* instead/u }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    ).toBeInTheDocument();
  });

  it("opens the approval form for the rejection and submits it naming that rejection", () => {
    const onSubmit = vi.fn();
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[decidedView()]}
        onSubmit={onSubmit}
        pending={false}
        roleId={roleId}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: copy.decision.confirmApprove }),
    );

    expect(onSubmit).toHaveBeenCalledOnce();
    const submission = onSubmit.mock.calls[0]![0];
    expect(submission.decision).toBe("approved");
    expect(submission.fullName).toBe("Ada Byron");
    const fields = Object.fromEntries(
      (submission.formData as FormData).entries(),
    );
    expect(fields).toMatchObject({
      dwellMs: "",
      expectedDecisionId: decisionId,
      resultId: decidedView().resultId,
      roleId,
    });
  });

  it("closes the form again on Cancel", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[decidedView()]}
        onSubmit={vi.fn()}
        pending={false}
        roleId={roleId}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    );
    fireEvent.click(screen.getByRole("button", { name: copy.decision.cancel }));

    expect(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("disables Approve instead while a decision is being saved", () => {
    renderWithIntl(
      <AutonomousSourcingDecidedList
        decided={[decidedView()]}
        onSubmit={vi.fn()}
        pending
        roleId={roleId}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Approve Ada Byron instead" }),
    ).toBeDisabled();
  });
});
