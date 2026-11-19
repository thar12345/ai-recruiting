import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../messages/en.json";
import type { AutonomousSourcingRoleView } from "@/features/autonomous-sourcing/autonomous-sourcing-role-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingRoleHeader } from "./autonomous-sourcing-role-header";

const copy = englishMessages.Product.AutonomousSourcing.role;
const view: AutonomousSourcingRoleView = Object.freeze({
  companies: Object.freeze({
    identified: Object.freeze([]),
    pending: Object.freeze([]),
    truncated: false,
    unidentified: Object.freeze([]),
  }),
  companyName: "Alpha Co",
  cycle: null,
  enabled: true,
  roleId: "00000000-0000-4000-8000-000000000201",
  roleTitle: "Staff Engineer",
  spend: Object.freeze({ monthUsd: 0, monthlyCapUsd: 500 }),
  startBlocker: null,
});

describe("AutonomousSourcingRoleHeader", () => {
  it("shows the Role, its client and the switch, with the way back to the list", () => {
    renderWithIntl(<AutonomousSourcingRoleHeader view={view} />);

    expect(
      screen.getByRole("heading", { level: 1, name: "Staff Engineer" }),
    ).toBeVisible();
    expect(screen.getByText("Alpha Co")).toBeVisible();
    expect(screen.getByText(copy.enabledBadge)).toBeVisible();
    const breadcrumb = screen.getByRole("navigation", {
      name: copy.breadcrumbLabel,
    });
    expect(
      within(breadcrumb).getByRole("link", { name: copy.backToList }),
    ).toHaveAttribute("href", "/beta/autonomous-sourcing");
    expect(within(breadcrumb).getByText("Staff Engineer")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("shows an off Role as off", () => {
    renderWithIntl(
      <AutonomousSourcingRoleHeader view={{ ...view, enabled: false }} />,
    );

    expect(screen.getByText(copy.disabledBadge)).toBeVisible();
    expect(screen.queryByText(copy.enabledBadge)).toBeNull();
  });
});
