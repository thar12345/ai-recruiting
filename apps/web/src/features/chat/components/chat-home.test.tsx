import { act, fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const runtime = vi.hoisted(() => {
  const state = {
    live: null,
    notice: null as string | null,
    outgoing: null,
    pending: false,
  };
  return {
    controller: {
      clearNotice: vi.fn(),
      dismiss: vi.fn(),
      forConversation: () => state,
      send: vi.fn(),
      stop: vi.fn(),
    },
    state,
  };
});
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/runtime/chat-runtime-provider", () => ({
  useChatRuntime: () => runtime.controller,
}));

import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { renderWithIntl } from "@/test/render-with-intl";

import { ChatHome } from "./chat-home";

const options: ChatFocusOptions = {
  companies: [{ companyId: "company-a", name: "Acme" }],
  roles: [
    {
      companyId: "company-a",
      companyName: "Acme",
      roleId: "role-a1",
      status: "active",
      title: "Founding Engineer",
    },
    {
      companyId: "company-a",
      companyName: "Acme",
      roleId: "role-a2",
      status: "paused",
      title: "Designer",
    },
    {
      companyId: "company-a",
      companyName: "Acme",
      roleId: "role-a3",
      status: "draft",
      title: "Analyst",
    },
  ],
};

function render(value: ChatFocusOptions | null = options) {
  return renderWithIntl(
    <ChatHome messageMaximumCharacters={8000} options={value} />,
  );
}

describe("ChatHome", () => {
  beforeEach(() => {
    runtime.controller.send.mockReset();
    runtime.state.notice = null;
    runtime.state.pending = false;
  });

  it("asks who the Member is hiring for and offers a message box with Company and Role", () => {
    render();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "Who are we hiring for today?",
      }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Company" })).toBeVisible();
    expect(screen.getByRole("combobox", { name: "Role" })).toBeVisible();
  });

  it("starts a chat with the typed words and no focus when none was picked", () => {
    render();
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Help with the Acme founding engineer role" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(runtime.controller.send).toHaveBeenCalledExactlyOnceWith(
      {
        conversationId: null,
        focus: null,
        message: "Help with the Acme founding engineer role",
        retryOfTurnId: null,
      },
      { onNotStarted: expect.anything() },
    );
    expect(screen.getByRole("textbox")).toHaveValue("");
  });

  it("gives the words back when the turn does not start, and keeps newer ones", () => {
    render();
    const box = screen.getByRole("textbox");
    fireEvent.change(box, { target: { value: "Find designers" } });
    fireEvent.keyDown(box, { key: "Enter" });
    const { onNotStarted } = runtime.controller.send.mock.calls[0]![1] as {
      onNotStarted: () => void;
    };
    act(() => onNotStarted());
    expect(box).toHaveValue("Find designers");

    fireEvent.change(box, { target: { value: "Something else" } });
    act(() => onNotStarted());
    expect(box).toHaveValue("Something else");
  });

  it("clears its notice when the home goes away", () => {
    const view = render();
    view.unmount();
    expect(runtime.controller.clearNotice).toHaveBeenCalledWith(null);
  });

  it("fills the box from a suggestion and puts the cursor in it", () => {
    render();
    fireEvent.click(
      screen.getByRole("button", { name: "Which of my roles need attention?" }),
    );
    const box = screen.getByRole("textbox");
    expect(box).toHaveValue("Which of my roles need attention?");
    expect(box).toHaveFocus();
    expect(
      within(screen.getByRole("list", { name: "Suggestions" })).getAllByRole(
        "button",
      ),
    ).toHaveLength(3);
  });

  it("lists the active Roles, paused ones included and draft ones not, each linked", () => {
    render();
    const section = screen.getByRole("region", { name: "Your active roles" });
    const links = within(section).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/roles/role-a1",
      "/roles/role-a2",
      "/roles",
    ]);
    expect(within(section).getByText("Active")).toBeVisible();
    expect(within(section).getByText("Paused")).toBeVisible();
    expect(within(section).queryByText("Analyst")).toBeNull();
  });

  it("says when there are no active Roles, and when they could not be read", () => {
    const empty = render({ ...options, roles: [] });
    expect(screen.getByText("You have no active roles yet.")).toBeVisible();
    empty.unmount();
    render(null);
    expect(screen.getByText("Your roles couldn't be loaded.")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Company" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeVisible();
  });

  it("shows Waiting on you as empty", () => {
    render();
    const section = screen.getByRole("region", { name: "Waiting on you" });
    expect(
      within(section).getByText("Nothing is waiting on you right now."),
    ).toBeVisible();
  });

  it("shows a refusal from the last send in the message box", () => {
    runtime.state.notice = "member_rate_limited";
    render();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You're sending messages quickly",
    );
  });

  it("shows Starting in place of Send while the request is on its way", () => {
    runtime.state.pending = true;
    render();
    expect(screen.getByRole("button", { name: "Starting" })).toBeDisabled();
  });
});
