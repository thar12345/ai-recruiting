import type { ComponentProps } from "react";

import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const navigationState = vi.hoisted(() => ({ pathname: "/roles" }));

vi.mock("next/navigation", () => ({
  usePathname: () => navigationState.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { renderWithIntl } from "@/test/render-with-intl";
import { ChatShell } from "./chat-shell";

const member = { avatarUrl: null, displayName: "Ada Lovelace", initials: "AL" };

type Badges = { tasksOpen: number | null; triageUnread: number | null };

function badgesResponse(badges: Badges, ok = true) {
  return {
    json: async () => ({ readAt: 1_000, ...badges }),
    ok,
    status: ok ? 200 : 503,
  };
}

const fetchBadges = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchBadges.mockReset();
  vi.stubGlobal("fetch", fetchBadges);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function Shell(
  props: Pick<
    ComponentProps<typeof ChatShell>,
    | "children"
    | "member"
    | "tasksOpen"
    | "tasksReadAt"
    | "triageEnabled"
    | "triageUnread"
    | "triageReadAt"
  > & { tasksEnabled?: boolean },
) {
  return (
    <ChatShell
      tasksEnabled={false}
      hasMoreRecent={false}
      recent={[]}
      recentCursor={null}
      {...props}
    />
  );
}

function navigation() {
  return within(screen.getByRole("navigation", { name: "More pages" }));
}

describe("ChatShell Triage badge", () => {
  beforeEach(() => {
    navigationState.pathname = "/roles";
  });

  it("names the unread count on the Triage link and hides the visual badge", () => {
    renderWithIntl(
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>,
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
      <Shell member={member} triageEnabled triageUnread={triageUnread}>
        <p>content</p>
      </Shell>,
    );

    expect(
      navigation().getByRole("link", { name: "Triage" }),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-sidebar="menu-badge"]'),
    ).not.toBeInTheDocument();
  });

  it("reads the badge again on a change of page, and draws none when that read fails", async () => {
    fetchBadges
      .mockResolvedValueOnce(
        badgesResponse({ tasksOpen: null, triageUnread: 3 }) as Response,
      )
      .mockResolvedValueOnce(
        badgesResponse(
          { tasksOpen: null, triageUnread: null },
          false,
        ) as Response,
      );
    const shell = (
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);
    expect(fetchBadges).not.toHaveBeenCalled();
    expect(
      navigation().getByRole("link", { name: "Triage, 7 unread" }),
    ).toBeVisible();

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));
    expect(fetchBadges).toHaveBeenCalledOnce();
    expect(fetchBadges).toHaveBeenCalledWith(
      "/api/shell/badges",
      expect.objectContaining({
        cache: "no-store",
        credentials: "same-origin",
      }),
    );
    expect(
      navigation().getByRole("link", { name: "Triage, 3 unread" }),
    ).toBeVisible();

    // A refresh of the same page reads nothing more.
    await act(async () => view.rerender(shell));
    expect(fetchBadges).toHaveBeenCalledOnce();

    navigationState.pathname = "/settings";
    await act(async () => view.rerender(shell));
    expect(fetchBadges).toHaveBeenCalledTimes(2);
    expect(navigation().getByRole("link", { name: "Triage" })).toBeVisible();
    expect(
      view.container.querySelector('[data-sidebar="menu-badge"]'),
    ).not.toBeInTheDocument();
  });

  it("draws no badge when the read cannot be made or does not match the contract", async () => {
    fetchBadges
      .mockRejectedValueOnce(new Error("synthetic"))
      .mockResolvedValueOnce({
        json: async () => ({ triageUnread: 0 }),
        ok: true,
        status: 200,
      } as Response);
    const shell = (
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));
    expect(navigation().getByRole("link", { name: "Triage" })).toBeVisible();

    navigationState.pathname = "/settings";
    await act(async () => view.rerender(shell));
    expect(
      view.container.querySelector('[data-sidebar="menu-badge"]'),
    ).not.toBeInTheDocument();
  });

  it("reads nothing while both gates are closed", async () => {
    const shell = (
      <Shell member={member} triageEnabled={false} triageUnread={null}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));

    expect(fetchBadges).not.toHaveBeenCalled();
  });

  it("keeps refreshes active while More is collapsed", async () => {
    fetchBadges.mockResolvedValue(
      badgesResponse({ tasksOpen: null, triageUnread: 3 }) as Response,
    );
    const shell = (
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "false");

    navigationState.pathname = "/chat";
    await act(async () => view.rerender(shell));
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(fetchBadges).toHaveBeenCalledOnce();
    fireEvent.click(more);
    expect(
      navigation().getByRole("link", { name: "Triage, 3 unread" }),
    ).toBeVisible();
  });

  it("drops a read still in flight when the Member moves again", async () => {
    let settleFirst: (value: Response) => void = () => undefined;
    const signals: AbortSignal[] = [];
    fetchBadges.mockImplementation((_input, init) => {
      signals.push(init?.signal as AbortSignal);
      return signals.length === 1
        ? new Promise<Response>((resolve) => {
            settleFirst = resolve;
          })
        : Promise.resolve(
            badgesResponse({ tasksOpen: null, triageUnread: 5 }) as Response,
          );
    });
    const shell = (
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));
    navigationState.pathname = "/settings";
    await act(async () => view.rerender(shell));
    expect(signals[0]?.aborted).toBe(true);
    await act(async () => {
      settleFirst(
        badgesResponse({ tasksOpen: null, triageUnread: 1 }) as Response,
      );
    });

    expect(
      navigation().getByRole("link", { name: "Triage, 5 unread" }),
    ).toBeVisible();
  });

  it("lets a newer triage count from the layout win over a read still in flight", async () => {
    let settle: (value: Response) => void = () => undefined;
    fetchBadges.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          settle = resolve;
        }),
    );
    const shell = (triageUnread: number) => (
      <Shell member={member} triageEnabled triageUnread={triageUnread}>
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell(7));

    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell(7)));
    expect(fetchBadges).toHaveBeenCalledOnce();

    // A refresh renders the layout again with a newer count while the read is out.
    await act(async () => view.rerender(shell(2)));
    await act(async () => {
      settle(badgesResponse({ tasksOpen: null, triageUnread: 5 }) as Response);
    });

    expect(
      navigation().getByRole("link", { name: "Triage, 2 unread" }),
    ).toBeVisible();
    expect(fetchBadges).toHaveBeenCalledOnce();
  });

  it("follows a newer count from the layout", () => {
    const view = renderWithIntl(
      <Shell member={member} triageEnabled triageUnread={7}>
        <p>content</p>
      </Shell>,
    );
    view.rerender(
      <Shell member={member} triageEnabled triageUnread={2}>
        <p>content</p>
      </Shell>,
    );
    expect(
      navigation().getByRole("link", { name: "Triage, 2 unread" }),
    ).toBeVisible();
  });

  it.each([null, 0, 7])(
    "replaces a navigation count with a fresh server read of %s",
    async (triageUnread) => {
      fetchBadges.mockResolvedValue(
        badgesResponse({ tasksOpen: null, triageUnread: 1 }) as Response,
      );
      const shell = (readAt: number) => (
        <Shell
          member={member}
          triageEnabled
          triageUnread={triageUnread}
          triageReadAt={readAt}
        >
          <p>content</p>
        </Shell>
      );
      const view = renderWithIntl(shell(1));
      navigationState.pathname = "/triage";
      await act(async () => view.rerender(shell(1)));
      expect(
        navigation().getByRole("link", { name: "Triage, 1 unread" }),
      ).toBeVisible();

      view.rerender(shell(2));

      expect(
        navigation().getByRole("link", {
          name: triageUnread ? "Triage, 7 unread" : "Triage",
        }),
      ).toBeVisible();
      expect(fetchBadges).toHaveBeenCalledOnce();
    },
  );

  it("keeps a fresh zero count when an older navigation read finishes", async () => {
    let settle: (value: Response) => void = () => undefined;
    fetchBadges.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          settle = resolve;
        }),
    );
    const shell = (readAt: number) => (
      <Shell
        member={member}
        triageEnabled
        triageUnread={null}
        triageReadAt={readAt}
      >
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell(1));
    navigationState.pathname = "/triage";
    await act(async () => view.rerender(shell(1)));
    await act(async () => view.rerender(shell(2)));
    await act(async () => {
      settle(badgesResponse({ tasksOpen: null, triageUnread: 1 }) as Response);
    });

    expect(navigation().getByRole("link", { name: "Triage" })).toBeVisible();
    expect(fetchBadges).toHaveBeenCalledOnce();
  });
});

describe("ChatShell Tasks badge", () => {
  beforeEach(() => {
    navigationState.pathname = "/roles";
  });
  it("adds Tasks only when enabled and announces its open count", () => {
    const view = renderWithIntl(
      <Shell member={member} triageEnabled={false} triageUnread={null}>
        <p>content</p>
      </Shell>,
    );
    expect(
      navigation().queryByRole("link", { name: /My Tasks/u }),
    ).not.toBeInTheDocument();
    view.rerender(
      <Shell
        member={member}
        triageEnabled={false}
        triageUnread={null}
        tasksEnabled
        tasksOpen={4}
      >
        <p>content</p>
      </Shell>,
    );
    const link = navigation().getByRole("link", { name: "My Tasks, 4 open" });
    expect(link).toHaveAttribute("href", "/tasks");
    expect(navigation().getAllByRole("link")).toHaveLength(4);
    expect(
      link.parentElement?.querySelector('[data-sidebar="menu-badge"]'),
    ).toHaveAttribute("aria-hidden", "true");
  });
  it("refreshes on navigation, hides failed reads, and follows refreshed layout counts", async () => {
    fetchBadges
      .mockResolvedValueOnce(
        badgesResponse({ tasksOpen: 2, triageUnread: null }) as Response,
      )
      .mockRejectedValueOnce(new Error("synthetic"));
    const shell = (count: number | null) => (
      <Shell
        member={member}
        triageEnabled={false}
        triageUnread={null}
        tasksEnabled
        tasksOpen={count}
      >
        <p>content</p>
      </Shell>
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
    fetchBadges.mockResolvedValue(
      badgesResponse({ tasksOpen: 2, triageUnread: null }) as Response,
    );
    const shell = (readAt: number) => (
      <Shell
        member={member}
        triageEnabled={false}
        triageUnread={null}
        tasksEnabled
        tasksOpen={4}
        tasksReadAt={readAt}
      >
        <p>content</p>
      </Shell>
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
  it("reads both counts in one request", async () => {
    fetchBadges.mockResolvedValue(
      badgesResponse({ tasksOpen: 6, triageUnread: 9 }) as Response,
    );
    const shell = (
      <Shell
        member={member}
        triageEnabled
        triageUnread={1}
        tasksEnabled
        tasksOpen={1}
      >
        <p>content</p>
      </Shell>
    );
    const view = renderWithIntl(shell);
    navigationState.pathname = "/companies";
    await act(async () => view.rerender(shell));

    expect(fetchBadges).toHaveBeenCalledOnce();
    expect(
      navigation().getByRole("link", { name: "Triage, 9 unread" }),
    ).toBeVisible();
    expect(
      navigation().getByRole("link", { name: "My Tasks, 6 open" }),
    ).toBeVisible();
  });
});
