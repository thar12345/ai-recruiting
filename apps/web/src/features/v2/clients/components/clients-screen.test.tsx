import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { followHistory } from "@/test/next-navigation-search-stub";
import { renderWithIntl } from "@/test/render-with-intl";

import englishMessages from "../../../../../messages/en.json";
import { V2ShellProvider } from "../../shell/v2-shell-provider";
import { ClientsScreen } from "./clients-screen";

vi.mock("next/navigation", () => import("@/test/next-navigation-search-stub"));
vi.mock("next/link", () => import("@/test/next-link-stub"));
// The real helper waits 600 ms on a wall-clock timer. The mock settles at once
// with the same resolve-or-reject contract.
vi.mock("@/features/v2/sample-data/simulate", () => ({
  simulateSampleRequest: vi.fn(
    (result: unknown, options: { fail?: boolean } = {}) =>
      options.fail === true
        ? Promise.reject(new Error("Simulated sample request failure"))
        : Promise.resolve(result),
  ),
}));

const clients = englishMessages.V2.Clients;
const kit = englishMessages.V2.Kit.focusChips;
const productRoles = englishMessages.Product.Roles;
const productCompanies = englishMessages.Product.Companies;

let stopFollowing: () => void;
let pushState: ReturnType<typeof vi.spyOn>;
let replaceState: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  stopFollowing = followHistory();
  pushState = vi.spyOn(history, "pushState");
  replaceState = vi.spyOn(history, "replaceState");
});

afterEach(() => {
  pushState.mockRestore();
  replaceState.mockRestore();
  stopFollowing();
});

function renderAt(search = "") {
  history.replaceState(null, "", `/v2/clients${search}`);
  replaceState.mockClear();

  return renderWithIntl(
    <V2ShellProvider initialHeldReplyCount={0}>
      <ClientsScreen />
    </V2ShellProvider>,
  );
}

function companyChips() {
  return within(screen.getByRole("group", { name: kit.company })).getAllByRole(
    "button",
  );
}

function roleChips() {
  return within(screen.getByRole("group", { name: kit.role })).queryAllByRole(
    "button",
  );
}

function names(buttons: readonly HTMLElement[]) {
  return buttons.map((button) => button.textContent);
}

function pressed(buttons: readonly HTMLElement[]) {
  return buttons
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map((button) => button.textContent);
}

function chip(group: string, name: string) {
  return within(screen.getByRole("group", { name: group })).getByRole(
    "button",
    { name },
  );
}

function cards() {
  return screen.queryAllByRole("article");
}

function currentAddress() {
  return `${location.pathname}${location.search}`;
}

describe("ClientsScreen", () => {
  describe("with every company", () => {
    it("shows one h1, both create buttons and the focus rows", () => {
      renderAt();

      expect(
        screen.getAllByRole("heading", { level: 1, name: clients.title }),
      ).toHaveLength(1);
      expect(
        screen.getByRole("button", { name: productCompanies.create.trigger }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      ).toBeEnabled();
      expect(names(companyChips())).toEqual([
        kit.allCompanies,
        "String",
        "Northwind",
        "Lumen",
        "Harbor",
      ]);
      expect(pressed(companyChips())).toEqual([kit.allCompanies]);
      expect(names(roleChips())).toEqual([kit.allRoles]);
      expect(pressed(roleChips())).toEqual([kit.allRoles]);
    });

    it("styles New company as the secondary button and New role as the primary", () => {
      renderAt();

      expect(
        screen.getByRole("button", { name: productCompanies.create.trigger }),
      ).toHaveClass("border-v2-input");
      expect(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      ).toHaveClass("bg-v2-accent");
    });

    it("shows every company card, then all roles with the tab counts", () => {
      renderAt();

      expect(
        within(
          screen.getByRole("list", { name: clients.grid.label }),
        ).getAllByRole("article"),
      ).toHaveLength(4);
      expect(
        screen.getByRole("heading", { level: 2, name: clients.list.allRoles }),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Active 4" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByRole("button", { name: "Draft 1" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Archived 2" })).toBeVisible();
      expect(
        within(
          screen.getByRole("list", {
            name: productRoles.table.views.active.title,
          }),
        ).getAllByRole("button"),
      ).toHaveLength(4);
    });

    it("draws Harbor as a dashed card that is still being set up", () => {
      renderAt();

      const harbor = screen.getByRole("article", { name: "Harbor" });
      expect(within(harbor).getByText("Setting up")).toBeVisible();
      expect(harbor.firstElementChild).toHaveClass("border-dashed");
    });

    it("opens on the tab the address names", () => {
      renderAt("?view=archived");

      expect(
        screen.getByRole("button", { name: "Archived 2" }),
      ).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByText("Brand Designer")).toBeVisible();
    });
  });

  describe("with one company", () => {
    it("shows its card and only its roles", () => {
      renderAt("?company=string");

      expect(cards()).toHaveLength(1);
      expect(
        within(cards()[0] as HTMLElement).getByRole("heading", {
          level: 2,
          name: "String",
        }),
      ).toBeVisible();
      expect(
        screen.getByRole("heading", { level: 2, name: "String roles" }),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Active 2" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Draft 0" })).toBeVisible();
      expect(screen.getByRole("button", { name: "Archived 1" })).toBeVisible();
      const roleList = screen.getByRole("list", {
        name: productRoles.table.views.active.title,
      });
      expect(within(roleList).getByText("Founding Engineer")).toBeVisible();
      expect(within(roleList).getByText("Product Engineer")).toBeVisible();
      expect(within(roleList).getAllByRole("button")).toHaveLength(2);
      expect(screen.queryByText("Head of Design")).toBeNull();
      expect(pressed(companyChips())).toEqual(["String"]);
      expect(names(roleChips())).toEqual([
        kit.allRoles,
        "Founding Engineer",
        "Product Engineer",
      ]);
      expect(pressed(roleChips())).toEqual([kit.allRoles]);
    });

    it("lists a paused role and a draft among the role chips", () => {
      renderAt("?company=northwind");

      expect(names(roleChips())).toEqual([
        kit.allRoles,
        "Senior Account Executive",
        "Growth Marketer",
      ]);
    });

    it("says so, in the Role row and the list, for a company with no roles", () => {
      renderAt("?company=harbor");

      expect(
        within(screen.getByRole("group", { name: kit.role })).getByText(
          kit.noRoles,
        ),
      ).toBeVisible();
      expect(roleChips()).toHaveLength(0);
      expect(screen.getByText("No active roles at Harbor.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Active 0" })).toBeVisible();
      expect(screen.queryByRole("table")).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Draft 0" }));
      expect(screen.getByText("No draft roles at Harbor.")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Archived 0" }));
      expect(screen.getByText("No archived roles at Harbor.")).toBeVisible();
    });

    it("falls back to every company for an unknown company", () => {
      renderAt("?company=nope");

      expect(cards()).toHaveLength(4);
      expect(pressed(companyChips())).toEqual([kit.allCompanies]);
    });
  });

  describe("with one role", () => {
    it("shows the role's details and the screens that work it, and nothing else", () => {
      renderAt("?company=string&role=fe");

      expect(cards()).toHaveLength(0);
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.queryByRole("group", { name: "Role status" })).toBeNull();
      expect(pressed(companyChips())).toEqual(["String"]);
      expect(pressed(roleChips())).toEqual(["Founding Engineer"]);

      const detail = screen.getByRole("region", { name: "Founding Engineer" });
      expect(
        within(detail).getByRole("heading", {
          level: 2,
          name: "Founding Engineer",
        }),
      ).toBeVisible();
      expect(within(detail).getByText("String")).toBeVisible();
      expect(within(detail).getByText("Round 3 · sourcing")).toBeVisible();
      expect(within(detail).getByText("Your Name")).toBeVisible();
      expect(within(detail).getByText("Priya Shah, CTO")).toBeVisible();
      expect(within(detail).getByText("London, hybrid")).toBeVisible();
      expect(
        within(detail).getByText("£90k–£110k + EMI options"),
      ).toBeVisible();
      expect(
        within(detail).getByText("Version 3 · updated Nov 18"),
      ).toBeVisible();
      expect(within(detail).getByText("Sep 2, 2026")).toBeVisible();
    });

    it("links Open in to each screen with the role selected", () => {
      renderAt("?role=fe");

      const group = screen.getByRole("group", { name: clients.detail.openIn });
      expect(
        within(group)
          .getAllByRole("link")
          .map((link) => [link.textContent, link.getAttribute("href")]),
      ).toEqual([
        ["Sourcing", "/v2/sourcing?company=string&role=fe"],
        ["Outreach", "/v2/outreach?company=string&role=fe"],
        ["Triage", "/v2/triage?company=string&role=fe"],
        ["Candidates", "/v2/candidates?company=string&role=fe"],
        ["MCP", "/v2/mcp?company=string&role=fe"],
      ]);
    });

    it("writes Unassigned and Paused for a paused role with no CPL", () => {
      renderAt("?role=pe");

      const detail = screen.getByRole("region", { name: "Product Engineer" });
      expect(within(detail).getByText("Unassigned")).toBeVisible();
      expect(within(detail).getByText("Paused")).toBeVisible();
      expect(
        within(detail).getByText("Version 2 · updated Nov 12"),
      ).toBeVisible();
    });

    it("shows a draft with its Draft tag and what it is missing, and no Open in row", () => {
      renderAt("?company=northwind&role=draft-growth-marketer");

      const detail = screen.getByRole("region", { name: "Growth Marketer" });
      expect(within(detail).getByText("Draft")).toBeVisible();
      expect(within(detail).getByText("Role Brain building")).toBeVisible();
      expect(
        within(detail).getByText("Salary band · Hiring manager"),
      ).toBeVisible();
      expect(
        screen.queryByRole("group", { name: clients.detail.openIn }),
      ).toBeNull();
      expect(pressed(roleChips())).toEqual(["Growth Marketer"]);
    });

    it("shows an archived role, which has a chip while it is open", () => {
      renderAt("?role=archived-staff-engineer");

      const detail = screen.getByRole("region", { name: "Staff Engineer" });
      expect(within(detail).getByText("Hired")).toBeVisible();
      expect(within(detail).getByText("12 Oct 2026")).toBeVisible();
      expect(
        screen.queryByRole("group", { name: clients.detail.openIn }),
      ).toBeNull();
      expect(pressed(companyChips())).toEqual(["Lumen"]);
      expect(names(roleChips())).toEqual([
        kit.allRoles,
        "Head of Design",
        "Staff Engineer",
      ]);
      expect(pressed(roleChips())).toEqual(["Staff Engineer"]);
    });

    it("drops a role from another company and shows the company", () => {
      renderAt("?company=lumen&role=fe");

      expect(
        screen.queryByRole("region", { name: "Founding Engineer" }),
      ).toBeNull();
      expect(cards()).toHaveLength(1);
      expect(pressed(companyChips())).toEqual(["Lumen"]);
    });
  });

  describe("changing the focus", () => {
    it("pushes a company and takes the role back to All roles", () => {
      renderAt("?company=string&role=fe");

      fireEvent.click(chip(kit.company, "Northwind"));

      expect(pushState).toHaveBeenCalledTimes(1);
      expect(currentAddress()).toBe("/v2/clients?company=northwind");
      expect(pressed(companyChips())).toEqual(["Northwind"]);
      expect(pressed(roleChips())).toEqual([kit.allRoles]);
      expect(cards()).toHaveLength(1);
    });

    it("pushes All companies and clears the company and the role", () => {
      renderAt("?company=string&role=fe");

      fireEvent.click(chip(kit.company, kit.allCompanies));

      expect(currentAddress()).toBe("/v2/clients");
      expect(cards()).toHaveLength(4);
    });

    it("pushes a role, and All roles takes it back", () => {
      renderAt("?company=string");

      fireEvent.click(chip(kit.role, "Product Engineer"));
      expect(pushState).toHaveBeenCalledTimes(1);
      expect(currentAddress()).toBe("/v2/clients?company=string&role=pe");
      expect(
        screen.getByRole("region", { name: "Product Engineer" }),
      ).toBeVisible();

      fireEvent.click(chip(kit.role, kit.allRoles));
      expect(pushState).toHaveBeenCalledTimes(2);
      expect(currentAddress()).toBe("/v2/clients?company=string");
      expect(
        screen.getByRole("list", { name: clients.grid.label }),
      ).toBeVisible();
    });

    it("keeps the tab when the company changes", () => {
      renderAt("?company=string&view=archived");

      fireEvent.click(chip(kit.company, "Lumen"));

      expect(currentAddress()).toBe("/v2/clients?company=lumen&view=archived");
      expect(screen.getByText("Staff Engineer")).toBeVisible();
    });

    it("steps back through the focus changes", async () => {
      renderAt();

      fireEvent.click(chip(kit.company, "String"));
      fireEvent.click(chip(kit.role, "Founding Engineer"));
      expect(
        screen.getByRole("region", { name: "Founding Engineer" }),
      ).toBeVisible();

      act(() => history.back());
      await waitFor(() =>
        expect(currentAddress()).toBe("/v2/clients?company=string"),
      );
      expect(pressed(roleChips())).toEqual([kit.allRoles]);
      expect(cards()).toHaveLength(1);

      act(() => history.back());
      await waitFor(() => expect(currentAddress()).toBe("/v2/clients"));
      expect(cards()).toHaveLength(4);
    });

    it("opens a role from its row and steps back to the list", async () => {
      renderAt();

      fireEvent.click(
        screen.getByRole("button", { name: /^Senior Account Executive, / }),
      );

      expect(currentAddress()).toBe("/v2/clients?role=ae");
      expect(pushState).toHaveBeenCalledTimes(1);
      expect(pressed(companyChips())).toEqual(["Northwind"]);
      expect(
        screen.getByRole("region", { name: "Senior Account Executive" }),
      ).toBeVisible();

      act(() => history.back());
      await waitFor(() => expect(currentAddress()).toBe("/v2/clients"));
      expect(
        screen.getByRole("button", { name: /^Senior Account Executive, / }),
      ).toBeVisible();
    });

    it("opens an archived role from its row", () => {
      renderAt("?view=archived");

      fireEvent.click(
        screen.getByRole("button", { name: /^Staff Engineer, / }),
      );

      expect(currentAddress()).toBe(
        "/v2/clients?role=archived-staff-engineer&view=archived",
      );
      expect(
        screen.getByRole("region", { name: "Staff Engineer" }),
      ).toBeVisible();
    });

    it("replaces the entry for a tab change and keeps the focus", () => {
      renderAt("?company=string");

      fireEvent.click(screen.getByRole("button", { name: "Archived 1" }));

      expect(pushState).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledTimes(1);
      expect(currentAddress()).toBe("/v2/clients?company=string&view=archived");
      expect(screen.getByText("Brand Designer")).toBeVisible();

      fireEvent.click(screen.getByRole("button", { name: "Active 2" }));
      expect(currentAddress()).toBe("/v2/clients?company=string");
    });

    it("focuses a company from its card name, and moves focus to its chip", () => {
      renderAt();

      const link = within(
        screen.getByRole("article", { name: "Lumen" }),
      ).getByRole("link", { name: "Lumen" });
      expect(link).toHaveAttribute("href", "/v2/clients?company=lumen");
      link.focus();

      fireEvent.click(link);

      expect(pushState).toHaveBeenCalledTimes(1);
      expect(currentAddress()).toBe("/v2/clients?company=lumen");
      expect(cards()).toHaveLength(1);
      expect(within(cards()[0] as HTMLElement).queryByRole("link")).toBeNull();
      expect(document.activeElement).toBe(chip(kit.company, "Lumen"));
    });

    it("leaves the entry alone when the card name asks for the focus it has", () => {
      renderAt("?company=lumen");

      expect(
        within(screen.getByRole("article", { name: "Lumen" })).queryByRole(
          "link",
        ),
      ).toBeNull();
    });
  });

  describe("creating", () => {
    it("adds a created company first, with a plain-text name, and shows All companies", async () => {
      renderAt("?company=string");

      fireEvent.click(
        screen.getByRole("button", { name: productCompanies.create.trigger }),
      );
      const dialog = screen.getByRole("dialog", {
        name: productCompanies.create.title,
      });
      fireEvent.change(
        within(dialog).getByRole("textbox", {
          name: productCompanies.create.name,
        }),
        { target: { value: "Ridgeway" } },
      );
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: productCompanies.create.submit,
        }),
      );

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByRole("status")).toHaveTextContent(
        clients.toast.companyCreated.replace("{name}", "Ridgeway"),
      );
      expect(currentAddress()).toBe("/v2/clients");
      expect(cards()).toHaveLength(5);
      const first = within(cards()[0] as HTMLElement);
      expect(first.getByRole("heading", { name: "Ridgeway" })).toBeVisible();
      expect(first.queryByRole("link")).toBeNull();
      expect(names(companyChips())).not.toContain("Ridgeway");
    });

    it("lands a created Draft on its company's Draft tab with a toast", async () => {
      renderAt();

      fireEvent.click(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      );
      const dialog = screen.getByRole("dialog", {
        name: productRoles.create.title,
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Northwind" }),
      );
      fireEvent.change(
        within(dialog).getByLabelText(productRoles.create.roleTitle.label),
        { target: { value: "Growth Lead" } },
      );
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: productRoles.create.submit,
        }),
      );

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(screen.getByRole("status")).toHaveTextContent(
        "Growth Lead at Northwind was created as a Draft.",
      );
      expect(currentAddress()).toBe("/v2/clients?company=northwind&view=draft");
      expect(screen.getByRole("button", { name: "Draft 2" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(names(roleChips())).toContain("Growth Lead");
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole("button", { name: productRoles.create.trigger }),
        ),
      );

      fireEvent.click(chip(kit.role, "Growth Lead"));
      expect(currentAddress()).toBe(
        "/v2/clients?company=northwind&role=created-1&view=draft",
      );
      expect(
        within(screen.getByRole("region", { name: "Growth Lead" })).getByText(
          "Draft",
        ),
      ).toBeVisible();
    });
  });

  describe("the preview states", () => {
    it("shows the empty states, no focus and no company chips for ?state=empty", () => {
      renderAt("?state=empty&company=string");

      expect(screen.getByText(productCompanies.empty.title)).toBeVisible();
      expect(screen.getByText(productRoles.empty.active.title)).toBeVisible();
      expect(cards()).toHaveLength(0);
      expect(names(companyChips())).toEqual([kit.allCompanies]);
      expect(pressed(companyChips())).toEqual([kit.allCompanies]);
      expect(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      ).toBeEnabled();

      fireEvent.click(screen.getByRole("button", { name: "Draft 0" }));
      expect(screen.getByText(productRoles.empty.draft.title)).toBeVisible();
      expect(currentAddress()).toBe("/v2/clients?view=draft&state=empty");
    });

    it("keeps the preview state when a Draft is created", async () => {
      renderAt("?state=empty");

      fireEvent.click(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      );
      const dialog = screen.getByRole("dialog", {
        name: productRoles.create.title,
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Northwind" }),
      );
      fireEvent.change(
        within(dialog).getByLabelText(productRoles.create.roleTitle.label),
        { target: { value: "Growth Lead" } },
      );
      fireEvent.click(
        within(dialog).getByRole("button", {
          name: productRoles.create.submit,
        }),
      );

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(currentAddress()).toBe("/v2/clients?view=draft&state=empty");
      expect(screen.getByRole("button", { name: "Draft 1" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      expect(screen.getByText("Growth Lead")).toBeVisible();
    });

    it("shows an alert with Try again and disables both create buttons for ?state=unavailable", () => {
      renderAt("?state=unavailable");

      expect(screen.getByRole("alert")).toHaveTextContent(
        clients.unavailable.title,
      );
      expect(screen.getByRole("link", { name: clients.retry })).toHaveAttribute(
        "href",
        "/v2/clients",
      );
      expect(
        screen.getByRole("button", { name: productCompanies.create.trigger }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", { name: productRoles.create.trigger }),
      ).toBeDisabled();
      expect(cards()).toHaveLength(0);
      expect(screen.queryByRole("table")).toBeNull();
      expect(screen.queryByRole("group", { name: kit.company })).toBeNull();
    });
  });
});
