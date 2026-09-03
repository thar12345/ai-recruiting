import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyRolesTable } from "./company-roles-table";

describe("CompanyRolesTable", () => {
  it("links only persisted Company-scoped role identities", () => {
    renderWithIntl(
      <CompanyRolesTable
        state={{
          status: "ready",
          roles: [
            {
              createdAt: new Date("2026-09-01T00:00:00.000Z"),
              roleId: "00000000-0000-4000-8000-000000000301",
              status: "draft",
              title: "Account Executive",
            },
          ],
        }}
      />,
    );

    expect(
      screen.getAllByRole("link", { name: "Account Executive" })[0],
    ).toHaveAttribute("href", "/roles/00000000-0000-4000-8000-000000000301");
    expect(screen.queryByText(/approved this week/iu)).not.toBeInTheDocument();
  });

  it("renders explicit empty and unavailable states", () => {
    const { rerender } = renderWithIntl(
      <CompanyRolesTable state={{ status: "ready", roles: [] }} />,
    );
    expect(screen.getByText("No roles yet")).toBeVisible();

    rerender(<CompanyRolesTable state={{ status: "unavailable" }} />);
    expect(screen.getByText("Roles unavailable")).toBeVisible();
  });
});
