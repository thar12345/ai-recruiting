import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { V2ShellProvider } from "../../shell/v2-shell-provider";
import { V2RolesScreen, type RolesSampleState } from "./roles-screen";
import type { RolesTableView } from "./roles-table";

const roles = englishMessages.V2.Roles;
const productRoles = englishMessages.Product.Roles;

function renderScreen(
  options: {
    initialView?: RolesTableView;
    sampleState?: RolesSampleState;
  } = {},
) {
  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <V2RolesScreen
        initialView={options.initialView ?? "active"}
        sampleState={options.sampleState ?? "ready"}
      />
    </V2ShellProvider>,
  );
}

function columnHeaders(): string[] {
  return screen
    .getAllByRole("columnheader")
    .map((header) => header.textContent ?? "");
}

describe("V2RolesScreen", () => {
  it("shows one heading, a New role button and the three tab counts", () => {
    renderScreen();

    expect(
      screen.getAllByRole("heading", { level: 1, name: roles.title }),
    ).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: productRoles.create.trigger }),
    ).toBeEnabled();
    expect(screen.getByRole("group", { name: roles.tabs.label })).toBeVisible();
    expect(screen.getByRole("button", { name: "Active 4" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Draft 1" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Archived 2" })).toBeVisible();
  });

  it("gives each tab its own columns", () => {
    renderScreen();
    expect(columnHeaders()).toEqual([
      "Role",
      "Stage",
      "Ready pool",
      "Outreach",
      "With client",
      "CPL",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Draft 1" }));
    expect(columnHeaders()).toEqual([
      "Role",
      "Setup",
      "Missing before it can start",
      "CPL",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Archived 2" }));
    expect(columnHeaders()).toEqual(["Role", "Outcome", "Closed", "CPL"]);
  });

  it("states overdue, paused, unassigned and target reached in words", () => {
    renderScreen();

    expect(screen.getByText("Overdue · 4 business days")).toBeVisible();
    expect(screen.getByText("1 business day")).toBeVisible();
    expect(screen.getByText(productRoles.table.paused)).toBeVisible();
    expect(screen.getByText(productRoles.table.unassigned)).toBeVisible();
    expect(screen.getByText(roles.readyPool.targetReached)).toBeVisible();
    expect(screen.getByText("14 of 20")).toBeVisible();
    expect(screen.getByText("Round 3 · sourcing")).toBeVisible();
    expect(screen.getByText("Round 1 · outreach")).toBeVisible();
    expect(screen.getByText(roles.outreach.templateAwaiting)).toBeVisible();
    expect(
      screen.getByRole("progressbar", {
        name: "Ready pool for Founding Engineer",
      }),
    ).toHaveAttribute("aria-valuenow", "14");
  });

  it("labels each table's scroll region and keeps it focusable", () => {
    renderScreen();

    expect(
      screen.getByRole("region", {
        name: productRoles.table.views.active.title,
      }),
    ).toHaveAttribute("tabindex", "0");
  });

  it("links a role to its Sourcing queue and its company to the company queue", () => {
    renderScreen();
    const row = screen
      .getByRole("link", { name: "Founding Engineer" })
      .closest("tr");

    expect(
      screen.getByRole("link", { name: "Founding Engineer" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=string&role=fe");
    expect(
      within(row as HTMLElement).getByRole("link", { name: "String" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=string");
    expect(
      screen.getByRole("link", { name: "Head of Design" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=lumen&role=hod");
  });

  it("links draft and archived roles to their company only", () => {
    renderScreen();

    fireEvent.click(screen.getByRole("button", { name: "Draft 1" }));
    expect(
      screen.getByRole("link", { name: "Growth Marketer" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=northwind");
    expect(screen.getByText("Salary band · Hiring manager")).toBeVisible();
    expect(screen.getByText(roles.draft.setup.roleBrainBuilding)).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Archived 2" }));
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=lumen");
    expect(screen.getByText("12 Oct 2026")).toBeVisible();
    expect(screen.getByText(roles.archived.outcome.hired)).toBeVisible();
    expect(screen.getByText(roles.archived.outcome.cancelled)).toBeVisible();
  });

  it("opens on the tab it was given", () => {
    renderScreen({ initialView: "archived" });

    expect(screen.getByRole("button", { name: "Archived 2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("Brand Designer")).toBeVisible();
  });

  it("filters the current tab by role or company and keeps the query across tabs", () => {
    renderScreen();
    const search = screen.getByRole("searchbox", { name: roles.search.label });

    fireEvent.change(search, { target: { value: "  string " } });
    expect(screen.getByText("Founding Engineer")).toBeVisible();
    expect(screen.getByText("Product Engineer")).toBeVisible();
    expect(screen.queryByText("Head of Design")).toBeNull();
    // The counts ignore the search.
    expect(screen.getByRole("button", { name: "Active 4" })).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Draft 1" }));
    expect(
      screen.getByRole("searchbox", { name: roles.search.label }),
    ).toHaveValue("  string ");
    expect(screen.getByText("No roles match “string”.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();

    fireEvent.change(search, { target: { value: "growth" } });
    expect(screen.getByText("Growth Marketer")).toBeVisible();
  });

  it("shows the empty copy for each tab in the empty preview state", () => {
    renderScreen({ sampleState: "empty" });

    expect(screen.getByText(productRoles.empty.active.title)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Draft 0" }));
    expect(screen.getByText(productRoles.empty.draft.title)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Archived 0" }));
    expect(
      screen.getByText(productRoles.empty.archived.description),
    ).toBeVisible();
  });

  it("shows an alert and disables New role in the unavailable preview state", () => {
    renderScreen({ sampleState: "unavailable" });

    expect(screen.getByRole("alert")).toHaveTextContent(
      productRoles.unavailable.title,
    );
    expect(
      screen.getByRole("button", { name: productRoles.create.trigger }),
    ).toBeDisabled();
    expect(screen.getByRole("link", { name: roles.retry })).toHaveAttribute(
      "href",
      "/v2/roles",
    );
    expect(screen.queryByRole("table")).toBeNull();
  });
});
