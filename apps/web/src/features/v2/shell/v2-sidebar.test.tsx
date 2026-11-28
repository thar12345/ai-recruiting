import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import { sampleAccount } from "../sample-data/shared";
import { v2Routes } from "./routes";
import { useV2Shell, V2ShellProvider } from "./v2-shell-provider";
import { V2Sidebar } from "./v2-sidebar";

const pathname = vi.hoisted(() => ({ current: "/v2" }));

vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

const shell = englishMessages.V2.Shell;

function renderSidebar(
  options: {
    environment?: "local" | "production" | "staging" | undefined;
    heldReplies?: number;
  } = {},
) {
  function Harness() {
    const { setHeldReplyCount } = useV2Shell();

    return (
      <>
        <V2Sidebar environment={options.environment} />
        <button type="button" onClick={() => setHeldReplyCount(0)}>
          clear
        </button>
      </>
    );
  }

  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={options.heldReplies ?? 2}>
      <Harness />
    </V2ShellProvider>,
  );
}

describe("V2Sidebar", () => {
  beforeEach(() => {
    pathname.current = "/v2";
  });

  it("lists the screens in order, Settings after the spacer, then the account", () => {
    renderSidebar();
    const nav = screen.getByRole("navigation", { name: shell.navLabel });
    const labels = within(nav)
      .getAllByRole("link")
      .map((link) => link.getAttribute("href"));

    expect(labels).toEqual([
      v2Routes.home,
      v2Routes.home,
      v2Routes.chat,
      v2Routes.roles,
      v2Routes.companies,
      v2Routes.sourcing,
      v2Routes.candidates,
      v2Routes.outreach,
      v2Routes.triage,
      v2Routes.metrics,
      v2Routes.database,
      v2Routes.mcp,
      v2Routes.settings,
    ]);
    expect(
      within(nav).getByRole("button", {
        name: new RegExp(sampleAccount.name, "u"),
      }),
    ).toBeInTheDocument();
  });

  it("links the wordmark to Home", () => {
    renderSidebar();

    expect(screen.getByRole("link", { name: shell.homeLabel })).toHaveAttribute(
      "href",
      v2Routes.home,
    );
  });

  it("marks Home current only on an exact match", () => {
    pathname.current = "/v2";
    const view = renderSidebar();

    expect(screen.getByRole("link", { name: shell.nav.home })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(
      screen.getByRole("link", { name: shell.nav.roles }),
    ).not.toHaveAttribute("aria-current");
    view.unmount();

    pathname.current = "/v2/roles";
    renderSidebar();
    expect(
      screen.getByRole("link", { name: shell.nav.home }),
    ).not.toHaveAttribute("aria-current");
  });

  it("keeps a screen current on its sub-routes and not on a name it prefixes", () => {
    pathname.current = "/v2/roles/anything";
    const view = renderSidebar();

    const roles = screen.getByRole("link", { name: shell.nav.roles });
    expect(roles).toHaveAttribute("aria-current", "page");
    expect(roles).toHaveClass("bg-v2-accent-tint", "text-v2-accent");
    expect(roles).toHaveClass("font-semibold");
    view.unmount();

    pathname.current = "/v2/rolesish";
    renderSidebar();
    expect(
      screen.getByRole("link", { name: shell.nav.roles }),
    ).not.toHaveAttribute("aria-current");
  });

  it("shows the held-reply count on Triage and hides it at zero", () => {
    renderSidebar({ heldReplies: 2 });

    const triage = screen.getByRole("link", { name: "Triage, 2 held replies" });
    expect(within(triage).getByText("2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "clear" }));

    const cleared = screen.getByRole("link", { name: shell.nav.triage });
    expect(within(cleared).queryByText("2")).toBeNull();
    expect(cleared).not.toHaveAttribute("aria-label");
  });

  it("uses the singular label for one held reply", () => {
    renderSidebar({ heldReplies: 1 });

    expect(
      screen.getByRole("link", { name: "Triage, 1 held reply" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["local", shell.environment.local],
    ["staging", shell.environment.staging],
  ] as const)("names the %s environment", (environment, label) => {
    renderSidebar({ environment });

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it.each(["production", undefined] as const)(
    "shows no environment badge for %s",
    (environment) => {
      renderSidebar({ environment });

      expect(screen.queryByText(shell.environment.local)).toBeNull();
      expect(screen.queryByText(shell.environment.staging)).toBeNull();
    },
  );
});
