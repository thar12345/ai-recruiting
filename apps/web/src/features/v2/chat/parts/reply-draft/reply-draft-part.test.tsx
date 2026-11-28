import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  replyDraftDanielSample,
  replyDraftSample,
} from "@/features/v2/sample-data/chat/reply-draft";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ChatPart } from "../chat-part";
import { recordingV2ChatPartActions } from "../recording-actions";
import type { V2ConfirmationState } from "../script";
import { ReplyDraftPart } from "./reply-draft-part";

const copy = englishMessages.V2.Chat.parts.replyDraft;
const heading = "To Priya Raman · Re: Founding Engineer at String";
const draftText = /Let me confirm the working pattern/u;

function renderCard(state?: V2ConfirmationState) {
  const recorder = recordingV2ChatPartActions(
    state === undefined ? {} : { [replyDraftSample.proposalId]: state },
  );
  const view = renderWithIntl(
    <ReplyDraftPart data={replyDraftSample} actions={recorder.actions} />,
  );

  return { ...recorder, ...view };
}

function sendButton() {
  return screen.getByRole("button", { name: copy.send });
}

function editButton() {
  return screen.getByRole("button", { name: copy.edit });
}

function editor() {
  return screen.getByRole("textbox", {
    name: copy.editLabel.replace("{name}", "Priya Raman"),
  });
}

describe("ReplyDraftPart", () => {
  it("reviews the draft under a heading with the candidate, role and company, and sends through confirm", () => {
    const { calls } = renderCard();

    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    expect(screen.getByText(draftText)).toBeInTheDocument();
    expect(editButton()).toBeInTheDocument();

    fireEvent.click(sendButton());

    expect(calls.confirm).toEqual([replyDraftSample.proposalId]);
    expect(calls.cancel).toEqual([]);
  });

  it("restores the draft and returns focus to Edit when editing is cancelled", () => {
    const { calls } = renderCard();

    fireEvent.click(editButton());
    expect(editor()).toHaveFocus();
    fireEvent.change(editor(), { target: { value: "Something else" } });
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText(draftText)).toBeInTheDocument();
    expect(screen.queryByText("Something else")).not.toBeInTheDocument();
    expect(editButton()).toHaveFocus();
    expect(calls.confirm).toEqual([]);
    expect(calls.cancel).toEqual([]);
  });

  it("refuses an empty reply, names the error and keeps focus in the textarea", () => {
    const { calls } = renderCard();

    fireEvent.click(editButton());
    fireEvent.change(editor(), { target: { value: "  \n " } });
    fireEvent.click(screen.getByRole("button", { name: copy.saveAndSend }));

    expect(screen.getByText(copy.empty)).toBeInTheDocument();
    expect(editor()).toHaveAttribute("aria-invalid", "true");
    expect(editor()).toHaveAccessibleDescription(copy.empty);
    expect(editor()).toHaveFocus();
    expect(calls.confirm).toEqual([]);
  });

  it("sends the edited text and shows it with the result once it is sent", () => {
    const first = renderCard();

    fireEvent.click(editButton());
    fireEvent.change(editor(), { target: { value: "  My own reply.  " } });
    fireEvent.click(screen.getByRole("button", { name: copy.saveAndSend }));

    expect(first.calls.confirm).toEqual([replyDraftSample.proposalId]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.getByText("My own reply.")).toBeInTheDocument();
    expect(sendButton()).toHaveFocus();

    const sent = recordingV2ChatPartActions({
      [replyDraftSample.proposalId]: { status: "done", summary: "Reply sent." },
    });
    first.rerender(
      <ReplyDraftPart data={replyDraftSample} actions={sent.actions} />,
    );

    expect(screen.getByText("My own reply.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Reply sent.");
    expect(screen.getByRole("status")).toHaveFocus();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the buttons mounted and inert while it sends", () => {
    const { calls } = renderCard({ status: "running" });

    expect(sendButton()).toHaveAttribute("aria-disabled", "true");
    expect(editButton()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("status")).toHaveTextContent(copy.sending);

    fireEvent.click(sendButton());
    fireEvent.click(editButton());

    expect(calls.confirm).toEqual([]);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("shows only the result when it opens already sent", () => {
    renderCard({ status: "done", summary: "Sent to Priya." });

    expect(screen.getByRole("status")).toHaveTextContent("Sent to Priya.");
    expect(screen.queryByText(draftText)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Try again and Edit after a failure", () => {
    const { calls } = renderCard({
      status: "failed",
      reason: "The reply wasn't sent. Nothing was changed.",
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "The reply wasn't sent. Nothing was changed.",
    );
    expect(screen.getByText(draftText)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));
    expect(calls.confirm).toEqual([replyDraftSample.proposalId]);

    fireEvent.click(editButton());
    expect(editor()).toHaveFocus();
  });

  it("says nothing was sent once it is cancelled, and offers no buttons", () => {
    renderCard({ status: "cancelled" });

    expect(screen.getByRole("status")).toHaveTextContent(copy.cancelled);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("builds the heading from the draft's own role", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ReplyDraftPart data={replyDraftDanielSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", {
        name: "To Daniel Reyes · Re: Senior Account Executive at Northwind",
      }),
    ).toBeInTheDocument();
  });

  it("renders an invalid payload as the unsupported card, never the draft", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <V2ChatPart
        part={{
          kind: "reply-draft",
          data: { ...replyDraftSample, roleId: "nobody" },
        }}
        actions={actions}
      />,
    );

    expect(container.textContent).toContain(
      englishMessages.V2.Chat.message.unsupported.title,
    );
    expect(container.textContent).not.toContain("Let me confirm");
  });
});
