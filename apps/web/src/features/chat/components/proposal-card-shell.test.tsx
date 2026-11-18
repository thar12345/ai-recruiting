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

  it("draws an ended proposal with its actions and no line saying it is waiting", () => {
    renderWithIntl(
      <ProposalCardShell
        actions={<button type="button">Propose again</button>}
        state="ended"
      >
        <p>Archive the Role</p>
      </ProposalCardShell>,
    );

    const region = screen.getByRole("group", { name: "Proposed action" });
    expect(region).toHaveTextContent("Archive the Role");
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
    expect(screen.getByRole("button", { name: "Propose again" })).toBeVisible();
  });

  it("offers its actions beside the error, so the Member can try again", () => {
    renderWithIntl(
      <ProposalCardShell
        actions={<button type="button">Try again</button>}
        state="error"
      />,
    );

    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("says the proposal could not be loaded", () => {
    renderWithIntl(<ProposalCardShell state="error" />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This proposal couldn't be loaded",
    );
    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
  });

  it("names the group by its own heading and shows a badge beside it", () => {
    renderWithIntl(
      <ProposalCardShell
        badge={<span>Waiting for approval</span>}
        heading="Is this who you want?"
        state="pending"
      >
        <p>Senior engineers</p>
      </ProposalCardShell>,
    );

    const region = screen.getByRole("group", { name: "Is this who you want?" });
    expect(region).toHaveTextContent("Waiting for approval");
    expect(screen.queryByRole("group", { name: "Proposed action" })).toBeNull();
  });

  it("draws no waiting line when the kind says where it stands itself", () => {
    renderWithIntl(
      <ProposalCardShell hideWaitingLine state="pending">
        <p>Senior engineers</p>
      </ProposalCardShell>,
    );

    expect(screen.queryByText("Waiting for confirmation")).toBeNull();
  });

  it("keeps its own heading and the waiting line for a kind that sets neither", () => {
    renderWithIntl(
      <ProposalCardShell state="pending">
        <p>Archive the Role</p>
      </ProposalCardShell>,
    );

    expect(
      screen.getByRole("group", { name: "Proposed action" }),
    ).toBeVisible();
    expect(screen.getByText("Waiting for confirmation")).toBeVisible();
  });
});
