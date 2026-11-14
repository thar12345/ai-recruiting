import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  roleDetailCompleteFixture,
  roleDetailIncompleteFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleCard } from "./role-card";

function modelOf(data: Parameters<typeof okCall<"role_detail">>[1]) {
  const { view } = toToolCallView(okCall("role_detail", data));
  if (view.state !== "ready" || !("setup" in view.model)) {
    throw new Error("expected a ready role detail");
  }
  return view.model;
}

describe("RoleCard", () => {
  it("says setup is complete, item by item, in words", () => {
    renderWithIntl(<RoleCard model={modelOf(roleDetailCompleteFixture)} />);

    expect(screen.getByText("Setup complete")).toBeVisible();
    const items = within(
      screen.getByRole("list", { name: "Setup" }),
    ).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(within(item).getByText("Set up")).toBeVisible();
    }
    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.getByText("Weekly approval target: 5")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
    expect(
      screen.getByRole("link", { name: "Northwind Synthetic" }),
    ).toHaveAttribute("href", "/companies/northwind-synthetic");
  });

  it("names what is missing when setup is incomplete", () => {
    renderWithIntl(<RoleCard model={modelOf(roleDetailIncompleteFixture)} />);

    expect(screen.getByText("3 setup items left")).toBeVisible();
    const jobDescription = screen.getByText("Job description").closest("li")!;
    expect(within(jobDescription).getByText("Not set up")).toBeVisible();
    const slack = screen.getByText("Slack channel").closest("li")!;
    expect(within(slack).getByText("Set up")).toBeVisible();
    expect(screen.getByText("Draft")).toBeVisible();
  });
});
