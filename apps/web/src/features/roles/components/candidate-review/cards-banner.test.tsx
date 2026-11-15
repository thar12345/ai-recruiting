import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CardsBanner } from "./cards-banner";
import { reviewRun, roleId } from "./results-test-fixtures";

describe("CardsBanner", () => {
  it("says nothing about a run that can be decided", () => {
    const { container } = renderWithIntl(
      <CardsBanner review={reviewRun} roleId={roleId} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("says an inactive Role cannot decide its candidates", () => {
    renderWithIntl(
      <CardsBanner
        review={{ ...reviewRun, roleActive: false }}
        roleId={roleId}
      />,
    );

    expect(screen.getByText("Role not active")).toBeInTheDocument();
  });

  it("says why an unapproved Role Brain stops the review and links to it", () => {
    renderWithIntl(
      <CardsBanner
        review={{ ...reviewRun, roleBrainApproved: false }}
        roleId={roleId}
      />,
    );

    expect(screen.getByText("Role Brain not approved")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open the Role overview" }),
    ).toHaveAttribute("href", `/roles/${roleId}`);
  });

  it("sends a superseded run to the Candidates tab", () => {
    renderWithIntl(
      <CardsBanner
        review={{ ...reviewRun, runSuperseded: true }}
        roleId={roleId}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Go to the Candidates tab" }),
    ).toHaveAttribute("href", `/roles/${roleId}/candidates`);
  });
});
