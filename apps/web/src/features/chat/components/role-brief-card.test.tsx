import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  roleBriefBareFixture,
  roleBriefFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleBriefCard } from "./role-brief-card";

function modelOf(data: Parameters<typeof okCall<"role_brief">>[1]) {
  const { view } = toToolCallView(okCall("role_brief", data));
  if (view.state !== "ready" || !("roleBrain" in view.model)) {
    throw new Error("expected a ready brief");
  }
  return view.model;
}

describe("RoleBriefCard", () => {
  it("says what exists for each source, in words", () => {
    renderWithIntl(<RoleBriefCard model={modelOf(roleBriefFixture)} />);

    const sources = within(
      screen.getByRole("list", { name: "Role context" }),
    ).getAllByRole("listitem");
    expect(sources).toHaveLength(3);
    expect(sources[0]).toHaveTextContent("Role Brain");
    expect(sources[0]).toHaveTextContent("Changed since approval");
    expect(sources[0]).toHaveTextContent("12 items");
    expect(sources[1]).toHaveTextContent("Company Brain");
    expect(sources[1]).toHaveTextContent("2 items");
    expect(sources[2]).toHaveTextContent("Job description");
    expect(sources[2]).toHaveTextContent("From a link");
    expect(sources[2]).toHaveTextContent("4,200 characters");
    expect(screen.getByText("Active")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Staff Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA1}`);
  });

  it("says nothing is saved yet for a Role with no Brain and no job description", () => {
    renderWithIntl(<RoleBriefCard model={modelOf(roleBriefBareFixture)} />);

    expect(screen.getByText("Not started")).toBeVisible();
    expect(screen.getAllByText("Nothing saved yet")).toHaveLength(2);
    expect(screen.getByText("No job description yet")).toBeVisible();
    expect(screen.getByText("Draft")).toBeVisible();
  });

  it("draws counts and states, never the text the model reads", () => {
    const { container } = renderWithIntl(
      <RoleBriefCard model={modelOf(roleBriefFixture)} />,
    );

    expect(container).not.toHaveTextContent("Led a payments team.");
    expect(container).not.toHaveTextContent("Lead the payments platform.");
    expect(container).not.toHaveTextContent("Builds payments tools.");
  });
});
