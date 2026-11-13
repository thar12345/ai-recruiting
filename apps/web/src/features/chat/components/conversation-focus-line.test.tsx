import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ConversationFocusLine } from "./conversation-focus-line";

describe("ConversationFocusLine", () => {
  it("names the Company and the Role", () => {
    renderWithIntl(
      <ConversationFocusLine
        model={{ company: "Northwind Synthetic", role: "Staff Engineer" }}
      />,
    );

    expect(
      screen.getByText("Focus set to Northwind Synthetic, Staff Engineer"),
    ).toBeVisible();
  });

  it("names a Company alone", () => {
    renderWithIntl(
      <ConversationFocusLine
        model={{ company: "Northwind Synthetic", role: null }}
      />,
    );

    expect(screen.getByText("Focus set to Northwind Synthetic")).toBeVisible();
  });

  it("says when the focus was cleared", () => {
    renderWithIntl(
      <ConversationFocusLine model={{ company: null, role: null }} />,
    );

    expect(screen.getByText("Focus cleared")).toBeVisible();
  });
});
