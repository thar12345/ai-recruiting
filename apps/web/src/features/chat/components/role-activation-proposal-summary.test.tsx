import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds,
  roleActivationMemberZoneProposalFixture,
  roleActivationProposalFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleActivationProposalSummary } from "./role-activation-proposal-summary";

function draw(data: typeof roleActivationProposalFixture) {
  renderWithIntl(
    <RoleActivationProposalSummary
      model={toolResultViews.role_activation_proposal.toModel(data)}
    />,
  );
}

describe("RoleActivationProposalSummary", () => {
  it("names the Role and its company, and says what confirming does and does not do", () => {
    draw(roleActivationProposalFixture);

    expect(screen.getByText("Activate this Role")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will change" });
    expect(facts).toHaveTextContent("The Role moves from draft to active.");
    expect(facts).toHaveTextContent(
      "Confirming stores this time zone. It starts no search and sends no outreach.",
    );
  });

  it("says the time zone is the Role's own", () => {
    draw(roleActivationProposalFixture);

    expect(
      screen.getByRole("list", { name: "What will change" }),
    ).toHaveTextContent(
      "Time zone: America/Toronto, the one this Role already has",
    );
  });

  it("says the time zone is the one the Member gave", () => {
    draw(roleActivationMemberZoneProposalFixture);

    expect(
      screen.getByRole("list", { name: "What will change" }),
    ).toHaveTextContent("Time zone: Europe/London, the one you gave");
  });
});
