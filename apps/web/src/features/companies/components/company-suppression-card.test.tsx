import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";
import {
  buildSuppressionEntry,
  type SuppressionEntry,
} from "@/features/companies/suppression-entries";

import { CompanySuppressionCard } from "./company-suppression-card";

/**
 * Every identifier here is synthetic. `example.com` is reserved by RFC 2606 and
 * the profile slugs are invented, because component output reaches snapshots
 * and CI artifacts.
 */
function entry(
  displayName: string,
  identifiers: readonly { kind: "email" | "linkedin_url"; value: string }[],
  suppressionId: string,
  reason: SuppressionEntry["reason"] = "manual",
): SuppressionEntry {
  const built = buildSuppressionEntry({
    displayName,
    identifiers,
    reason,
    suppressionId,
  });
  if (built === null) throw new Error("fixture does not normalize");
  return built;
}

const marcus = entry(
  "Marcus Lee",
  [{ kind: "email", value: "marcus@example.com" }],
  "s-1",
  "unsubscribe",
);
const avery = entry(
  "Avery Ross",
  [{ kind: "linkedin_url", value: "linkedin.com/in/avery-ross" }],
  "s-2",
  "client_dnc",
);

function renderCard(entries: readonly SuppressionEntry[] = [marcus, avery]) {
  return renderWithIntl(
    <CompanySuppressionCard
      companyId="warp"
      companyName="Warp"
      entries={entries}
    />,
  );
}

function openDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Add to suppression" }));
  return screen.getByRole("dialog");
}

function fill(
  dialog: HTMLElement,
  values: Readonly<{
    email?: string;
    linkedInUrl?: string;
    name?: string;
    reason?: string;
  }>,
) {
  if (values.name !== undefined) {
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: values.name },
    });
  }
  if (values.email !== undefined) {
    fireEvent.change(within(dialog).getByLabelText("Email"), {
      target: { value: values.email },
    });
  }
  if (values.linkedInUrl !== undefined) {
    fireEvent.change(within(dialog).getByLabelText("LinkedIn URL"), {
      target: { value: values.linkedInUrl },
    });
  }
  if (values.reason !== undefined) {
    fireEvent.change(within(dialog).getByLabelText("Reason"), {
      target: { value: values.reason },
    });
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "Suppress" }));
}

describe("CompanySuppressionCard", () => {
  it("renders the full list with each entry's reason", () => {
    renderCard();

    expect(screen.getByText("Marcus Lee")).toBeInTheDocument();
    expect(screen.getByText("marcus@example.com")).toBeInTheDocument();
    expect(screen.getByText("Unsubscribed")).toBeInTheDocument();
    expect(screen.getByText("Avery Ross")).toBeInTheDocument();
    expect(screen.getByText("linkedin.com/in/avery-ross")).toBeInTheDocument();
    expect(screen.getByText("Client do-not-contact")).toBeInTheDocument();
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
  });

  it("renders the catalogue-backed empty state", () => {
    renderCard([]);

    expect(screen.getByText("No one is suppressed yet")).toBeInTheDocument();
    expect(screen.getByText("No one suppressed")).toBeInTheDocument();
  });

  it("filters the list and explains an empty search result", () => {
    renderCard();
    const search = screen.getByRole("searchbox", {
      name: "Search suppression list",
    });

    fireEvent.change(search, { target: { value: "avery" } });
    expect(screen.queryByText("Marcus Lee")).not.toBeInTheDocument();
    expect(screen.getByText("Avery Ross")).toBeInTheDocument();

    fireEvent.change(search, { target: { value: "nobody at all" } });
    expect(screen.getByText("No matching entries")).toBeInTheDocument();
  });

  it("finds an entry by a written form of its identifier it does not store", () => {
    renderCard();

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search suppression list" }),
      { target: { value: "https://www.linkedin.com/in/avery-ross/" } },
    );

    // The typed URL is not what is stored, so only normalized matching finds it.
    expect(screen.queryByText("Avery Ross")).not.toBeInTheDocument();

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search suppression list" }),
      { target: { value: "AVERY-ROSS" } },
    );
    expect(screen.getByText("Avery Ross")).toBeInTheDocument();
  });

  it("adds a person from the modal and reports it company-wide", () => {
    renderCard();

    fill(openDialog(), {
      email: "  Chris.Delgado+warp@Example.com  ",
      name: "Chris Delgado",
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("Chris Delgado")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Chris Delgado is now suppressed across every role at this company.",
    );
    expect(screen.getByText("3 people suppressed")).toBeInTheDocument();
  });

  it("accepts a LinkedIn URL with no email", () => {
    renderCard();

    fill(openDialog(), {
      linkedInUrl: "https://www.linkedin.com/in/chris-delgado/?trk=nav",
      name: "Chris Delgado",
    });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByText("https://www.linkedin.com/in/chris-delgado/?trk=nav"),
    ).toBeInTheDocument();
  });

  it("accepts both identifiers together", () => {
    renderCard();

    fill(openDialog(), {
      email: "chris@example.com",
      linkedInUrl: "linkedin.com/in/chris-delgado",
      name: "Chris Delgado",
    });

    expect(screen.getByText("chris@example.com")).toBeInTheDocument();
    expect(
      screen.getByText("linkedin.com/in/chris-delgado"),
    ).toBeInTheDocument();
  });

  it("refuses an entry with neither identifier and keeps the modal open", () => {
    renderCard();
    const dialog = openDialog();

    fill(dialog, { name: "Chris Delgado" });

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "Enter an email address, a LinkedIn URL, or both.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Email")).toHaveFocus();
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
  });

  it("refuses a malformed LinkedIn URL and marks that field", () => {
    renderCard();
    const dialog = openDialog();

    fill(dialog, {
      email: "chris@example.com",
      linkedInUrl: "linkedin.com/company/warp",
      name: "Chris Delgado",
    });

    expect(
      within(dialog).getByText(
        "That is not a LinkedIn profile URL. Use the linkedin.com/in/ address.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("LinkedIn URL")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(within(dialog).getByLabelText("Email")).toHaveAttribute(
      "aria-invalid",
      "false",
    );
    // Nothing partial was stored.
    expect(screen.queryByText("chris@example.com")).not.toBeInTheDocument();
  });

  it("requires a name", () => {
    renderCard();
    const dialog = openDialog();

    fill(dialog, { email: "chris@example.com", name: "   " });

    expect(
      within(dialog).getByText("Enter the person's name."),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Name")).toHaveFocus();
  });

  it("reports a repeat add as already suppressed without duplicating the row", () => {
    renderCard();

    fill(openDialog(), {
      email: "MARCUS+warp@Example.com",
      name: "Marcus Lee",
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Marcus Lee was already suppressed. Nothing changed.",
    );
    expect(screen.getAllByText("Marcus Lee")).toHaveLength(1);
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
  });

  it("attaches a second identifier to the person already on the list", () => {
    renderCard();

    fill(openDialog(), {
      email: "marcus@example.com",
      linkedInUrl: "linkedin.com/in/marcus-lee",
      name: "Marcus Lee",
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "Marcus Lee was already suppressed. The new identifier now blocks them too.",
    );
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
    expect(screen.getByText("linkedin.com/in/marcus-lee")).toBeInTheDocument();
  });

  it("states the company-wide consequence before the CPL confirms", () => {
    renderCard();
    const dialog = openDialog();

    expect(within(dialog).getByRole("heading")).toHaveTextContent(
      "Add to suppression list",
    );
    expect(
      within(dialog).getByText("Warp — applies to every role, instantly."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/in-flight sequences stop/),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/the send-time check blocks them/),
    ).toBeInTheDocument();
  });

  it("clears the error and the typed values when the modal is dismissed", () => {
    renderCard();
    const dialog = openDialog();
    fill(dialog, { name: "Chris Delgado" });
    expect(
      within(dialog).getByText(
        "Enter an email address, a LinkedIn URL, or both.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    const reopened = openDialog();

    expect(
      within(reopened).queryByText(
        "Enter an email address, a LinkedIn URL, or both.",
      ),
    ).not.toBeInTheDocument();
    expect(within(reopened).getByLabelText("Name")).toHaveValue("");
  });
});
