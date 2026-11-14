import { act, fireEvent, screen, within } from "@testing-library/react";
import type { Route } from "next";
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
vi.mock("@/features/chat/chat-focus-search-actions", () => ({
  searchChatFocusCompaniesAction: vi.fn(),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/features/chat/runtime/chat-runtime-provider", () => ({
  useChatRuntime: () => runtime.controller,
}));

import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import type { WaitingView } from "@/features/chat/chat-waiting-view-model";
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

const nothingWaiting: WaitingView = { items: [], unavailable: false };

function render(
  value: ChatFocusOptions | null = options,
  waiting: WaitingView = nothingWaiting,
  initialFocus?: { companyId: string | null; roleId: string | null },
) {
  return renderWithIntl(
    <ChatHome
      {...(initialFocus === undefined ? {} : { initialFocus })}
      messageMaximumCharacters={8000}
      options={value}
      waiting={waiting}
    />,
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

  it("starts on the Company and Role it was given and sends them with the first message", () => {
    render(options, nothingWaiting, {
      companyId: "company-a",
      roleId: "role-a1",
    });
    expect(screen.getByRole("combobox", { name: "Company" })).toHaveValue(
      "Acme",
    );
    expect(screen.getByRole("combobox", { name: "Role" })).toHaveTextContent(
      "Founding Engineer",
    );
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "Find me engineers" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter" });
    expect(runtime.controller.send).toHaveBeenCalledExactlyOnceWith(
      {
        conversationId: null,
        focus: { companyId: "company-a", roleId: "role-a1" },
        message: "Find me engineers",
        retryOfTurnId: null,
      },
      { onNotStarted: expect.anything() },
    );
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

  describe("Waiting on you", () => {
    const chatId = "00000000-0000-4000-8000-000000000201";
    const pack = {
      companyName: "Acme",
      count: 7,
      href: `/chat/${chatId}` as Route,
      key: `pack-${chatId}-2`,
      kind: "pack",
      roleTitle: "Founding Engineer",
      runNumber: 2,
    } as const;
    const triage = {
      count: 4,
      href: "/triage",
      key: "triage",
      kind: "triage",
    } as const;
    const tasks = {
      count: 1,
      href: "/tasks",
      key: "tasks",
      kind: "tasks",
    } as const;

    function section() {
      return screen.getByRole("region", { name: "Waiting on you" });
    }

    it("lists a finished pack as a link to its chat, with what it found", () => {
      render(options, { items: [pack], unavailable: false });
      const list = within(section()).getByRole("list", {
        name: "What is waiting on you",
      });
      const link = within(list).getByRole("link", {
        name: "Founding Engineer at Acme",
      });
      expect(link).toHaveAttribute("href", `/chat/${chatId}`);
      expect(
        within(list).getByText(
          "Search 2 finished with 7 matches. Open the chat to review them.",
        ),
      ).toBeVisible();
      expect(
        within(section()).queryByText("Nothing is waiting on you right now."),
      ).not.toBeInTheDocument();
    });

    it("says a pack finished when its matches were not recorded, and uses the singular for one", () => {
      render(options, {
        items: [{ ...pack, count: null }],
        unavailable: false,
      });
      expect(
        within(section()).getByText(
          "Search 2 finished. Open the chat to review the candidates.",
        ),
      ).toBeVisible();
    });

    it("says one match, not one matches", () => {
      render(options, { items: [{ ...pack, count: 1 }], unavailable: false });
      expect(
        within(section()).getByText(
          "Search 2 finished with 1 match. Open the chat to review them.",
        ),
      ).toBeVisible();
    });

    it("links triage replies to triage and tasks to tasks", () => {
      render(options, { items: [triage, tasks], unavailable: false });
      expect(
        within(section()).getByRole("link", {
          name: "4 new replies to review",
        }),
      ).toHaveAttribute("href", "/triage");
      expect(
        within(section()).getByRole("link", { name: "1 open task" }),
      ).toHaveAttribute("href", "/tasks");
      expect(
        within(section()).getByText(
          "Open tasks, including client decisions from Slack.",
        ),
      ).toBeVisible();
    });

    it("says one reply in the singular", () => {
      render(options, {
        items: [{ ...triage, count: 1 }],
        unavailable: false,
      });
      expect(
        within(section()).getByRole("link", { name: "1 new reply to review" }),
      ).toBeVisible();
    });

    it("shows no triage entry when the list holds none, as with the gate closed", () => {
      render(options, { items: [pack, tasks], unavailable: false });
      expect(
        within(section()).queryByRole("link", { name: /reply|replies/u }),
      ).not.toBeInTheDocument();
    });

    it("says some items could not be loaded instead of claiming nothing is waiting", () => {
      render(options, { items: [], unavailable: true });
      expect(within(section()).getByRole("status")).toHaveTextContent(
        "Some of what is waiting on you couldn't be loaded.",
      );
      expect(
        within(section()).queryByText("Nothing is waiting on you right now."),
      ).not.toBeInTheDocument();
    });

    it("keeps the items it could read beside the note", () => {
      render(options, { items: [tasks], unavailable: true });
      expect(
        within(section()).getByRole("link", { name: "1 open task" }),
      ).toBeVisible();
      expect(within(section()).getByRole("status")).toBeVisible();
    });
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
