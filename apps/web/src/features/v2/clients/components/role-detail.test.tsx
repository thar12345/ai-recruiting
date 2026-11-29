import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleDraftRoles,
  type ActiveRole,
  type DraftRole,
} from "../../sample-data/roles";
import { RoleDetail, type ClientsDetailRole } from "./role-detail";

const detail = englishMessages.V2.Clients.detail;

function renderDetail(role: ClientsDetailRole) {
  return renderWithIntl(<RoleDetail detail={role} />);
}

function activeRole(roleId: ActiveRole["roleId"]): ActiveRole {
  const role = sampleActiveRoles.find(
    (candidate) => candidate.roleId === roleId,
  );
  if (role === undefined) throw new Error(`No sample role ${roleId}`);

  return role;
}

function draftRole(): DraftRole {
  const role = sampleDraftRoles[0];
  if (role === undefined) throw new Error("No sample draft role");

  return role;
}

function fieldValue(label: string): string | null {
  return screen.getByText(label).nextElementSibling?.textContent ?? null;
}

describe("RoleDetail", () => {
  it("writes each field of an active role with its label", () => {
    renderDetail({ kind: "active", role: activeRole("fe") });

    expect(
      screen.getByRole("region", { name: "Founding Engineer" }),
    ).toBeVisible();
    expect(fieldValue(detail.fields.cpl)).toBe("Your Name");
    expect(fieldValue(detail.fields.hiringManager)).toBe("Priya Shah, CTO");
    expect(fieldValue(detail.fields.location)).toBe("London, hybrid");
    expect(fieldValue(detail.fields.salaryBand)).toBe(
      "£90k–£110k + EMI options",
    );
    expect(fieldValue(detail.fields.roleBrain)).toBe(
      "Version 3 · updated Nov 18",
    );
    expect(fieldValue(detail.fields.opened)).toBe("Sep 2, 2026");
  });

  it("shows the company and the stage in words", () => {
    renderDetail({ kind: "active", role: activeRole("hod") });

    const region = screen.getByRole("region", { name: "Head of Design" });
    expect(within(region).getByText("Lumen")).toBeVisible();
    expect(within(region).getByText("Interviewing")).toBeVisible();
    expect(fieldValue(detail.fields.salaryBand)).toBe("€95k–€120k + equity");
  });

  it("links five screens with the company and role, labelled by their navigation names", () => {
    renderDetail({ kind: "active", role: activeRole("ae") });

    const group = screen.getByRole("group", { name: detail.openIn });
    expect(
      within(group)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual([
      "/v2/sourcing?company=northwind&role=ae",
      "/v2/outreach?company=northwind&role=ae",
      "/v2/triage?company=northwind&role=ae",
      "/v2/candidates?company=northwind&role=ae",
      "/v2/mcp?company=northwind&role=ae",
    ]);
  });

  it("says Unassigned when no CPL holds the role", () => {
    renderDetail({ kind: "active", role: activeRole("pe") });

    expect(fieldValue(detail.fields.cpl)).toBe(detail.unassigned);
  });

  it("shows a draft with its setup and what is missing, and no screens to open", () => {
    renderDetail({ kind: "draft", role: draftRole() });

    const region = screen.getByRole("region", { name: "Growth Marketer" });
    expect(within(region).getByText("Northwind")).toBeVisible();
    expect(within(region).getByText(detail.draftTag)).toBeVisible();
    expect(fieldValue(detail.fields.setup)).toBe("Role Brain building");
    expect(fieldValue(detail.fields.missing)).toBe(
      "Salary band · Hiring manager",
    );
    expect(screen.queryByRole("group", { name: detail.openIn })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says nothing is missing for a draft that lacks nothing", () => {
    renderDetail({
      kind: "draft",
      role: { ...draftRole(), missing: [] },
    });

    expect(fieldValue(detail.fields.missing)).toBe(
      englishMessages.V2.Roles.draft.nothingMissing,
    );
  });

  it("shows each archived role with its outcome and when it closed", () => {
    for (const role of sampleArchivedRoles) {
      const view = renderDetail({ kind: "archived", role });

      const region = screen.getByRole("region", { name: role.title });
      expect(
        within(region).getByText(
          englishMessages.V2.Roles.archived.outcome[role.outcome],
        ),
      ).toBeVisible();
      expect(fieldValue(detail.fields.closed)).toBe(role.closedOn);
      expect(screen.queryByRole("link")).toBeNull();
      view.unmount();
    }
  });
});
