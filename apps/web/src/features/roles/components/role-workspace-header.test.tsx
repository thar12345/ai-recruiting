import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/roles/00000000-0000-4000-8000-000000000301/candidates",
}));

import { renderWithIntl } from "@/test/render-with-intl";

import { RoleWorkspaceHeader } from "./role-workspace-header";

const roleId = "00000000-0000-4000-8000-000000000301";

function renderHeader(brainStatus: "approved" | "draft" | "empty") {
  return renderWithIntl(
    <RoleWorkspaceHeader
      roleId={roleId}
      roleTitle="Account Executive"
      companyName="Acme"
      companySlug="acme"
      lifecycleStatus="paused"
      brainStatus={brainStatus}
    />,
  );
}

describe("RoleWorkspaceHeader", () => {
  it("renders only the supplied persisted identity and locks downstream tabs", () => {
    renderHeader("empty");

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
    expect(screen.getByRole("button", { name: "Sourcing" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Candidates" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Outreach" })).toBeDisabled();
  });

  it("builds approved tab links from the real Role UUID", () => {
    renderHeader("approved");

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
