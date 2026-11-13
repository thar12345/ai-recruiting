import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  roleListCompanyFixture,
  roleListDashboardFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleListCard } from "./role-list-card";

function modelOf(data: Parameters<typeof okCall<"role_list">>[1]) {
  const { view } = toToolCallView(okCall("role_list", data));
  if (view.state !== "ready" || !("filter" in view.model)) {
    throw new Error("expected a ready role list");
  }
  return view.model;
}

describe("RoleListCard", () => {
  it("shows each dashboard row with its status and health in words", () => {
    renderWithIntl(<RoleListCard model={modelOf(roleListDashboardFixture)} />);

    expect(screen.getByText("Active roles")).toBeVisible();
    expect(screen.getByText("2 active, 1 draft, 0 archived")).toBeVisible();
    const rows = within(
      screen.getByRole("list", { name: "Active roles" }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(2);

    const behind = rows[0]!;
    expect(
      within(behind).getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
    expect(within(behind).getByText("Active")).toBeVisible();
    expect(
      within(behind).getByText("Assigned to Synthetic Owner"),
    ).toBeVisible();
    expect(within(behind).getByText("1 / 5 approved this week")).toBeVisible();
    expect(within(behind).getByText("Push more candidates.")).toBeVisible();
    expect(within(behind).getByText("2 pending")).toBeVisible();
    expect(
      within(behind).getByText("Client follow-up is due — chase the client."),
    ).toBeVisible();

    const onTarget = rows[1]!;
    expect(within(onTarget).getByText("Paused")).toBeVisible();
    expect(within(onTarget).getByText("Unassigned")).toBeVisible();
    expect(within(onTarget).getByText("Weekly target met.")).toBeVisible();
    expect(within(onTarget).getByText("None pending")).toBeVisible();
  });

  it("draws Company rows with no health", () => {
    renderWithIntl(<RoleListCard model={modelOf(roleListCompanyFixture)} />);

    expect(screen.getByText("Draft roles")).toBeVisible();
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
    const [row] = within(
      screen.getByRole("list", { name: "Draft roles" }),
    ).getAllByRole("listitem");
    expect(within(row!).getByText("Draft")).toBeVisible();
    expect(within(row!).queryByText(/approved this week/u)).toBeNull();
  });
});
