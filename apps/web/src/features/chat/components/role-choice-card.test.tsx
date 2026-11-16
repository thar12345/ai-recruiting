import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/test/next-link-stub"));

import {
  okCall,
  roleChoiceCutFixture,
  roleChoiceFixture,
} from "@/features/chat/chat-fixtures";
import { toToolCallView } from "@/features/chat/tool-result-view-model";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleChoiceCard } from "./role-choice-card";

function modelOf(data: Parameters<typeof okCall<"role_choice">>[1]) {
  const { view } = toToolCallView(okCall("role_choice", data));
  if (view.state !== "ready" || !("openCount" in view.model)) {
    throw new Error("expected a ready Role picker");
  }
  return view.model;
}

function renderCard(
  data: Parameters<typeof okCall<"role_choice">>[1],
  props: Readonly<{
    onSend?: (message: string) => void;
    sendDisabled?: boolean;
  }> = {},
) {
  return renderWithIntl(
    <RoleChoiceCard
      model={modelOf(data)}
      onSend={props.onSend ?? vi.fn()}
      sendDisabled={props.sendDisabled ?? false}
    />,
  );
}

describe("RoleChoiceCard", () => {
  it("lists each open Role as a button named with its title and status in words", () => {
    renderCard(roleChoiceFixture);

    const rows = within(screen.getByRole("list", { name: "Open roles" }));
    expect(rows.getAllByRole("listitem")).toHaveLength(3);
    expect(
      rows.getByRole("button", { name: "Use Staff Engineer, Active" }),
    ).toBeVisible();
    expect(
      rows.getByRole("button", { name: "Use Product Designer, Draft" }),
    ).toBeVisible();
    expect(
      rows.getByRole("button", { name: "Use Data Engineer, Paused" }),
    ).toBeVisible();
    expect(rows.getByText("Active")).toBeVisible();
    expect(rows.getByText("Draft")).toBeVisible();
    expect(rows.getByText("Paused")).toBeVisible();
    expect(screen.getByText("At Northwind Synthetic")).toBeVisible();
  });

  it("sends a localized message naming the Role and its Company when a row is pressed", () => {
    const onSend = vi.fn();
    renderCard(roleChoiceFixture, { onSend });

    fireEvent.click(
      screen.getByRole("button", { name: "Use Staff Engineer, Active" }),
    );

    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      "Use the Staff Engineer Role at Northwind Synthetic.",
    );
  });

  it("offers to create a new Role, in words the agent can answer", () => {
    const onSend = vi.fn();
    renderCard(roleChoiceFixture, { onSend });

    fireEvent.click(screen.getByRole("button", { name: "Create a new Role" }));

    expect(onSend).toHaveBeenCalledExactlyOnceWith(
      "I want to create a new Role.",
    );
  });

  it("disables every button while the chat is sending", () => {
    const onSend = vi.fn();
    renderCard(roleChoiceFixture, { onSend, sendDisabled: true });

    for (const button of screen.getAllByRole("button")) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(onSend).not.toHaveBeenCalled();
  });

  it("says how many are shown when the Company has more open Roles than the card holds", () => {
    const view = renderCard(roleChoiceFixture);
    expect(screen.queryByText(/^Showing /u)).toBeNull();
    view.unmount();

    renderCard(roleChoiceCutFixture);
    expect(screen.getByText("Showing 3 of 60 open roles")).toBeVisible();
  });
});
