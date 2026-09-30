import { act, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigationState = vi.hoisted(() => ({ pathname: "/roles" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigationState.pathname,
}));
vi.mock("@/lib/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { renderWithIntl } from "@/test/render-with-intl";
import { AppShell } from "./app-shell";

const member = { avatarUrl: null, displayName: "Ada Lovelace", initials: "AL" };

function navigation() {
  return within(screen.getByRole("navigation", { name: "Primary navigation" }));
}

describe("AppShell Triage badge", () => {
  beforeEach(() => {
    navigationState.pathname = "/roles";
  });

  it("names the unread count on the Triage link and hides the visual badge", () => {
    renderWithIntl(
      <AppShell member={member} readTriageUnread={null} triageUnread={7}>
        <p>content</p>
      </AppShell>,
    );

    const link = navigation().getByRole("link", { name: "Triage, 7 unread" });
    expect(link).toHaveAttribute("href", "/triage");
    const badge = link.parentElement?.querySelector(
      '[data-sidebar="menu-badge"]',
    );
    expect(badge).toHaveTextContent("7");
    expect(badge).toHaveAttribute("aria-hidden", "true");
    expect(badge).toHaveAttribute("data-variant", "primary");
  });

  it.each([null, 0])("draws no badge for %s", (triageUnread) => {
    const { container } = renderWithIntl(
      <AppShell
        member={member}
        readTriageUnread={null}
        triageUnread={triageUnread}
      >
        <p>content</p>
      </AppShell>,
    );

    expect(
      navigation().getByRole("link", { name: "Triage" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-sidebar="menu-badge"]'),
    ).not.toBeInTheDocument();
  });

  it("reads the badge again on a change of page, and draws none when that read fails", async () => {
    const read = vi
      .fn<() => Promise<number | null>>()
      .mockResolvedValueOnce(3)
      .mockRejectedValueOnce(new Error("synthetic"));
    const shell = (
      <AppShell member={member} readTriageUnread={read} triageUnread={7}>
        <p>content</p>
      </AppShell>
    );
    const view = renderWithIntl(shell);
    expect(read).not.toHaveBeenCalled();
    expect(
      navigation().getByRole("link", { name: "Triage, 7 unread" }),
    ).toBeVisible();

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));
    expect(read).toHaveBeenCalledOnce();
    expect(
      navigation().getByRole("link", { name: "Triage, 3 unread" }),
    ).toBeVisible();

    // A refresh of the same page reads nothing more.
    await act(async () => view.rerender(shell));
    expect(read).toHaveBeenCalledOnce();

    navigationState.pathname = "/settings";
    await act(async () => view.rerender(shell));
    expect(read).toHaveBeenCalledTimes(2);
    expect(navigation().getByRole("link", { name: "Triage" })).toBeVisible();
    expect(
      view.container.querySelector('[data-sidebar="menu-badge"]'),
    ).not.toBeInTheDocument();
  });

  it("follows a newer count from the layout", () => {
    const view = renderWithIntl(
      <AppShell member={member} readTriageUnread={null} triageUnread={7}>
        <p>content</p>
      </AppShell>,
    );
    view.rerender(
      <AppShell member={member} readTriageUnread={null} triageUnread={2}>
        <p>content</p>
      </AppShell>,
    );
    expect(
      navigation().getByRole("link", { name: "Triage, 2 unread" }),
    ).toBeVisible();
  });
});

describe("AppShell Tasks badge", () => {
  beforeEach(() => {
    navigationState.pathname = "/roles";
  });
  it("adds the fifth entry only when enabled and announces its open count", () => {
    const view = renderWithIntl(
      <AppShell member={member} readTriageUnread={null} triageUnread={null}>
        <p>content</p>
      </AppShell>,
    );
    expect(
      navigation().queryByRole("link", { name: /My Tasks/u }),
    ).not.toBeInTheDocument();
    view.rerender(
      <AppShell
        member={member}
        readTriageUnread={null}
        triageUnread={null}
        tasksEnabled
        tasksOpen={4}
      >
        <p>content</p>
      </AppShell>,
    );
    const link = navigation().getByRole("link", { name: "My Tasks, 4 open" });
    expect(link).toHaveAttribute("href", "/tasks");
    expect(navigation().getAllByRole("link")).toHaveLength(5);
    expect(
      link.parentElement?.querySelector('[data-sidebar="menu-badge"]'),
    ).toHaveAttribute("aria-hidden", "true");
  });
  it("refreshes on navigation, hides failed reads, and follows refreshed layout counts", async () => {
    const read = vi
      .fn<() => Promise<number | null>>()
      .mockResolvedValueOnce(2)
      .mockRejectedValueOnce(new Error("synthetic"));
    const shell = (count: number | null) => (
      <AppShell
        member={member}
        readTriageUnread={null}
        triageUnread={null}
        tasksEnabled
        tasksOpen={count}
        readTasksOpen={read}
      >
        <p>content</p>
      </AppShell>
    );
    const view = renderWithIntl(shell(4));
    navigationState.pathname = "/tasks";
    await act(async () => view.rerender(shell(4)));
    expect(
      navigation().getByRole("link", { name: "My Tasks, 2 open" }),
    ).toBeVisible();
    navigationState.pathname = "/settings";
    await act(async () => view.rerender(shell(4)));
    expect(navigation().getByRole("link", { name: "My Tasks" })).toBeVisible();
    view.rerender(shell(1));
    expect(
      navigation().getByRole("link", { name: "My Tasks, 1 open" }),
    ).toBeVisible();
    view.rerender(shell(0));
    expect(navigation().getByRole("link", { name: "My Tasks" })).toBeVisible();
  });
  it("replaces a navigation count with a fresh same-count server read", async () => {
    const read = vi.fn<() => Promise<number | null>>().mockResolvedValue(2);
    const shell = (readAt: number) => (
      <AppShell
        member={member}
        readTriageUnread={null}
        triageUnread={null}
        tasksEnabled
        tasksOpen={4}
        tasksReadAt={readAt}
        readTasksOpen={read}
      >
        <p>content</p>
      </AppShell>
    );
    const view = renderWithIntl(shell(1));
    navigationState.pathname = "/tasks";
    await act(async () => view.rerender(shell(1)));
    expect(
      navigation().getByRole("link", { name: "My Tasks, 2 open" }),
    ).toBeVisible();
    view.rerender(shell(2));
    expect(
      navigation().getByRole("link", { name: "My Tasks, 4 open" }),
    ).toBeVisible();
  });
});
