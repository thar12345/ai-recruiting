import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { ProposalCardShell } from "./proposal-card-shell";

describe("ProposalCardShell", () => {
  it("frames the proposal as a named region that waits for confirmation", () => {
    renderWithIntl(
      <ProposalCardShell
        actions={<button type="button">Later</button>}
        state="pending"
      >
        <p>Archive the Role</p>
      </ProposalCardShell>,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(region).toHaveTextContent("Archive the Role");
    expect(screen.getByText("Waiting for confirmation")).toBeVisible();
    expect(screen.getByRole("button", { name: "Later" })).toBeVisible();
  });

  it("draws no actions slot until one is given", () => {
    renderWithIntl(
      <ProposalCardShell state="pending">
        <p>Archive the Role</p>
      </ProposalCardShell>,
    );

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a busy skeleton and no proposal while loading", () => {
    renderWithIntl(
      <ProposalCardShell state="loading">
        <p>Archive the Role</p>
      </ProposalCardShell>,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByText("Archive the Role")).toBeNull();
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
  });

  it("says the proposal could not be loaded", () => {
    renderWithIntl(<ProposalCardShell state="error" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
  });
});
