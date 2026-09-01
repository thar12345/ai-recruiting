import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import { CompanyScreen } from "./company-screen";

/**
 * The suppression fixtures are dropped rather than rendered when an identifier
 * does not normalize, so a typo in one would otherwise disappear silently.
 * These assertions are what turns that into a failing test.
 */
describe("CompanyScreen suppression fixtures", () => {
  it("renders every Warp suppression fixture", () => {
    renderWithIntl(<CompanyScreen companyId="warp" />);

    expect(screen.getByText("Marcus Lee")).toBeInTheDocument();
    expect(screen.getByText("marcus@example.com")).toBeInTheDocument();
    expect(screen.getByText("Avery Ross")).toBeInTheDocument();
    expect(screen.getByText("linkedin.com/in/avery-ross")).toBeInTheDocument();
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
  });

  it("renders every Nimbus Health suppression fixture", () => {
    renderWithIntl(<CompanyScreen companyId="nimbus-health" />);

    expect(screen.getByText("Taylor Wong")).toBeInTheDocument();
    expect(screen.getByText("taylor@example.com")).toBeInTheDocument();
    expect(screen.getByText("Morgan Patel")).toBeInTheDocument();
    expect(
      screen.getByText("linkedin.com/in/morgan-patel"),
    ).toBeInTheDocument();
    expect(screen.getByText("2 people suppressed")).toBeInTheDocument();
  });

  it("keeps each Company's list to that Company", () => {
    renderWithIntl(<CompanyScreen companyId="nimbus-health" />);

    expect(screen.queryByText("Marcus Lee")).not.toBeInTheDocument();
    expect(screen.queryByText("marcus@example.com")).not.toBeInTheDocument();
  });

  it("does not link fixture Roles into the live Role workspace", () => {
    renderWithIntl(<CompanyScreen companyId="warp" />);

    expect(screen.getByRole("table", { name: "Roles" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Roles" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(
      document.querySelector('a[href="/roles/demo-role"]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('a[href="/roles/founding-ae"]'),
    ).not.toBeInTheDocument();
  });
});
