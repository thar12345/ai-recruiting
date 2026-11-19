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

  it("links the Companies page and marks it as the current page", () => {
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    const nav = screen.getByRole("navigation", { name: copy.label });
    const link = screen.getByRole("link", { name: copy.companies });
    expect(nav).toContainElement(link);
    expect(link).toHaveAttribute(
      "href",
      `/beta/autonomous-sourcing/${roleId}/companies`,
    );
    expect(link).toHaveAttribute("aria-current", "page");
  });

  it("does not mark the link current on another page", () => {
    mocks.pathname = `/beta/autonomous-sourcing/${roleId}`;
    renderWithIntl(<AutonomousSourcingRoleNav roleId={roleId} />);

    expect(
      screen.getByRole("link", { name: copy.companies }),
    ).not.toHaveAttribute("aria-current");
  });
});
