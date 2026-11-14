import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import { companyListFixture, okCall } from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyListCard } from "./company-list-card";

describe("CompanyListCard", () => {
  it("lists every Company with a link to it", () => {
    const { view } = toToolCallView(okCall("company_list", companyListFixture));
    if (view.state !== "ready" || !("companies" in view.model)) {
      throw new Error("expected a ready company list");
    }

    renderWithIntl(<CompanyListCard model={view.model} />);

    const list = screen.getByRole("list", { name: "Companies" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(
      within(items[0]!).getByRole("link", { name: "Northwind Synthetic" }),
    ).toHaveAttribute("href", "/companies/northwind-synthetic");
    expect(within(items[0]!).getByText("northwind.example.test")).toBeVisible();
    expect(
      within(items[1]!).getByRole("link", { name: "Contoso Synthetic" }),
    ).toHaveAttribute("href", "/companies/contoso-synthetic");
  });
});
