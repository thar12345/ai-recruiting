import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { replyDraftSample } from "@/features/v2/sample-data/chat/reply-draft";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ReplyDraftPart } from "./reply-draft-part";

const copy = englishMessages.V2.Chat.parts.replyDraft;

describe("ReplyDraftPart", () => {
  it("shows the draft and sends or cancels through the actions", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ReplyDraftPart data={replyDraftSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { name: "Reply to Priya Raman" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Would Thursday or Friday suit/u),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: copy.send }));
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));

    expect(calls.confirm).toEqual([replyDraftSample.proposalId]);
    expect(calls.cancel).toEqual([replyDraftSample.proposalId]);
  });

  it("shows the result and no buttons once it is sent", () => {
    const { actions } = recordingV2ChatPartActions({
      [replyDraftSample.proposalId]: { status: "done", summary: "Reply sent." },
    });
    renderWithIntl(
      <ReplyDraftPart data={replyDraftSample} actions={actions} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Reply sent.");
    expect(
      screen.queryByRole("button", { name: copy.send }),
    ).not.toBeInTheDocument();
  });
});
