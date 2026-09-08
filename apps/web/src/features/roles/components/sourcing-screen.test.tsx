import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { SourcingScreen } from "./sourcing-screen";

const preview = englishMessages.Product.Role.sourcing.preview;
const controlDescription = `${preview.description} ${preview.disabledReason}`;

describe("SourcingScreen preview", () => {
  it("labels future results as sample data and removes fake Run history", () => {
    const { container } = renderWithIntl(<SourcingScreen />);

    expect(screen.getByRole("heading", { name: preview.title })).toBeVisible();
    expect(screen.getByText(preview.description)).toBeVisible();
    expect(screen.getByText(preview.disabledReason)).toBeVisible();
    expect(screen.getAllByText(preview.badge)).toHaveLength(2);
    expect(screen.getAllByRole("note")).toHaveLength(2);
    expect(screen.getByText("Alex Rivera")).toBeVisible();
    expect(screen.getByText("Taylor Brooks")).not.toBeVisible();

    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("a[href]")).toBeNull();
    expect(screen.queryByText("Sourcing strategy")).not.toBeInTheDocument();
    expect(screen.queryByText("Sourcing agent")).not.toBeInTheDocument();
    expect(screen.queryByText(/Hayk/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/Strategy v3/u)).not.toBeInTheDocument();
    expect(screen.queryByText(/Role Brain v2/u)).not.toBeInTheDocument();
    expect(
      screen.queryByText("Rejection pattern detected"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/A future import would queue a new sourcing run/u),
    ).toBeVisible();
    expect(
      screen.getByText(/A future CSV import would accept names/u),
    ).toBeVisible();
    expect(
      screen.queryByRole("heading", { name: "Sourcing runs" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Batch size" }),
    ).not.toBeInTheDocument();
  });

  it("keeps every A5 preview control disabled and explains why", () => {
    renderWithIntl(<SourcingScreen />);

    const controls = [
      ...screen.getAllByRole("button"),
      screen.getByLabelText("Candidate CSV"),
      screen.getByRole("textbox", { name: "LinkedIn URLs" }),
    ];

    expect(screen.getAllByRole("button")).toHaveLength(6);
    for (const control of controls) {
      expect(control).toBeDisabled();
      expect(control).toHaveAccessibleDescription(controlDescription);
    }

    expect(
      screen.getByRole("button", {
        name: "Show 3 of 148 Tier 3 candidates",
      }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("region", {
        name: "Candidates from the selected sourcing run",
      }),
    ).toHaveAttribute("tabindex", "0");
  });
});
