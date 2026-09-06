import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompaniesScreen } from "./companies-screen";

describe("CompaniesScreen", () => {
  it("links persisted Companies to their existing Company pages", () => {
    renderWithIntl(
      <CompaniesScreen
        state={{
          companies: [
            {
              companyId: "00000000-0000-4000-8000-000000000401",
              name: "Acme Corporation",
              primaryDomain: "acme.example",
              slug: "acme",
            },
          ],
          status: "ready",
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Acme Corporation" }),
    ).toHaveAttribute("href", "/companies/acme");
    expect(screen.getByText("AC")).toBeVisible();
    expect(screen.getByText("acme.example")).toBeVisible();
    expect(screen.queryByText("Preview data")).not.toBeInTheDocument();
  });

  it("renders the empty state when no persisted Companies exist", () => {
    renderWithIntl(
      <CompaniesScreen state={{ companies: [], status: "ready" }} />,
    );

    expect(screen.getByText("No companies yet")).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("renders read failures explicitly instead of as an empty register", () => {
    renderWithIntl(<CompaniesScreen state={{ status: "unavailable" }} />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Companies are temporarily unavailable",
    );
    expect(screen.queryByText("No companies yet")).not.toBeInTheDocument();
  });
});
