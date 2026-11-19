import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/autonomous-sourcing/autonomous-sourcing-actions", () => ({
  setAutonomousSourcingAction: vi.fn(),
}));

import englishMessages from "../../../../messages/en.json";
import type {
  AutonomousSourcingHomeView,
  AutonomousSourcingRowView,
} from "@/features/autonomous-sourcing/autonomous-sourcing-state";
import { renderWithIntl } from "@/test/render-with-intl";

import { AutonomousSourcingScreen } from "./autonomous-sourcing-screen";

const copy = englishMessages.Product.AutonomousSourcing;
const row = (
  overrides: Partial<AutonomousSourcingRowView>,
): AutonomousSourcingRowView =>
  Object.freeze({
    companyName: "Alpha Co",
    enabled: false,
    lockVersion: "0",
    readiness: "ready",
    roleId: "00000000-0000-4000-8000-000000000201",
    roleTitle: "Staff Engineer",
    ...overrides,
  });
const view: AutonomousSourcingHomeView = Object.freeze({
  limits: Object.freeze({
    companiesPerCycle: 15,
    cycleCapUsd: 75,
    monthlyRoleCapUsd: 500,
    profilesPerCompany: 50,
  }),
  rows: Object.freeze([
    row({}),
    row({
      companyName: "Beta Co",
      enabled: true,
      lockVersion: "2",
      roleId: "00000000-0000-4000-8000-000000000202",
      roleTitle: "Designer",
    }),
    row({
      companyName: "Gamma Co",
      readiness: "role_brain_not_approved",
      roleId: "00000000-0000-4000-8000-000000000203",
      roleTitle: "Analyst",
    }),
    row({
      companyName: "Delta Co",
      readiness: "company_brain_missing",
      roleId: "00000000-0000-4000-8000-000000000204",
      roleTitle: "Recruiter",
    }),
  ]),
  truncated: false,
});

describe("AutonomousSourcingScreen", () => {
  it("links each Role's title to its autonomous sourcing page", () => {
    renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "ready", view }} />,
    );

    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      [
        "Staff Engineer",
        "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000201",
      ],
      [
        "Designer",
        "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000202",
      ],
      [
        "Analyst",
        "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000203",
      ],
      [
        "Recruiter",
        "/beta/autonomous-sourcing/00000000-0000-4000-8000-000000000204",
      ],
    ]);
  });

  it("lists every active Role with its client and switch", () => {
    renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "ready", view }} />,
    );

    expect(
      screen.getByRole("heading", { level: 1, name: copy.title }),
    ).toBeVisible();
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual([copy.roleColumn, copy.companyColumn, copy.switchColumn]);
    expect(
      rows.map((item) => within(item).getAllByRole("cell")[0]?.textContent),
    ).toEqual(["Staff Engineer", "Designer", "Analyst", "Recruiter"]);
    expect(within(rows[1]!).getByText("Beta Co")).toBeVisible();
    expect(
      screen
        .getAllByRole("switch")
        .map((control) => control.getAttribute("aria-checked")),
    ).toEqual(["false", "true", "false", "false"]);
  });

  it("shows the limits from the stored policy", () => {
    renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "ready", view }} />,
    );

    expect(
      screen.getByText(
        "Starting limits: $75.00 a cycle, $500.00 a Role each month, 50 profiles a company, 15 companies a cycle.",
      ),
    ).toBeVisible();
  });

  it("disables only the off Roles that are not ready, each with its reason", () => {
    renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "ready", view }} />,
    );

    const disabled = screen
      .getAllByRole("switch")
      .filter((control) => control.getAttribute("aria-disabled") === "true");
    expect(
      disabled.map((control) => control.getAttribute("aria-label")),
    ).toEqual([
      "Autonomous sourcing for Analyst",
      "Autonomous sourcing for Recruiter",
    ]);
    expect(disabled[0]).toHaveAccessibleDescription(
      expect.stringContaining(copy.readiness.role_brain_not_approved),
    );
    expect(disabled[1]).toHaveAccessibleDescription(
      expect.stringContaining(copy.readiness.company_brain_missing),
    );
  });

  it("says when more Roles exist than the page lists", () => {
    const first = renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "ready", view }} />,
    );
    expect(screen.queryByText(copy.truncated)).toBeNull();
    first.unmount();

    renderWithIntl(
      <AutonomousSourcingScreen
        state={{ status: "ready", view: { ...view, truncated: true } }}
      />,
    );
    expect(screen.getByText(copy.truncated)).toBeVisible();
  });

  it("explains an empty list instead of drawing an empty table", () => {
    renderWithIntl(<AutonomousSourcingScreen state={{ status: "empty" }} />);

    expect(screen.getByText(copy.empty.title)).toBeVisible();
    expect(screen.getByText(copy.empty.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("announces a failed read and draws no list", () => {
    renderWithIntl(
      <AutonomousSourcingScreen state={{ status: "unavailable" }} />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(copy.unavailable.title);
    expect(screen.getByText(copy.unavailable.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(copy.empty.title)).toBeNull();
  });
});
