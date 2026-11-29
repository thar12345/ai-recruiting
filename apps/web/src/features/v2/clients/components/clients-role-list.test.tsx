import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import type { RolesTableView } from "../../roles/components/role-list";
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
    onOpenRole?: (roleKey: string) => void;
    onViewChange?: (view: RolesTableView) => void;
  } = {},
) {
  return renderWithIntl(
    <ClientsRoleList
      active={options.active ?? sampleActiveRoles}
      archived={options.archived ?? sampleArchivedRoles}
      companyName={options.companyName ?? null}
      drafts={options.drafts ?? sampleDraftRoles}
      onOpenRole={options.onOpenRole ?? (() => undefined)}
      onViewChange={options.onViewChange ?? (() => undefined)}
      view={options.view ?? "active"}
    />,
  );
}

function rowNames(): string[] {
  return screen
    .getAllByRole("listitem")
    .map((row) => within(row).getByRole("button").getAttribute("aria-label"))
    .map((name) => name ?? "");
}

function activeIn(companyId: string) {
  return sampleActiveRoles.filter((role) => role.companyId === companyId);
}

function draftsIn(companyId: string) {
  return sampleDraftRoles.filter((role) => role.companyId === companyId);
}

function archivedIn(companyId: string) {
  return sampleArchivedRoles.filter((role) => role.companyId === companyId);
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

  it("lists each tab's roles as rows of title, company and stage", () => {
    const active = renderList();
    expect(rowNames()).toEqual([
      "Founding Engineer, String, Round 3 · sourcing",
      "Product Engineer, String, Paused",
      "Senior Account Executive, Northwind, Round 1 · outreach",
      "Head of Design, Lumen, Interviewing",
    ]);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByText(/contacted|pending|overdue|CPL/iu)).toBeNull();
    active.unmount();

    const draft = renderList({ view: "draft" });
    expect(rowNames()).toEqual([
      "Growth Marketer, Northwind, Role Brain building",
    ]);
    draft.unmount();

    renderList({ view: "archived" });
    expect(rowNames()).toEqual([
      "Staff Engineer, Lumen, Hired · 12 Oct",
      "Brand Designer, String, Cancelled · 28 Sep",
    ]);
  });

  it("counts the tabs from the rows of the focused company", () => {
    const expected = [
      { id: "string", name: "String", counts: [2, 0, 1] },
      { id: "northwind", name: "Northwind", counts: [1, 1, 0] },
      { id: "harbor", name: "Harbor", counts: [0, 0, 0] },
    ];

    for (const { counts, id, name } of expected) {
      const view = renderList({
        active: activeIn(id),
        archived: archivedIn(id),
        companyName: name,
        drafts: draftsIn(id),
      });
      const [active, draft, archived] = counts;

      expect(
        screen.getByRole("button", { name: `Active ${active}` }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: `Draft ${draft}` }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: `Archived ${archived}` }),
      ).toBeVisible();
      expect(screen.queryAllByRole("listitem")).toHaveLength(active ?? -1);
      view.unmount();
    }
  });

  it("shows a draft made in this session as awaiting its job description", () => {
    const [draft] = sampleDraftRoles;
    if (draft === undefined) throw new Error("no sample draft");
    renderList({
      drafts: [
        {
          ...draft,
          id: "created-1",
          setup: "awaitingJobDescription",
          title: "Data Engineer",
        },
        ...sampleDraftRoles,
      ],
      view: "draft",
    });

    expect(screen.getByRole("button", { name: "Draft 2" })).toBeVisible();
    expect(
      screen.getByRole("button", {
        name: "Data Engineer, Northwind, Awaiting job description",
      }),
    ).toBeVisible();
  });

  it("asks to open the role a row names, whichever tab it is in", () => {
    const onOpenRole = vi.fn();
    const active = renderList({ onOpenRole });
    fireEvent.click(
      screen.getByRole("button", { name: /^Founding Engineer, / }),
    );
    expect(onOpenRole).toHaveBeenLastCalledWith("fe");
    active.unmount();

    const draft = renderList({ onOpenRole, view: "draft" });
    fireEvent.click(screen.getByRole("button", { name: /^Growth Marketer, / }));
    expect(onOpenRole).toHaveBeenLastCalledWith("draft-growth-marketer");
    draft.unmount();

    renderList({ onOpenRole, view: "archived" });
    fireEvent.click(screen.getByRole("button", { name: /^Brand Designer, / }));
    expect(onOpenRole).toHaveBeenLastCalledWith("archived-brand-designer");
    expect(onOpenRole).toHaveBeenCalledTimes(3);
  });

  it("shows the register's empty copy for each tab when no company is focused", () => {
    const active = renderList({ active: [], view: "active" });
    expect(screen.getByText(productRoles.empty.active.title)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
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
