import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  companyDetailBareFixture,
  companyDetailFixture,
  okCall,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyCard } from "./company-card";

function modelOf(data: Parameters<typeof okCall<"company_detail">>[1]) {
  const { view } = toToolCallView(okCall("company_detail", data));
  if (view.state !== "ready" || !("roleCounts" in view.model)) {
    throw new Error("expected a ready company detail");
  }
  return view.model;
}

describe("CompanyCard", () => {
  it("links the name to the Company and shows its domain and Role counts", () => {
    renderWithIntl(<CompanyCard model={modelOf(companyDetailFixture)} />);

    expect(
      screen.getByRole("link", { name: "Northwind Synthetic" }),
    ).toHaveAttribute("href", "/companies/northwind-synthetic");
    expect(screen.getByText("northwind.example.test")).toBeVisible();
    expect(screen.getByText("2 active, 1 draft, 1 archived")).toBeVisible();
  });

  it("draws a Company with no domain, logo or Roles", () => {
    renderWithIntl(<CompanyCard model={modelOf(companyDetailBareFixture)} />);

    expect(
      screen.getByRole("link", { name: "Contoso Synthetic" }),
    ).toBeVisible();
    expect(screen.getByText("CS")).toBeVisible();
    expect(screen.getByText("0 active, 0 draft, 0 archived")).toBeVisible();
  });
});
