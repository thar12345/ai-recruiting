import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/autonomous-sourcing/autonomous-sourcing-actions", () => ({
  setAutonomousSourcingAction: vi.fn(),
}));

import englishMessages from "../../../../messages/en.json";
import {
  currentPolicyFixture,
  policyWeekTimeZone,
} from "@/features/autonomous-sourcing/autonomous-sourcing-policy-test-fixtures";
import type { AutonomousSourcingPolicyState } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-state";
import { toAutonomousSourcingPolicyView } from "@/features/autonomous-sourcing/autonomous-sourcing-policy-view-model";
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
    personaMode: "per_company",
    readiness: "ready",
    roleId: "00000000-0000-4000-8000-000000000201",
    roleTitle: "Staff Engineer",
    ...overrides,
  });
const policy: AutonomousSourcingPolicyState = Object.freeze({
  status: "ready",
  view: toAutonomousSourcingPolicyView(
    currentPolicyFixture(),
    policyWeekTimeZone,
  ),
});
const view: AutonomousSourcingHomeView = Object.freeze({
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
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view }}
      />,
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
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view }}
      />,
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

  it("shows a Role in Role personas a link to the new sourcing in place of its switch, and leaves the other rows as they were", () => {
    const personasId = "00000000-0000-4000-8000-000000000205";
    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{
          status: "ready",
          view: Object.freeze({
            rows: Object.freeze([
              ...view.rows,
              row({
                companyName: "Epsilon Co",
                enabled: true,
                lockVersion: "3",
                personaMode: "role_personas",
                roleId: personasId,
                roleTitle: "Principal",
              }),
            ]),
            truncated: false,
          }),
        }}
      />,
    );

    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    const personasRow = rows[4]!;
    const link = within(personasRow).getByRole("link", {
      name: "Open Principal in the new sourcing",
    });
    expect(link).toHaveAttribute("href", `/v2/sourcing?role=${personasId}`);
    expect(within(personasRow).getByText(copy.rolePersonas.line)).toBeVisible();
    expect(within(personasRow).queryByRole("switch")).toBeNull();
    for (const perCompany of rows.slice(0, 4)) {
      expect(within(perCompany).getByRole("switch")).toBeVisible();
      expect(within(perCompany).queryByText(copy.rolePersonas.line)).toBeNull();
    }
    expect(screen.getAllByRole("switch")).toHaveLength(4);
  });

  it("links to the review metrics across Roles from the page header, in every state and outside the settings", () => {
    for (const state of [
      { status: "ready", view },
      { status: "empty" },
      { status: "unavailable" },
    ] as const) {
      const rendered = renderWithIntl(
        <AutonomousSourcingScreen policy={policy} state={state} />,
      );
      const link = screen.getByRole("link", { name: copy.metricsLink });
      expect(link).toHaveAttribute("href", "/beta/autonomous-sourcing/metrics");
      expect(screen.getByRole("banner")).toContainElement(link);
      expect(
        screen.getByRole("region", { name: copy.settings.title }),
      ).not.toContainElement(link);
      rendered.unmount();
    }
  });

  it("shows the settings in force in place of the old limits line", () => {
    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view }}
      />,
    );

    expect(
      screen.getByRole("region", { name: copy.settings.title }),
    ).toBeVisible();
    expect(screen.queryByText(/Starting limits/u)).toBeNull();
  });

  it("shows the settings in every state of the Roles, below them", () => {
    for (const state of [
      { status: "ready", view },
      { status: "empty" },
      { status: "unavailable" },
    ] as const) {
      const rendered = renderWithIntl(
        <AutonomousSourcingScreen policy={policy} state={state} />,
      );
      const heading = screen.getByRole("heading", {
        level: 2,
        name: copy.settings.title,
      });
      expect(heading).toBeVisible();
      expect(
        screen
          .getByRole("heading", { level: 1, name: copy.title })
          .compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      rendered.unmount();
    }
  });

  it("keeps the Roles when the settings cannot be read, and the settings when the Roles cannot", () => {
    const failedSettings = renderWithIntl(
      <AutonomousSourcingScreen
        policy={{ status: "unavailable" }}
        state={{ status: "ready", view }}
      />,
    );
    expect(screen.getAllByRole("switch")).toHaveLength(4);
    expect(screen.getByRole("alert")).toHaveTextContent(
      copy.settings.unavailable.title,
    );
    failedSettings.unmount();

    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "unavailable" }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(copy.unavailable.title);
    expect(
      screen.getByRole("region", { name: copy.settings.title }),
    ).toBeVisible();
    expect(screen.getAllByRole("button")).toHaveLength(7);
  });

  it("disables only the off Roles that are not ready, each with its reason", () => {
    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view }}
      />,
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
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view }}
      />,
    );
    expect(screen.queryByText(copy.truncated)).toBeNull();
    first.unmount();

    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "ready", view: { ...view, truncated: true } }}
      />,
    );
    expect(screen.getByText(copy.truncated)).toBeVisible();
  });

  it("explains an empty list instead of drawing an empty table", () => {
    renderWithIntl(
      <AutonomousSourcingScreen policy={policy} state={{ status: "empty" }} />,
    );

    expect(screen.getByText(copy.empty.title)).toBeVisible();
    expect(screen.getByText(copy.empty.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("announces a failed read and draws no list", () => {
    renderWithIntl(
      <AutonomousSourcingScreen
        policy={policy}
        state={{ status: "unavailable" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(copy.unavailable.title);
    expect(screen.getByText(copy.unavailable.description)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByText(copy.empty.title)).toBeNull();
  });
});
