import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import englishMessages from "../../../../../messages/en.json";
import { renderWithIntl } from "@/test/render-with-intl";

import type { McpConnector } from "../../sample-data/mcp";
import type { McpFocus } from "../mcp-focus";
import { McpFocusChips } from "./mcp-focus-chips";

const kit = englishMessages.V2.Kit.focusChips;
const mcp = englishMessages.V2.Mcp;

const statuses = {
  string: "active",
  northwind: "active",
  lumen: "inactive",
  harbor: "notConnected",
} as const satisfies Record<string, McpConnector["status"]>;

function renderChips(
  value: McpFocus = { companyId: "string", roleId: null },
  onValueChange = vi.fn(),
) {
  renderWithIntl(
    <McpFocusChips
      onValueChange={onValueChange}
      statusOf={(companyId) => statuses[companyId]}
      value={value}
    />,
  );

  return onValueChange;
}

describe("McpFocusChips", () => {
  it("puts each connector status in the company chip's name, never colour alone", () => {
    renderChips();
    const companies = within(screen.getByRole("group", { name: kit.company }));

    expect(
      companies.getByRole("button", { name: "String, connector active" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      companies.getByRole("button", { name: "Northwind, connector active" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      companies.getByRole("button", { name: "Lumen, connector inactive" }),
    ).toBeVisible();
    expect(
      companies.getByRole("button", {
        name: "Harbor, connector not connected",
      }),
    ).toBeVisible();
    expect(
      companies.queryByRole("button", { name: kit.allCompanies }),
    ).toBeNull();
  });

  it("starts the role row with Company only, and has no All roles", () => {
    renderChips();
    const roles = within(screen.getByRole("group", { name: kit.role }));

    expect(
      roles.getByRole("button", { name: mcp.focus.companyOnly }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      roles.getByRole("button", { name: "Founding Engineer" }),
    ).toBeVisible();
    expect(
      roles.getByRole("button", { name: "Product Engineer" }),
    ).toBeVisible();
    expect(roles.queryByRole("button", { name: kit.allRoles })).toBeNull();
  });

  it("lists only the roles of the company in focus", () => {
    renderChips({ companyId: "northwind", roleId: "ae" });
    const roles = within(screen.getByRole("group", { name: kit.role }));

    expect(
      roles.getByRole("button", { name: "Senior Account Executive" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      roles.queryByRole("button", { name: "Founding Engineer" }),
    ).toBeNull();
  });

  it("says a company with no roles has none yet, and offers no Company only", () => {
    renderChips({ companyId: "harbor", roleId: null });
    const roles = within(screen.getByRole("group", { name: kit.role }));

    expect(roles.getByText(kit.noRoles)).toBeVisible();
    expect(roles.queryByRole("button")).toBeNull();
  });

  it("moves focus to the company with Company only, and to a role with its company", () => {
    const onValueChange = renderChips();

    fireEvent.click(
      screen.getByRole("button", { name: "Lumen, connector inactive" }),
    );
    expect(onValueChange).toHaveBeenLastCalledWith({
      companyId: "lumen",
      roleId: null,
    });

    fireEvent.click(screen.getByRole("button", { name: "Founding Engineer" }));
    expect(onValueChange).toHaveBeenLastCalledWith({
      companyId: "string",
      roleId: "fe",
    });

    fireEvent.click(
      screen.getByRole("button", { name: mcp.focus.companyOnly }),
    );
    expect(onValueChange).toHaveBeenLastCalledWith({
      companyId: "string",
      roleId: null,
    });
  });
});
