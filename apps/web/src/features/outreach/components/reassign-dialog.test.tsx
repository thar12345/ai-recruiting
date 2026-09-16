import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ReassignDialog, type ReassignMailboxOption } from "./reassign-dialog";

const mailboxes: readonly ReassignMailboxOption[] = Object.freeze([
  {
    id: "current",
    mailbox: "sarah@warpcareers.com",
    senderName: "Sarah Chen",
    sentToday: 7,
    allowanceToday: 15,
    current: true,
    canSend: false,
  },
  {
    id: "target",
    mailbox: "mike@warpcareers.com",
    senderName: "Mike Delgado",
    sentToday: 12,
    allowanceToday: 18,
    current: false,
    canSend: true,
  },
]);

function renderDialog(
  overrides: Partial<
    Extract<React.ComponentProps<typeof ReassignDialog>, { mode: "options" }>
  > = {},
) {
  return renderWithIntl(
    <ReassignDialog
      candidateName="Dana Fox"
      currentMailbox="sarah@warpcareers.com"
      currentSenderName="Sarah Chen"
      deliveredSteps={1}
      totalSteps={3}
      mode="options"
      mailboxes={mailboxes}
      {...overrides}
    />,
  );
}

describe("Reassign dialog handoff", () => {
  it("names sender change precisely but keeps the primary disabled without continuation proof", async () => {
    renderDialog();
    const opener = screen.getByRole("button", { name: "Reassign" });
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", {
      name: "Move Dana Fox to another mailbox",
    });
    const current = within(dialog).getByRole("radio", {
      name: /sarah@warpcareers\.com/u,
    });
    const target = within(dialog).getByRole("radio", {
      name: /mike@warpcareers\.com/u,
    });
    expect(current).toBeDisabled();
    await waitFor(() => expect(target).toHaveFocus());
    fireEvent.click(target);
    const acknowledgement = within(dialog).getByRole("checkbox", {
      name: /next email will come from a different person/u,
    });
    expect(acknowledgement).toHaveAccessibleName(
      /new message from Mike Delgado, not as a reply to Sarah's/u,
    );
    fireEvent.click(acknowledgement);

    const confirm = within(dialog).getByRole("button", {
      name: "Move and resume",
    });
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    expect(confirm).toHaveAttribute("data-selection-complete", "true");
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      /unavailable until Provena confirms that Instantly can continue/u,
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("uses skeletons while mailbox evidence loads and exposes controlled refusals", () => {
    renderDialog({
      defaultOpen: true,
      mailboxes: null,
      refusal: "campaign_changed",
    });
    expect(
      screen.getByRole("status", { name: "Loading mailboxes that can send" }),
    ).toContainElement(document.querySelector("[data-slot='skeleton']"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "The campaign changed while this was open.",
    );
    expect(
      screen.getByRole("button", { name: "Move and resume" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("renders an explicit unavailable mode without invented mailbox choices", () => {
    renderWithIntl(
      <ReassignDialog
        candidateName="Dana Fox"
        currentMailbox="sarah@warpcareers.com"
        currentSenderName="Sarah Chen"
        mode="unavailable"
        defaultOpen
      />,
    );
    const dialog = screen.getByRole("dialog", {
      name: "Move Dana Fox to another mailbox",
    });
    expect(dialog).toHaveAccessibleDescription(
      "Current mailbox: sarah@warpcareers.com (Sarah Chen).",
    );
    expect(dialog).not.toHaveTextContent(/has received|\d+ of \d+ emails/u);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Reassign is not available yet. Nothing has been changed.",
    );
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(document.querySelector("[data-slot='skeleton']")).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Move and resume" }),
    ).toBeNull();
  });
});
