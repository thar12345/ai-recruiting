import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import { confirmationProposals } from "@/features/v2/sample-data/chat/confirmation";
import { renderWithIntl } from "@/test/render-with-intl";

import type { V2ConfirmationState } from "../script";
import { recordingV2ChatPartActions } from "../recording-actions";
import { ConfirmationPart } from "./confirmation-part";
import type { ConfirmationData } from "./schema";

const copy = englishMessages.V2.Chat.parts.confirmation;

const data: ConfirmationData = {
  proposalId: "confirmation.approve-tom-aiko",
  title: "Approve Tom Okafor and Aiko Tanaka",
  changes: [
    "Approve Tom Okafor, Product Engineer at Quillpay",
    "Approve Aiko Tanaka, Full-stack Engineer at Corvid Labs",
  ],
};
const proposalId = data.proposalId;

function show(
  state?: V2ConfirmationState,
  card: ConfirmationData = data,
  options: Readonly<{ busy?: boolean }> = {},
) {
  const recording = recordingV2ChatPartActions(
    state === undefined ? {} : { [card.proposalId]: state },
    options,
  );
  const view = renderWithIntl(
    <ConfirmationPart data={card} actions={recording.actions} />,
  );

  return { ...recording, view };
}

describe("ConfirmationPart pending", () => {
  it("names the change, lists it and confirms or cancels through the actions", () => {
    const { calls } = show();

    expect(screen.getByRole("group", { name: data.title })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 3, name: data.title }),
    ).toBeInTheDocument();
    expect(screen.getByText(copy.label)).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: copy.confirm }));
    fireEvent.click(screen.getByRole("button", { name: copy.cancel }));

    expect(calls.confirm).toEqual([proposalId]);
    expect(calls.cancel).toEqual([proposalId]);
  });

  it("shows a change that reads before to after as plain text", () => {
    show(undefined, {
      proposalId: "sourcing-settings.approvals-16",
      title: "Set approvals per cycle to 16",
      changes: ["Approvals per cycle: 10 → 16"],
    });

    expect(screen.getByRole("listitem")).toHaveTextContent(
      "Approvals per cycle: 10 → 16",
    );
  });

  it("quotes the message under a caption", () => {
    const quote = "Would you be open to a quick call this week?";

    show(undefined, { ...data, quote });

    const figure = screen.getByRole("figure");

    expect(within(figure).getByText(copy.quote)).toBeInTheDocument();
    expect(within(figure).getByText(quote).tagName).toBe("BLOCKQUOTE");
  });

  it("has no quote figure without a quote", () => {
    show();

    expect(screen.queryByRole("figure")).not.toBeInTheDocument();
  });
});

describe("ConfirmationPart running", () => {
  it("keeps the buttons focusable but inert and says it is working", () => {
    const { calls } = show({ status: "running" });
    const confirm = screen.getByRole("button", { name: copy.confirm });
    const cancel = screen.getByRole("button", { name: copy.cancel });

    confirm.focus();
    fireEvent.click(confirm);
    fireEvent.click(cancel);

    expect(confirm).toHaveFocus();
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).not.toBeDisabled();
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    expect(calls.confirm).toEqual([]);
    expect(calls.cancel).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent(copy.running);
  });
});

describe("ConfirmationPart done", () => {
  it("says what changed, hides the buttons and links to the screen", () => {
    show({
      status: "done",
      summary: "Created Founding Designer at Harbor as a Draft role.",
      openIn: { screen: "roles", view: "draft" },
    });

    const note = screen.getByRole("status");

    expect(note).toHaveTextContent(
      `${copy.done} Created Founding Designer at Harbor as a Draft role.`,
    );
    expect(within(note).getByText(copy.done)).toHaveClass("sr-only");
    expect(screen.getByRole("link", { name: "Open in Roles" })).toHaveAttribute(
      "href",
      "/v2/roles?view=draft",
    );
    expect(
      screen.queryByRole("button", { name: copy.confirm }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: copy.cancel }),
    ).not.toBeInTheDocument();
  });

  it("shows no link when the outcome names no screen", () => {
    show({ status: "done", summary: "Done it." });

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});

describe("ConfirmationPart cancelled", () => {
  it("says nothing was changed and offers no action", () => {
    show({ status: "cancelled" });

    expect(screen.getByRole("status")).toHaveTextContent(copy.cancelled);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("ConfirmationPart failed", () => {
  const failed: V2ConfirmationState = {
    status: "failed",
    reason: "The review state changed.",
  };

  it("gives the reason and Try again, which confirms again, without Cancel", () => {
    const { calls } = show(failed);

    expect(screen.getByRole("status")).toHaveTextContent(
      `${copy.failed} The review state changed.`,
    );
    expect(
      screen.queryByRole("button", { name: copy.cancel }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));

    expect(calls.confirm).toEqual([proposalId]);
    expect(calls.cancel).toEqual([]);
  });

  it("styles Try again as an error action", () => {
    show(failed);

    const retry = screen.getByRole("button", { name: copy.tryAgain });

    expect(retry).toHaveClass("text-v2-error");
    expect(retry).not.toHaveClass("text-v2-foreground");
  });
});

describe("ConfirmationPart focus", () => {
  const settled: readonly V2ConfirmationState[] = [
    { status: "done", summary: "Done it." },
    { status: "cancelled" },
    { status: "failed", reason: "It failed." },
  ];

  it.each(settled)(
    "moves focus to the result note when the card lands on $status",
    (next) => {
      const landed = recordingV2ChatPartActions({ [proposalId]: next });
      const { view } = show();

      expect(
        screen.getByRole("button", { name: copy.confirm }),
      ).toBeInTheDocument();

      view.rerender(<ConfirmationPart data={data} actions={landed.actions} />);

      expect(screen.getByRole("status")).toHaveFocus();
    },
  );

  it("leaves focus alone when the card first renders already settled", () => {
    show({ status: "done", summary: "Done it." });

    expect(screen.getByRole("status")).not.toHaveFocus();
  });
});

describe("ConfirmationPart on every scripted proposal", () => {
  it.each(confirmationProposals.map((proposal) => proposal.confirmation))(
    "renders $proposalId with its title and one item per change",
    (confirmation) => {
      show(undefined, confirmation);

      expect(
        screen.getByRole("heading", { level: 3, name: confirmation.title }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole("listitem")).toHaveLength(
        confirmation.changes.length,
      );
    },
  );
});
