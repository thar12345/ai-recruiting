import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  candidateDecisionApprovalProposalFixture,
  candidateDecisionProposalFixture,
  chatFixtureIds,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CandidateDecisionProposalSummary } from "./candidate-decision-proposal-summary";

function draw(data: typeof candidateDecisionProposalFixture) {
  renderWithIntl(
    <CandidateDecisionProposalSummary
      model={toolResultViews.candidate_decision_proposal.toModel(data)}
    />,
  );
}

describe("CandidateDecisionProposalSummary", () => {
  it("says what will be decided: the action, the reason, the run and how many", () => {
    draw(candidateDecisionProposalFixture);

    expect(screen.getByText("Reject these candidates")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${chatFixtureIds.roleA1}`);
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will be decided" });
    expect(facts).toHaveTextContent("Reason: Wrong industry");
    expect(facts).toHaveTextContent("From search run 2");
    expect(facts).toHaveTextContent("12 candidates listed");
  });

  it("says who was left out and why, as text, naming only the reasons that apply", () => {
    draw(candidateDecisionProposalFixture);

    expect(
      within(
        screen.getByRole("list", { name: "What will be decided" }),
      ).getByText("Left out: 2 already decided and 1 suppressed"),
    ).toBeVisible();
    expect(screen.queryByText(/not reviewable/u)).toBeNull();
  });

  it("omits the left-out line when nobody was left out", () => {
    draw(candidateDecisionApprovalProposalFixture);

    expect(screen.queryByText(/Left out/u)).toBeNull();
  });

  it("words an approval and lists every reason it carries", () => {
    draw(candidateDecisionApprovalProposalFixture);

    expect(screen.getByText("Approve these candidates")).toBeVisible();
    expect(
      screen.getByText("Reason: Strong trajectory and Target company match"),
    ).toBeVisible();
    expect(screen.getByText("3 candidates listed")).toBeVisible();
  });

  it("says nothing is decided before the Member confirms", () => {
    draw(candidateDecisionProposalFixture);

    expect(
      screen.getByText(
        "Nothing is decided until you confirm. Remove anyone first to keep them out.",
      ),
    ).toBeVisible();
  });

  it("names no candidate itself: the card's list does", () => {
    draw(candidateDecisionProposalFixture);

    expect(screen.queryByText("Priya Synthetic")).toBeNull();
  });
});
