import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname }));

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleNav } from "./autonomous-sourcing-role-nav";

const copy = englishMessages.Product.AutonomousSourcing.role.nav;
const roleId = "00000000-0000-4000-8000-000000000201";

describe("AutonomousSourcingRoleNav", () => {
  beforeEach(() => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/companies`;
  });

  it("links the Companies and Searches pages and marks the current one", () => {
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const nav = screen.getByRole("navigation", { name: copy.label });
    const companies = screen.getByRole("link", { name: copy.companies });
    const searches = screen.getByRole("link", { name: copy.searches });
    expect(nav).toContainElement(companies);
    expect(nav).toContainElement(searches);
    expect(companies).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/companies`,
    );
    expect(searches).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/searches`,
    );
    expect(companies).toHaveAttribute("aria-current", "page");
    expect(searches).not.toHaveAttribute("aria-current");
  });

  it("marks Searches current on its own page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}/searches`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    expect(screen.getByRole("link", { name: copy.searches })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: copy.companies }),
    ).not.toHaveAttribute("aria-current");
  });

  it("does not mark a link current on another page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    for (const name of [copy.companies, copy.searches]) {
      expect(screen.getByRole("link", { name })).not.toHaveAttribute(
        "aria-current",
      );
    }
  });
});
