import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { companyLookupFixture, okCall } from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyLookupCard } from "./company-lookup-card";

function modelOf(data: Parameters<typeof okCall<"company_lookup_results">>[1]) {
  const { view } = toToolCallView(okCall("company_lookup_results", data));
  if (view.state !== "ready" || !("droppedCount" in view.model)) {
    throw new Error("expected a ready lookup");
  }
  return view.model;
}

describe("CompanyLookupCard", () => {
  it("names the search and each company with the facts the provider gave", () => {
    renderWithIntl(<CompanyLookupCard model={modelOf(companyLookupFixture)} />);

    expect(screen.getByText("Companies found on the web")).toBeVisible();
    expect(
      screen.getByText(
        "Searched for: corporate card and spend management companies",
      ),
    ).toBeVisible();
    const list = screen.getByRole("list", { name: "Companies found" });
    const [ramp, brex] = within(list).getAllByRole("listitem");
    expect(within(ramp!).getByText("Ramp")).toBeVisible();
    expect(
      within(ramp!).getByText(
        "Austin, United States · 1,200 people · Founded 2018 · Latest round: Series D",
      ),
    ).toBeVisible();
    expect(
      within(ramp!).getByText("Builds payments tools for finance teams."),
    ).toBeVisible();
    expect(
      within(ramp!).getByText("Website: ramp-synthetic.test"),
    ).toBeVisible();
    expect(within(brex!).getByText("Brex")).toBeVisible();
    expect(within(brex!).queryByText(/people|Founded|Website/u)).toBeNull();
  });

  it("says how many results were left out and draws no link", () => {
    renderWithIntl(<CompanyLookupCard model={modelOf(companyLookupFixture)} />);

    expect(
      screen.getByText(
        "1 result left out because the provider gave no usable id or name.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing about results left out when none were", () => {
    renderWithIntl(
      <CompanyLookupCard
        model={modelOf({ ...companyLookupFixture, droppedCount: 0 })}
      />,
    );

    expect(screen.queryByText(/left out/u)).toBeNull();
  });
});
