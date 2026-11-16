import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  companyBrainFixture,
  companyBrainResearchingFixture,
  okCall,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyBrainCard } from "./company-brain-card";

function modelOf(data: Parameters<typeof okCall<"company_brain">>[1]) {
  const { view } = toToolCallView(okCall("company_brain", data));
  if (view.state !== "ready" || !("contentState" in view.model)) {
    throw new Error("expected a ready Company Brain");
  }
  return view.model;
}

describe("CompanyBrainCard", () => {
  it("says what the Brain holds, in words, and links to the Company", () => {
    renderWithIntl(<CompanyBrainCard model={modelOf(companyBrainFixture)} />);

    expect(screen.getByText("Company Brain")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Northwind Synthetic" }),
    ).toHaveAttribute("href", "/companies/northwind-synthetic");
    expect(screen.getByText("Partly filled")).toBeVisible();
    expect(screen.getByText("4 items in 3 sections")).toBeVisible();
    expect(screen.queryByText(/Research/u)).toBeNull();
  });

  it("says nothing is saved yet while research runs on a Company with no Brain", () => {
    renderWithIntl(
      <CompanyBrainCard model={modelOf(companyBrainResearchingFixture)} />,
    );

    expect(screen.getByText("Not started")).toBeVisible();
    expect(screen.getByText("Nothing saved yet")).toBeVisible();
    expect(screen.getByText("Researching now")).toBeVisible();
  });

  it.each([
    ["pending", "Research queued"],
    ["retrying", "Retrying research"],
    ["failed", "Research failed"],
    ["dead_lettered", "Research stopped after repeated failures"],
    ["stale", "Research result not applied"],
    ["not_started", "Research not started"],
  ] as const)("captions %s research as %s", (research, caption) => {
    renderWithIntl(
      <CompanyBrainCard
        model={modelOf({ ...companyBrainFixture, research })}
      />,
    );

    expect(screen.getByText(caption)).toBeVisible();
  });

  it.each([
    ["completed", "Complete"],
    ["empty", "Nothing found"],
    ["legacy_unverified", "Not verified"],
    ["absent", "Not started"],
  ] as const)(
    "names a %s Brain %s in text, not colour alone",
    (state, label) => {
      renderWithIntl(
        <CompanyBrainCard
          model={modelOf({ ...companyBrainFixture, contentState: state })}
        />,
      );

      expect(screen.getByText(label)).toBeVisible();
    },
  );

  it("draws counts and states, never the text the model reads", () => {
    const { container } = renderWithIntl(
      <CompanyBrainCard model={modelOf(companyBrainFixture)} />,
    );

    expect(container).not.toHaveTextContent("Builds payments tools.");
    expect(container).not.toHaveTextContent("Fabrikam Synthetic");
  });
});
