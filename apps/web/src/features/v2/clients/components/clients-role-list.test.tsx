import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import type { RolesTableView } from "../../roles/components/roles-table";
import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleDraftRoles,
} from "../../sample-data/roles";
import { ClientsRoleList } from "./clients-role-list";

const clients = englishMessages.V2.Clients;
const roles = englishMessages.V2.Roles;
const productRoles = englishMessages.Product.Roles;

function renderList(
  options: {
    companyName?: string | null;
    active?: typeof sampleActiveRoles;
    drafts?: typeof sampleDraftRoles;
    archived?: typeof sampleArchivedRoles;
    view?: RolesTableView;
    onViewChange?: (view: RolesTableView) => void;
  } = {},
) {
  return renderWithIntl(
    <ClientsRoleList
      active={options.active ?? sampleActiveRoles}
      archived={options.archived ?? sampleArchivedRoles}
      companyName={options.companyName ?? null}
      drafts={options.drafts ?? sampleDraftRoles}
      onViewChange={options.onViewChange ?? (() => undefined)}
      view={options.view ?? "active"}
    />,
  );
}

function columnHeaders(): string[] {
  return screen
    .getAllByRole("columnheader")
    .map((header) => header.textContent ?? "");
}

describe("ClientsRoleList", () => {
  it("titles the list for every company or for one", () => {
    const view = renderList();
    expect(
      screen.getByRole("heading", { level: 2, name: clients.list.allRoles }),
    ).toBeVisible();
    view.unmount();

    renderList({ companyName: "String" });
    expect(
      screen.getByRole("heading", { level: 2, name: "String roles" }),
    ).toBeVisible();
  });

  it("shows the three tab counts and marks the chosen one", () => {
    renderList({ view: "draft" });

    expect(screen.getByRole("group", { name: roles.tabs.label })).toBeVisible();
    expect(screen.getByRole("button", { name: "Active 4" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "Draft 1" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "Archived 2" })).toBeVisible();
  });

  it("asks for a tab and leaves choosing it to its owner", () => {
    const onViewChange = vi.fn();
    renderList({ onViewChange });

    fireEvent.click(screen.getByRole("button", { name: "Archived 2" }));

    expect(onViewChange).toHaveBeenCalledWith("archived");
    expect(screen.getByRole("button", { name: "Active 4" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("gives each tab its own columns", () => {
    const view = renderList();
    expect(columnHeaders()).toEqual([
      "Role",
      "Stage",
      "Ready pool",
      "Outreach",
      "With client",
      "CPL",
    ]);
    view.unmount();

    const draft = renderList({ view: "draft" });
    expect(columnHeaders()).toEqual([
      "Role",
      "Setup",
      "Missing before it can start",
      "CPL",
    ]);
    draft.unmount();

    renderList({ view: "archived" });
    expect(columnHeaders()).toEqual(["Role", "Outcome", "Closed", "CPL"]);
  });

  it("states overdue, paused, unassigned and target reached in words", () => {
    renderList();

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
    renderList();

    expect(
      screen.getByRole("region", {
        name: productRoles.table.views.active.title,
      }),
    ).toHaveAttribute("tabindex", "0");
  });

  it("links a role to its Sourcing queue and its company to the company queue", () => {
    renderList();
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
    const draft = renderList({ view: "draft" });
    expect(
      screen.getByRole("link", { name: "Growth Marketer" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=northwind");
    expect(screen.getByText("Salary band · Hiring manager")).toBeVisible();
    expect(screen.getByText(roles.draft.setup.roleBrainBuilding)).toBeVisible();
    draft.unmount();

    renderList({ view: "archived" });
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", "/v2/sourcing?company=lumen");
    expect(screen.getByText("12 Oct 2026")).toBeVisible();
    expect(screen.getByText(roles.archived.outcome.hired)).toBeVisible();
    expect(screen.getByText(roles.archived.outcome.cancelled)).toBeVisible();
  });

  it("shows the register's empty copy for each tab when no company is focused", () => {
    const active = renderList({ active: [], view: "active" });
    expect(screen.getByText(productRoles.empty.active.title)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    active.unmount();

    const draft = renderList({ drafts: [], view: "draft" });
    expect(
      screen.getByText(productRoles.empty.draft.description),
    ).toBeVisible();
    draft.unmount();

    renderList({ archived: [], view: "archived" });
    expect(screen.getByText(productRoles.empty.archived.title)).toBeVisible();
  });

  it("names the company in the empty state of a focused company", () => {
    const view = renderList({
      active: [],
      companyName: "Harbor",
      view: "active",
    });
    expect(screen.getByText("No active roles at Harbor.")).toBeVisible();
    view.unmount();

    const draft = renderList({
      companyName: "Harbor",
      drafts: [],
      view: "draft",
    });
    expect(screen.getByText("No draft roles at Harbor.")).toBeVisible();
    draft.unmount();

    renderList({ archived: [], companyName: "Harbor", view: "archived" });
    expect(screen.getByText("No archived roles at Harbor.")).toBeVisible();
  });
});
