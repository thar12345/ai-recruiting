import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/actions", () => ({ signOut: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));

import { SidebarProvider } from "@/components/ui/sidebar";
import { renderWithIntl } from "@/test/render-with-intl";

import { AccountMenu } from "./account-menu";

describe("AccountMenu", () => {
  it("names the Member and offers sign out", async () => {
    renderWithIntl(
      <SidebarProvider>
        <AccountMenu
          member={{
            avatarUrl: null,
            displayName: "Ada Lovelace",
            initials: "AL",
          }}
        />
      </SidebarProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: /Ada Lovelace/u }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Sign out" }),
    ).toBeVisible();
  });

  it("falls back to a generic name for a Member with none", () => {
    renderWithIntl(
      <SidebarProvider>
        <AccountMenu
          member={{ avatarUrl: null, displayName: null, initials: "P" }}
        />
      </SidebarProvider>,
    );
    expect(screen.getByRole("button", { name: /Member/u })).toBeVisible();
  });
});
