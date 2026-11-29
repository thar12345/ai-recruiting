import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test/render-with-intl";

import {
  sampleActiveRoles,
  sampleArchivedRoles,
  sampleDraftRoles,
} from "../../sample-data/roles";
import {
  activeRoleItem,
  archivedRoleItem,
  draftRoleItem,
  RoleList,
  type RoleListItem,
} from "./role-list";

function renderList(items: readonly RoleListItem[], label = "Roles") {
  const onOpenRole = vi.fn();
  const view = renderWithIntl(
    <RoleList items={items} label={label} onOpenRole={onOpenRole} />,
  );

  return { ...view, onOpenRole };
}

function rowNames(): string[] {
  return screen
    .getAllByRole("listitem")
    .map((row) => within(row).getByRole("button").getAttribute("aria-label"))
    .map((name) => name ?? "");
}

describe("RoleList", () => {
  it("shows each active role with its company and stage, in order", () => {
    renderList(sampleActiveRoles.map(activeRoleItem));

    expect(rowNames()).toEqual([
      "Founding Engineer, String, Round 3 · sourcing",
      "Product Engineer, String, Paused",
      "Senior Account Executive, Northwind, Round 1 · outreach",
      "Head of Design, Lumen, Interviewing",
    ]);
  });

  it("shows a draft's setup state", () => {
    renderList(sampleDraftRoles.map(draftRoleItem));

    expect(rowNames()).toEqual([
      "Growth Marketer, Northwind, Role Brain building",
    ]);
  });

  it("shows an archived role's outcome and the day it closed", () => {
    renderList(sampleArchivedRoles.map(archivedRoleItem));

    expect(rowNames()).toEqual([
      "Staff Engineer, Lumen, Hired · 12 Oct",
      "Brand Designer, String, Cancelled · 28 Sep",
    ]);
  });

  it("states a created draft's missing job description", () => {
    const [draft] = sampleDraftRoles;
    if (draft === undefined) throw new Error("no sample draft");
    renderList([
      draftRoleItem({
        ...draft,
        id: "created-1",
        setup: "awaitingJobDescription",
      }),
    ]);

    expect(screen.getByText("Awaiting job description")).toBeVisible();
  });

  it("carries only the title, company and tag, with no counts or progress", () => {
    renderList(sampleActiveRoles.map(activeRoleItem));

    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(
      screen.queryByText(/contacted|replied|pending|overdue/iu),
    ).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("makes each row one button whose name starts with its visible title", () => {
    renderList(sampleActiveRoles.map(activeRoleItem));

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(sampleActiveRoles.length);
    for (const [index, row] of rows.entries()) {
      const buttons = within(row).getAllByRole("button");
      const role = sampleActiveRoles[index];

      expect(buttons).toHaveLength(1);
      expect(buttons[0]?.getAttribute("aria-label")).toMatch(
        new RegExp(`^${role?.title}, `, "u"),
      );
      expect(within(row).getByText(role?.title ?? "")).toBeVisible();
    }
  });

  it("opens the role a row names when it is pressed", () => {
    const { onOpenRole } = renderList(sampleActiveRoles.map(activeRoleItem));

    const button = screen.getByRole("button", { name: /^Head of Design, / });
    fireEvent.click(button);
    expect(onOpenRole).toHaveBeenLastCalledWith("hod");

    expect(onOpenRole).toHaveBeenCalledTimes(1);

    fireEvent.click(
      screen.getByRole("button", { name: /^Product Engineer, / }),
    );
    expect(onOpenRole).toHaveBeenLastCalledWith("pe");
  });

  it("opens a draft and an archived role by their own ids", () => {
    const draft = renderList(sampleDraftRoles.map(draftRoleItem));
    fireEvent.click(screen.getByRole("button", { name: /^Growth Marketer, / }));
    expect(draft.onOpenRole).toHaveBeenCalledWith("draft-growth-marketer");
    draft.unmount();

    const archived = renderList(sampleArchivedRoles.map(archivedRoleItem));
    fireEvent.click(screen.getByRole("button", { name: /^Staff Engineer, / }));
    expect(archived.onOpenRole).toHaveBeenCalledWith("archived-staff-engineer");
  });

  it("labels the list for assistive technology", () => {
    renderList(sampleActiveRoles.map(activeRoleItem), "Active roles");

    expect(screen.getByRole("list", { name: "Active roles" })).toBeVisible();
  });
});
