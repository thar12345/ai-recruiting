import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoleWorkspaceTabGate } from "@provena/domain";

import englishMessages from "../../../../messages/en.json";

const mocks = vi.hoisted(() => ({
  pathname: "/roles/00000000-0000-4000-8000-000000000301/candidates",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => import("@/test/next-link-stub"));

import { linkStatus } from "@/test/next-link-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import { RoleWorkspaceHeader } from "./role-workspace-header";

const roleId = "00000000-0000-4000-8000-000000000301";
const lockedTabsDescriptionId = "role-workspace-locked-tabs-description";

function renderHeader(tabGate: RoleWorkspaceTabGate) {
  return renderWithIntl(
    <RoleWorkspaceHeader
      roleId={roleId}
      roleTitle="Account Executive"
      companyName="Acme"
      companySlug="acme"
      lifecycleStatus="paused"
      tabGate={tabGate}
    />,
  );
}

describe("RoleWorkspaceHeader", () => {
  it("renders only the supplied persisted identity", () => {
    renderHeader({ state: "locked", reason: "brain_unavailable" });

    expect(
      screen.getByRole("heading", { name: "Account Executive" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute(
      "href",
      "/companies/acme",
    );
    expect(screen.getByText("Paused")).toBeInTheDocument();
    expect(screen.queryByText("Warp")).not.toBeInTheDocument();
    expect(screen.queryByText("Sr SDR")).not.toBeInTheDocument();
  });

  it("describes tabs locked because Brain readiness is unavailable", () => {
    renderHeader({ state: "locked", reason: "brain_unavailable" });

    const description =
      "Role Brain approval is unavailable. Sourcing, Candidates, and Outreach stay locked.";

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      `/roles/${roleId}`,
    );
    expect(screen.getByText(description)).toBeVisible();
    for (const name of ["Sourcing", "Candidates", "Outreach"]) {
      const tab = screen.getByRole("button", { name });
      expect(tab).toBeDisabled();
      expect(tab).toHaveAttribute("aria-describedby", lockedTabsDescriptionId);
      expect(tab).toHaveAccessibleDescription(description);
    }
  });

  it("locks downstream tabs until the Role Brain is approved", () => {
    renderHeader({ state: "locked", reason: "brain_not_approved" });

    const description =
      "Approve the current Role Brain to unlock Sourcing, Candidates, and Outreach.";

    expect(screen.getByText(description)).toBeVisible();
    for (const name of ["Sourcing", "Candidates", "Outreach"]) {
      const tab = screen.getByRole("button", { name });
      expect(tab).toBeDisabled();
      expect(tab).toHaveAttribute("aria-describedby", lockedTabsDescriptionId);
      expect(tab).toHaveAccessibleDescription(description);
    }
  });

  it("builds unlocked tab links from the real Role UUID", () => {
    renderHeader({ state: "unlocked" });

    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      `/roles/${roleId}`,
    );
    expect(screen.getByRole("link", { name: "Sourcing" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/sourcing`,
    );
    expect(screen.getByRole("link", { name: "Candidates" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/candidates`,
    );
    expect(screen.getByRole("link", { name: "Outreach" })).toHaveAttribute(
      "href",
      `/roles/${roleId}/outreach`,
    );
  });

  describe("the click's immediate answer", () => {
    beforeEach(() => {
      linkStatus.pending = false;
      mocks.pathname = `/roles/${roleId}/candidates`;
    });

    const status = () => screen.getByRole("status");
    const tabsNav = () =>
      screen.getByRole("navigation", { name: "Role sections" });

    it("moves the current tab to the one clicked before the page arrives, and only one is current", () => {
      renderHeader({ state: "unlocked" });
      expect(status()).toBeEmptyDOMElement();

      fireEvent.click(screen.getByRole("link", { name: "Sourcing" }));

      expect(screen.getByRole("link", { name: "Sourcing" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(
        within(tabsNav())
          .getAllByRole("link")
          .filter((link) => link.getAttribute("aria-current") === "page"),
      ).toHaveLength(1);
      expect(status()).toHaveTextContent(
        englishMessages.Product.Common.opening.replace("{target}", "Sourcing"),
      );
    });

    it("moves nothing for a modified click", () => {
      renderHeader({ state: "unlocked" });

      fireEvent.click(screen.getByRole("link", { name: "Sourcing" }), {
        ctrlKey: true,
      });

      expect(screen.getByRole("link", { name: "Candidates" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(status()).toBeEmptyDOMElement();
    });

    it("follows the page once it arrives", () => {
      const { rerender } = renderHeader({ state: "unlocked" });
      fireEvent.click(screen.getByRole("link", { name: "Sourcing" }));

      mocks.pathname = `/roles/${roleId}/sourcing`;
      rerender(
        <RoleWorkspaceHeader
          roleId={roleId}
          roleTitle="Account Executive"
          companyName="Acme"
          companySlug="acme"
          lifecycleStatus="paused"
          tabGate={{ state: "unlocked" }}
        />,
      );

      expect(screen.getByRole("link", { name: "Sourcing" })).toHaveAttribute(
        "aria-current",
        "page",
      );
      expect(status()).toBeEmptyDOMElement();
    });

    it("hints at a pending tab in each tab link", () => {
      linkStatus.pending = true;
      renderHeader({ state: "unlocked" });

      const tabs = within(tabsNav()).getAllByRole("link");
      expect(tabs).toHaveLength(4);
      for (const link of tabs) {
        expect(
          link.querySelector('[data-slot="link-pending-hint"]'),
        ).toHaveAttribute("data-pending", "true");
      }
    });
  });
});
