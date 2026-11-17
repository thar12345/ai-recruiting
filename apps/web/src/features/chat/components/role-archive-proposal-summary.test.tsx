import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  roleArchiveProposalFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleArchiveProposalSummary } from "./role-archive-proposal-summary";

function draw(data: typeof roleArchiveProposalFixture) {
  renderWithIntl(
    <RoleArchiveProposalSummary
      model={toolResultViews.role_archive_proposal.toModel(data)}
    />,
  );
}

describe("RoleArchiveProposalSummary", () => {
  it("names the Role and its company, and says plainly that archiving is permanent", () => {
    draw(roleArchiveProposalFixture);

    expect(screen.getByText("Archive this Role")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will change" });
    expect(facts).toHaveTextContent("Archiving is permanent.");
    expect(facts).toHaveTextContent(
      "Outreach for this Role stops and its mailboxes are released from it.",
    );
    expect(facts).toHaveTextContent("The Role and its history stay readable.");
  });

  it.each([
    ["draft", "This Role is a draft now."],
    ["active", "This Role is active now."],
    ["paused", "This Role is paused now."],
  ] as const)("says a %s Role's status", (roleStatus, words) => {
    draw({ ...roleArchiveProposalFixture, roleStatus });

    expect(
      screen.getByRole("list", { name: "What will change" }),
    ).toHaveTextContent(words);
  });
});
