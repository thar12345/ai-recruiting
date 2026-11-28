import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { V2SearchField } from "./v2-search-field";
import { V2TextField } from "./v2-text-field";

describe("V2TextField", () => {
  it("labels the input and ties its hint to it", () => {
    render(<V2TextField label="Company name" hint="Use the domain only" />);

    const input = screen.getByRole("textbox", { name: "Company name" });
    expect(input).toHaveAccessibleDescription("Use the domain only");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("announces an error and marks the input invalid", () => {
    render(
      <V2TextField
        label="Company name"
        hint="Use the domain only"
        error="Enter a name"
      />,
    );

    const input = screen.getByRole("textbox", { name: "Company name" });
    expect(input).toBeInvalid();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name");
    expect(input).toHaveAccessibleDescription(
      "Use the domain only Enter a name",
    );
  });
});

describe("V2SearchField", () => {
  it("is a search box named by its unseen label", () => {
    render(<V2SearchField label="Search roles" placeholder="Search" />);

    expect(
      screen.getByRole("searchbox", { name: "Search roles" }),
    ).toBeVisible();
  });
});
