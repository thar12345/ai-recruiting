import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  chatFixtureIds as ids,
  okCall,
  roleDraftFixture,
  roleDraftFocusKeptFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleDraftCard } from "./role-draft-card";

function modelOf(data: Parameters<typeof okCall<"role_draft">>[1]) {
  const { view } = toToolCallView(okCall("role_draft", data));
  if (view.state !== "ready" || !("jobDescriptionSource" in view.model)) {
    throw new Error("expected a ready draft Role");
  }
  return view.model;
}

describe("RoleDraftCard", () => {
  it("links to the new Role and its Company and says it is a draft", () => {
    renderWithIntl(<RoleDraftCard model={modelOf(roleDraftFixture)} />);

    expect(screen.getByText("Draft Role created")).toBeVisible();
    expect(screen.getByText("Draft")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Payments Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA4}`);
    expect(
      screen.getByRole("link", { name: "Open Payments Engineer" }),
    ).toHaveAttribute("href", `/roles/${ids.roleA4}`);
    expect(
      screen.getByRole("link", { name: "Northwind Synthetic" }),
    ).toHaveAttribute("href", "/companies/northwind-synthetic");
    expect(screen.getByText("From a link")).toBeVisible();
  });

  it("tells the Member how to undo it", () => {
    renderWithIntl(<RoleDraftCard model={modelOf(roleDraftFixture)} />);

    expect(
      screen.getByText("Not right? Archive it from the Role page to undo."),
    ).toBeVisible();
  });

  it("says the focus moved to the Role", () => {
    renderWithIntl(<RoleDraftCard model={modelOf(roleDraftFixture)} />);

    expect(screen.getByText("Chat focus moved to this Role")).toBeVisible();
    expect(screen.queryByText("Chat focus left as it was")).toBeNull();
  });

  it("says the focus was left alone, and that the text was pasted, when it was", () => {
    renderWithIntl(
      <RoleDraftCard model={modelOf(roleDraftFocusKeptFixture)} />,
    );

    expect(screen.getByText("Chat focus left as it was")).toBeVisible();
    expect(screen.queryByText("Chat focus moved to this Role")).toBeNull();
    expect(screen.getByText("From pasted text")).toBeVisible();
  });
});
