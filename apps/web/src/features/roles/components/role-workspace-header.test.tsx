import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RoleWorkspaceTabGate } from "@provena/domain";

vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/candidates",
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { RoleWorkspaceHeader } from "./role-workspace-header";

const roleId = "00000000-0000-4000-8000-000000000301";
const lockedTabsDescriptionId = "role-workspace-locked-tabs-description";

function renderHeader(tabGate: RoleWorkspaceTabGate) {
  return renderWithIntl(
    <RoleWorkspaceHeader
      roleId={roleId}
      roleTitle="Account Executive"
      companyName="Acme"
      companySlug="acme"
      lifecycleStatus="paused"
      tabGate={tabGate}
    />,
  );
}

describe("RoleWorkspaceHeader", () => {
  it("renders only the supplied persisted identity", () => {
    renderHeader({ state: "locked", reason: "brain_unavailable" });

    expect(
      screen.getByRole("heading", { name: "Account Executive" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute(
      "href",
      "/companies/acme",
    );
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.queryByText("Warp")).not.toBeInTheDocument();
    expect(screen.queryByText("Sr SDR")).not.toBeInTheDocument();
  });

  it("describes tabs locked because Brain readiness is unavailable", () => {
    renderHeader({ state: "locked", reason: "brain_unavailable" });

    const description =
      "Role Brain approval is unavailable. Sourcing, Candidates, and Outreach stay locked.";

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      `/roles/${roleId}`,
    );
    expect(screen.getByText(description)).toBeVisible();
    for (const name of ["Sourcing", "Candidates", "Outreach"]) {
      const tab = screen.getByRole("button", { name });
      expect(tab).toBeDisabled();
      expect(tab).toHaveAttribute("aria-describedby", lockedTabsDescriptionId);
      expect(tab).toHaveAccessibleDescription(description);
    }
  });

  it("locks downstream tabs until the Role Brain is approved", () => {
    renderHeader({ state: "locked", reason: "brain_not_approved" });

    const description =
      "Approve the current Role Brain to unlock Sourcing, Candidates, and Outreach.";

    expect(screen.getByText(description)).toBeVisible();
    for (const name of ["Sourcing", "Candidates", "Outreach"]) {
      const tab = screen.getByRole("button", { name });
      expect(tab).toBeDisabled();
      expect(tab).toHaveAttribute("aria-describedby", lockedTabsDescriptionId);
      expect(tab).toHaveAccessibleDescription(description);
    }
  });

  it("builds unlocked tab links from the real Role UUID", () => {
    renderHeader({ state: "unlocked" });

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      `/roles/${roleId}`,
    );
    expect(screen.getByRole("link", { name: "Sourcing" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing`,
    );
    expect(screen.getByRole("link", { name: "Candidates" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/candidates`,
    );
    expect(screen.getByRole("link", { name: "Outreach" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/outreach`,
    );
  });
});
