import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigation = vi.hoisted(() => ({ pathname: "/chat" }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.pathname }));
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

  it("has the account menu in the footer", () => {
    render();
    expect(screen.getByRole("button", { name: /Ada Lovelace/u })).toBeVisible();
  });
});
