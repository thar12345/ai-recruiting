import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { confirmationSample } from "@/features/v2/sample-data/chat/confirmation";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ConfirmationPart } from "./confirmation-part";

const copy = englishMessages.V2.Chat.parts.confirmation;

describe("ConfirmationPart", () => {
  const proposalId = confirmationSample.proposalId;

  it("confirms and cancels through the actions", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: confirmationSample.title }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.confirm }));
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));

    expect(calls.confirm).toEqual([proposalId]);
    expect(calls.cancel).toEqual([proposalId]);
  });

  it("keeps the buttons focusable but inert while it runs", () => {
    const { actions, calls } = recordingV2ChatPartActions({
      [proposalId]: { status: "running" },
    });
    renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={actions} />,
    );
    const confirm = screen.getByRole("button", { name: copy.confirm });
    fireEvent.click(confirm);

    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).not.toBeDisabled();
    expect(calls.confirm).toEqual([]);
    expect(screen.getByText(copy.running)).toBeInTheDocument();
  });

  it("shows what changed and links to the screen once done", () => {
    const { actions } = recordingV2ChatPartActions({
      [proposalId]: {
        status: "done",
        summary: "Approved 2 candidates.",
        openIn: { screen: "candidates", role: "fe" },
      },
    });
    renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Approved 2 candidates.",
    );
    expect(
      screen.getByRole("link", { name: "Open in Candidates" }),
    ).toHaveAttribute("href", "/v2/candidates?role=fe");
    expect(
      screen.queryByRole("button", { name: copy.confirm }),
    ).not.toBeInTheDocument();
  });

  it("offers Try again after a failure, and that confirms again", () => {
    const { actions, calls } = recordingV2ChatPartActions({
      [proposalId]: { status: "failed", reason: "The state changed." },
    });
    renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      `${copy.failed} The state changed.`,
    );
    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));

    expect(calls.confirm).toEqual([proposalId]);
  });

  it("says nothing was changed once cancelled", () => {
    const { actions } = recordingV2ChatPartActions({
      [proposalId]: { status: "cancelled" },
    });
    renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(copy.cancelled);
  });

  it("moves focus to the result note when the state settles", () => {
    const pending = recordingV2ChatPartActions();
    const done = recordingV2ChatPartActions({
      [proposalId]: { status: "done", summary: "Done it." },
    });
    const view = renderWithIntl(
      <ConfirmationPart data={confirmationSample} actions={pending.actions} />,
    );
    expect(
      screen.getByRole("button", { name: copy.confirm }),
    ).toBeInTheDocument();

    view.rerender(
      <ConfirmationPart data={confirmationSample} actions={done.actions} />,
    );

    expect(screen.getByRole("status")).toHaveFocus();
  });
});
