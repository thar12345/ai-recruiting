import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  companyCreateProposalFixture,
  companyCreateProposalNoDomainFixture,
} from "@/features/chat/chat-fixtures";
import { toolResultViews } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyCreateProposalSummary } from "./company-create-proposal-summary";

function draw(data: typeof companyCreateProposalFixture) {
  renderWithIntl(
    <CompanyCreateProposalSummary
      model={toolResultViews.company_create_proposal.toModel(data)}
    />,
  );
}

describe("CompanyCreateProposalSummary", () => {
  it("names the Company, the website its research reads, the training use and when research starts", () => {
    draw(companyCreateProposalFixture);

    expect(screen.getByText("Create this Company")).toBeVisible();
    expect(screen.getByText("Warp Synthetic")).toBeVisible();
    const facts = screen.getByRole("list", { name: "What will be created" });
    expect(facts).toHaveTextContent("Website: warp-synthetic.test");
    expect(facts).toHaveTextContent(
      "Training use: Denied. You can change this on the Company page.",
    );
    expect(facts).toHaveTextContent(
      "Company research starts when you confirm.",
    );
  });

  it("draws the domain as text, never as a link", () => {
    draw(companyCreateProposalFixture);

    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says plainly when no website was given and the training use is allowed", () => {
    draw(companyCreateProposalNoDomainFixture);

    const facts = screen.getByRole("list", { name: "What will be created" });
    expect(facts).toHaveTextContent("No website given");
    expect(facts).not.toHaveTextContent("Website:");
    expect(facts).toHaveTextContent("Training use: Allowed.");
  });
});
