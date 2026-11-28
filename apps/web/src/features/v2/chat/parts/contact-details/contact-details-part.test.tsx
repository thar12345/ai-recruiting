import { act, fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../../messages/en.json";
import {
  contactDetailsPendingSample,
  contactDetailsSample,
  contactDetailsSuppressedSample,
} from "@/features/v2/sample-data/chat/contact-details";
import { renderWithIntl } from "@/test/render-with-intl";

import { recordingV2ChatPartActions } from "../recording-actions";
import { ContactDetailsPart } from "./contact-details-part";

const copy = englishMessages.V2.Chat.parts.contactDetails;

function rowTexts(name: string): string[] {
  return within(screen.getByRole("list", { name }))
    .getAllByRole("listitem")
    .map((item) => item.textContent ?? "");
}

describe("ContactDetailsPart", () => {
  it("shows the four channels in order with status words and dates", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart data={contactDetailsSample} actions={actions} />,
    );

    expect(
      screen.getByRole("heading", { level: 3, name: copy.label }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Ben Carter · Software Engineer at Brightforge"),
    ).toBeInTheDocument();

    const rows = rowTexts("Contact details for Ben Carter");

    expect(rows).toHaveLength(4);
    expect(rows[0]).toContain("ben.carter@example.com");
    expect(rows[0]).toContain(copy.status.risky);
    expect(rows[1]).toContain("+44 7700 900456");
    expect(rows[1]).toContain(copy.status.found);
    expect(rows[2]).toContain(copy.status.verified);
    expect(rows[3]).toContain(copy.value.noResult);
    expect(rows[3]).toContain(copy.status.notFound);
    for (const row of rows) expect(row).toContain("Oct 4");
    expect(screen.getByText(copy.doNotContact.clear)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers Enrich now for pending rows and opens the confirmation once", () => {
    const { actions, calls } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart
        data={contactDetailsPendingSample}
        actions={actions}
      />,
    );

    const rows = rowTexts("Contact details for Oliver Grant");

    expect(rows[0]).toContain(copy.value.notLookedUp);
    expect(rows[0]).toContain(copy.status.pending);
    expect(rows[0]).toContain(copy.notYet);
    expect(rows[2]).toContain("oliver-grant");
    expect(rows[2]).toContain("Nov 27");

    const button = screen.getByRole("button", { name: copy.enrichNow });

    fireEvent.click(button);
    fireEvent.click(button);

    expect(calls.openConfirmation).toEqual([
      { proposalId: "contact-details.enrich-oliver", override: undefined },
    ]);
    expect(
      screen.queryByRole("button", { name: copy.enrichNow }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(copy.enrichRequested);
    expect(screen.getByRole("status")).toHaveFocus();
  });

  it("does nothing while a turn is in flight", async () => {
    const { actions, calls } = recordingV2ChatPartActions({}, { busy: true });
    renderWithIntl(
      <ContactDetailsPart
        data={contactDetailsPendingSample}
        actions={actions}
      />,
    );

    const button = screen.getByRole("button", { name: copy.enrichNow });

    expect(button).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      button.click();
    });

    expect(calls.openConfirmation).toEqual([]);
  });

  it("shows no Enrich now when nothing is pending", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart
        data={{
          name: "Ben Carter",
          headline: "Software Engineer at Brightforge",
          doNotContact: false,
          rows: [{ channel: "x", status: "notFound", checkedAt: 1 }],
          enrichProposalId: "contact-details.enrich-oliver",
        }}
        actions={actions}
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("shows no Enrich now without a proposal to open", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart
        data={{
          name: "Oliver Grant",
          headline: "Senior Frontend Engineer at Mosaic Data",
          doNotContact: false,
          rows: [{ channel: "email", status: "pending" }],
        }}
        actions={actions}
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("hides every value for a person on the do-not-contact list", () => {
    const { actions } = recordingV2ChatPartActions();
    const { container } = renderWithIntl(
      <ContactDetailsPart
        data={contactDetailsSuppressedSample}
        actions={actions}
      />,
    );

    expect(container.textContent).not.toContain("marcus.hill");
    expect(container.textContent).not.toContain("555 0198");
    expect(container.textContent).not.toContain("provena-sample");
    expect(screen.getAllByText(copy.value.hidden)).toHaveLength(4);
    expect(screen.getByText(/On the list since Nov 24\./u)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("never offers enrichment to a listed person, even with a pending row", () => {
    const { actions } = recordingV2ChatPartActions();
    renderWithIntl(
      <ContactDetailsPart
        data={{
          name: "Marcus Hill",
          headline: "Account Executive at Ledgerline",
          doNotContact: true,
          listedSince: 1,
          rows: [{ channel: "email", status: "pending", checkedAt: null }],
        }}
        actions={actions}
      />,
    );

    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(copy.value.hidden)).toBeInTheDocument();
  });
});
