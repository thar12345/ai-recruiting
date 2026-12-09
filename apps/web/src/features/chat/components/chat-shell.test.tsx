import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/chat" }));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));
vi.mock("@/lib/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { renderWithIntl } from "@/test/render-with-intl";

import { ChatShell } from "./chat-shell";

const member = { avatarUrl: null, displayName: "Ada Lovelace", initials: "AL" };
const recent = [
  {
    hasRunningTurn: false,
    id: "00000000-0000-4000-8000-000000000201",
    title: "Acme search",
    unread: true,
  },
  {
    hasRunningTurn: true,
    id: "00000000-0000-4000-8000-000000000202",
    title: null,
    unread: false,
  },
  {
    hasRunningTurn: false,
    id: "00000000-0000-4000-8000-000000000203",
    title: "Read already",
    unread: false,
  },
];

function render(props: Partial<React.ComponentProps<typeof ChatShell>> = {}) {
  return renderWithIntl(
    <ChatShell
      environment="production"
      hasMoreRecent={false}
      member={member}
      recent={recent}
      recentCursor={null}
      tasksEnabled={false}
      triageEnabled={false}
      {...props}
    >
      <p>conversation</p>
    </ChatShell>,
  );
}

describe("ChatShell", () => {
  beforeEach(() => {
    navigation.pathname = "/chat";
  });

  it("links New chat and the brand to the chat home", () => {
    render();
    expect(screen.getByRole("link", { name: "New chat" })).toHaveAttribute(
      "href",
      "/chat",
    );
    expect(screen.getByRole("link", { name: "Provena OS" })).toHaveAttribute(
      "href",
      "/chat",
    );
    expect(screen.getByText("conversation")).toBeVisible();
  });

  it.each([
    ["staging", "Staging"],
    ["local", "Local"],
  ] as const)(
    "names the %s environment with the brand in the sidebar and the phone header",
    (environment, label) => {
      render({ environment });

      expect(
        screen.getByRole("link", { name: `Provena OS ${label}` }),
      ).toHaveAttribute("href", "/chat");
      expect(screen.getAllByText(label, { exact: true })).toHaveLength(2);
    },
  );

  it.each([["production"], [undefined]] as const)(
    "shows no environment badge for %s",
    (environment) => {
      const { container } = render({ environment });

      expect(
        container.querySelector('[data-slot="environment-badge"]'),
      ).toBeNull();
    },
  );

  it("lists recent chats with an unread mark in words, an answering mark, and a name for an untitled one", () => {
    render();
    const list = screen.getByRole("group", { name: "Chats" });
    const links = within(list).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/chat/00000000-0000-4000-8000-000000000201",
      "/chat/00000000-0000-4000-8000-000000000202",
      "/chat/00000000-0000-4000-8000-000000000203",
    ]);
    expect(links[0]).toHaveTextContent("Acme searchUnread");
    expect(links[1]).toHaveTextContent("Untitled chatAnswering");
    expect(links[2]).toHaveTextContent(/^Read already$/u);
  });

  describe("the unread mark", () => {
    const unreadId = "00000000-0000-4000-8000-000000000201";

    function unreadLabels() {
      const list = screen.getByRole("group", { name: "Chats" });
      return within(list)
        .getAllByRole("link")
        .map((link) => /Unread/u.test(link.textContent ?? ""));
    }

    it("is not drawn on the chat that is open, though the layout still says unread", () => {
      navigation.pathname = `/chat/${unreadId}`;
      render();
      expect(unreadLabels()).toEqual([false, false, false]);
    });

    it("is cleared once the Member opens the chat and moves on, until the layout's data changes", () => {
      const view = render();
      expect(unreadLabels()).toEqual([true, false, false]);

      navigation.pathname = `/chat/${unreadId}`;
      view.rerender(
        <ChatShell
          hasMoreRecent={false}
          member={member}
          recent={recent}
          recentCursor={null}
          tasksEnabled={false}
          triageEnabled={false}
        >
          <p>conversation</p>
        </ChatShell>,
      );
      expect(unreadLabels()).toEqual([false, false, false]);

      navigation.pathname = "/chat";
      view.rerender(
        <ChatShell
          hasMoreRecent={false}
          member={member}
          recent={recent}
          recentCursor={null}
          tasksEnabled={false}
          triageEnabled={false}
        >
          <p>conversation</p>
        </ChatShell>,
      );
      expect(unreadLabels()).toEqual([false, false, false]);
    });

    it("comes back when the layout's own data says a chat has something new again", () => {
      navigation.pathname = `/chat/${unreadId}`;
      const view = render();
      navigation.pathname = "/chat";
      const refreshed = recent.map((chat, index) => ({
        ...chat,
        unread: index === 0 || chat.unread,
      }));
      // The same data again keeps the chat read; data that changed replaces it.
      view.rerender(
        <ChatShell
          hasMoreRecent={false}
          member={member}
          recent={refreshed}
          recentCursor={null}
          tasksEnabled={false}
          triageEnabled={false}
        >
          <p>conversation</p>
        </ChatShell>,
      );
      expect(unreadLabels()).toEqual([false, false, false]);
      view.rerender(
        <ChatShell
          hasMoreRecent={false}
          member={member}
          recent={recent.map((chat, index) => ({
            ...chat,
            unread: index !== 0 && chat.unread,
          }))}
          recentCursor={null}
          tasksEnabled={false}
          triageEnabled={false}
        >
          <p>conversation</p>
        </ChatShell>,
      );
      expect(unreadLabels()).toEqual([false, false, false]);
      view.rerender(
        <ChatShell
          hasMoreRecent={false}
          member={member}
          recent={recent}
          recentCursor={null}
          tasksEnabled={false}
          triageEnabled={false}
        >
          <p>conversation</p>
        </ChatShell>,
      );
      expect(unreadLabels()).toEqual([true, false, false]);
    });
  });

  it("marks the open chat current", () => {
    navigation.pathname = "/chat/00000000-0000-4000-8000-000000000203";
    render();
    expect(screen.getByRole("link", { name: "Read already" })).toHaveAttribute(
      "data-active",
    );
    expect(
      screen.getByRole("link", { name: /Acme search/u }),
    ).not.toHaveAttribute("data-active");
  });

  it("says the recent chats could not be loaded when the read failed", () => {
    render({ recent: null });
    expect(screen.getByText("Recent chats couldn't be loaded.")).toBeVisible();
  });

  it("says there are no chats yet", () => {
    render({ recent: [] });
    expect(screen.getByText("Your chats will appear here.")).toBeVisible();
  });

  it("has a labelled search that is not part of the URL", () => {
    render();
    const search = screen.getByRole("searchbox", { name: "Search chats" });
    expect(search).toHaveAccessibleDescription(
      "Searches titles and your own messages.",
    );
    expect(search.closest("form")).toBeNull();
  });

  it("offers Recent and Archived as a pressed pair", () => {
    render();
    const views = screen.getByRole("group", { name: "Show chats" });
    expect(
      within(views).getByRole("button", { name: "Recent" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(views).getByRole("button", { name: "Archived" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("lists More without Outreach, and with Triage and Tasks only when their gates are open", () => {
    const closed = render();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const more = screen.getByRole("navigation", { name: "More pages" });
    expect(
      within(more)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["Companies", "Roles", "Settings"]);
    expect(within(more).queryByText(/Outreach/u)).toBeNull();
    closed.unmount();

    render({ tasksEnabled: true, triageEnabled: true });
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(
      within(screen.getByRole("navigation", { name: "More pages" }))
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/triage", "/companies", "/roles", "/tasks", "/settings"]);
  });

  it("opens More for direct entry to a nested workspace page and marks its section current", () => {
    navigation.pathname = "/roles/role-id/sourcing";
    render();

    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    const more = within(screen.getByRole("navigation", { name: "More pages" }));
    const roles = more.getByRole("link", { name: "Roles" });
    expect(roles).toHaveAttribute("aria-current", "location");
    expect(roles).toHaveAttribute("data-active");
    expect(more.getByRole("link", { name: "Companies" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("lists a Beta group with Autonomous sourcing and Market signals", () => {
    render();

    expect(screen.getByText("Beta")).toBeVisible();
    const beta = screen.getByRole("navigation", { name: "Beta pages" });
    const links = within(beta).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Autonomous sourcing",
      "Market signals",
    ]);
    expect(links[0]).toHaveAttribute("href", "/beta/autonomous-sourcing");
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(links[1]).toHaveAttribute("href", "/beta/market-signals");
    expect(links[1]).not.toHaveAttribute("aria-current");
  });

  it("marks Market signals as the current page, and as the location on a company page, leaving Autonomous sourcing and More as they were", () => {
    navigation.pathname = "/beta/market-signals";
    render();

    const beta = within(screen.getByRole("navigation", { name: "Beta pages" }));
    const link = beta.getByRole("link", { name: "Market signals" });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveAttribute("data-active");
    expect(
      beta.getByRole("link", { name: "Autonomous sourcing" }),
    ).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("marks Market signals as the current location on one company's page", () => {
    navigation.pathname =
      "/beta/market-signals/00000000-0000-4000-8000-000000000001";
    render();

    expect(
      within(screen.getByRole("navigation", { name: "Beta pages" })).getByRole(
        "link",
        { name: "Market signals" },
      ),
    ).toHaveAttribute("aria-current", "location");
  });

  it("marks Autonomous sourcing as the current page when it is open and leaves More as it was", () => {
    navigation.pathname = "/beta/autonomous-sourcing";
    render();

    const link = within(
      screen.getByRole("navigation", { name: "Beta pages" }),
    ).getByRole("link", { name: "Autonomous sourcing" });
    expect(link).toHaveAttribute("aria-current", "page");
    expect(link).toHaveAttribute("data-active");
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(
      within(screen.getByRole("navigation", { name: "More pages" }))
        .getAllByRole("link")
        .map((item) => item.textContent),
    ).toEqual(["Companies", "Roles", "Settings"]);
  });

  it("does not mark Autonomous sourcing current on another page", () => {
    navigation.pathname = "/roles";
    render();

    expect(
      within(screen.getByRole("navigation", { name: "Beta pages" })).getByRole(
        "link",
        { name: "Autonomous sourcing" },
      ),
    ).not.toHaveAttribute("data-active");
  });

  it("has the account menu in the footer", () => {
    render();
    expect(screen.getByRole("button", { name: /Ada Lovelace/u })).toBeVisible();
  });
});
