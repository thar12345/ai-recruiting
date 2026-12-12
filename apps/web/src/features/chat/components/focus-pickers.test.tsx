import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { renderWithIntl } from "@/test/render-with-intl";

import { FocusPickers, type ChatFocusValue } from "./focus-pickers";

const mocks = vi.hoisted(() => ({ searchChatFocusCompaniesAction: vi.fn() }));
vi.mock("@/features/chat/chat-focus-search-actions", () => ({
  searchChatFocusCompaniesAction: mocks.searchChatFocusCompaniesAction,
}));

const options: ChatFocusOptions = {
  companies: [
    { companyId: "company-a", name: "Acme" },
    { companyId: "company-b", name: "Beta" },
  ],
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
      status: "draft",
      title: "Designer",
    },
    {
      companyId: "company-b",
      companyName: "Beta",
      roleId: "role-b1",
      status: "paused",
      title: "Analyst",
    },
  ],
};

let latest: ChatFocusValue = { companyId: null, roleId: null };

function Harness({
  disabled = false,
  initial,
  pickerOptions = options,
}: Readonly<{
  disabled?: boolean;
  initial?: ChatFocusValue;
  pickerOptions?: ChatFocusOptions;
}>) {
  const [value, setValue] = useState<ChatFocusValue>(
    initial ?? { companyId: null, roleId: null },
  );
  return (
    <FocusPickers
      disabled={disabled}
      onChange={(next) => {
        latest = next;
        setValue(next);
      }}
      options={pickerOptions}
      value={value}
    />
  );
}

const gamma = { companyId: "company-g", name: "Gamma Systems" };

function companyInput(): HTMLElement {
  return screen.getByRole("combobox", { name: "Company" });
}

async function openCompanies() {
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Open company options" }),
    );
  });
  await screen.findByRole("listbox");
}

async function searchCompanies(query: string) {
  await openCompanies();
  await act(async () => {
    fireEvent.change(companyInput(), { target: { value: query } });
  });
}

async function open(name: string) {
  const trigger = screen.getByRole("combobox", { name });
  await act(async () => {
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowDown" });
  });
  await screen.findByRole("listbox");
}

async function choose(option: string) {
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    item.focus();
    fireEvent.keyDown(item, { key: "Enter" });
  });
}

async function chooseCompany(option: string) {
  const item = await screen.findByRole("option", { name: option });
  await act(async () => {
    fireEvent.click(item);
  });
}

function optionNames(): string[] {
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
}

describe("FocusPickers", () => {
  beforeEach(() => {
    latest = { companyId: null, roleId: null };
    mocks.searchChatFocusCompaniesAction.mockReset();
  });

  it("offers every Role until a Company is picked, each named with its Company", async () => {
    renderWithIntl(<Harness />);
    await open("Role");
    expect(optionNames()).toEqual([
      "Any role",
      "Founding Engineer at Acme",
      "Designer at Acme",
      "Analyst at Beta",
    ]);
  });

  it("limits the Roles to the picked Company's own", async () => {
    renderWithIntl(
      <Harness initial={{ companyId: "company-a", roleId: null }} />,
    );
    await open("Role");
    expect(optionNames()).toEqual([
      "Any role",
      "Founding Engineer",
      "Designer",
    ]);
  });

  it("picks a Company from the Company list and limits the Role list to it", async () => {
    renderWithIntl(<Harness />);
    await openCompanies();
    expect(optionNames()).toEqual(["Acme", "Beta"]);
    await chooseCompany("Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: null });
    await open("Role");
    expect(optionNames()).toEqual(["Any role", "Analyst"]);
  });

  it("clears the Role when another Company is picked", async () => {
    renderWithIntl(
      <Harness initial={{ companyId: "company-a", roleId: "role-a1" }} />,
    );
    await openCompanies();
    await chooseCompany("Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: null });
  });

  it("clears the Role with 'Any company'", async () => {
    renderWithIntl(
      <Harness initial={{ companyId: "company-a", roleId: "role-a1" }} />,
    );
    expect(companyInput()).toHaveValue("Acme");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Clear company" }));
    });
    expect(latest).toEqual({ companyId: null, roleId: null });
    expect(companyInput()).toHaveValue("");
    expect(companyInput()).toHaveAttribute("placeholder", "Any company");
  });

  it("names the Company of a Role picked first", async () => {
    renderWithIntl(<Harness />);
    await open("Role");
    await choose("Analyst at Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: "role-b1" });
  });
  describe("Company search", () => {
    it("offers the loaded Companies and searches nothing before typing", async () => {
      renderWithIntl(<Harness />);
      await openCompanies();
      expect(optionNames()).toEqual(["Acme", "Beta"]);
      expect(mocks.searchChatFocusCompaniesAction).not.toHaveBeenCalled();
    });

    it("replaces the options with the server results, searching once for a burst of typing", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(<Harness />);
      await openCompanies();
      await act(async () => {
        fireEvent.change(companyInput(), { target: { value: "Gam" } });
        fireEvent.change(companyInput(), { target: { value: "  Gamma " } });
      });
      expect(screen.getByText("Searching companies…")).toBeVisible();
      expect(companyInput()).toHaveAttribute("aria-busy", "true");

      await screen.findByRole("option", { name: "Gamma Systems" });
      expect(optionNames()).toEqual(["Gamma Systems"]);
      expect(mocks.searchChatFocusCompaniesAction).toHaveBeenCalledOnce();
      expect(mocks.searchChatFocusCompaniesAction).toHaveBeenCalledWith(
        "Gamma",
      );
      expect(companyInput()).toHaveAttribute("aria-busy", "false");
    });

    it("picks a Company from the results and keeps it selectable afterwards", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(<Harness />);
      await searchCompanies("Gamma");
      await chooseCompany("Gamma Systems");

      expect(latest).toEqual({ companyId: "company-g", roleId: null });
      expect(companyInput()).toHaveValue("Gamma Systems");
      await openCompanies();
      expect(optionNames()).toEqual(["Gamma Systems", "Acme", "Beta"]);
      expect(
        screen.getByRole("option", { name: "Gamma Systems", selected: true }),
      ).toBeVisible();
    });

    it("picks a result from the keyboard alone", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(<Harness />);
      await searchCompanies("Gamma");
      await screen.findByRole("option", { name: "Gamma Systems" });
      await act(async () => {
        fireEvent.keyDown(companyInput(), { key: "ArrowDown" });
      });
      await act(async () => {
        fireEvent.keyDown(companyInput(), { key: "Enter" });
      });

      expect(latest).toEqual({ companyId: "company-g", roleId: null });
      expect(companyInput()).toHaveValue("Gamma Systems");
    });

    it("shows the empty state for a query no Company matches", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [],
        status: "loaded",
      });
      renderWithIntl(<Harness />);
      await searchCompanies("Nobody");

      expect(await screen.findByText("No company found.")).toBeVisible();
      expect(screen.queryAllByRole("option")).toHaveLength(0);
    });

    it("says the search is unavailable when it is refused", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        status: "unavailable",
      });
      renderWithIntl(<Harness />);
      await searchCompanies("Gamma");

      expect(
        await screen.findByText("Company search is unavailable. Try again."),
      ).toBeVisible();
      expect(screen.queryAllByRole("option")).toHaveLength(0);
    });

    it("says the search is unavailable when the request fails", async () => {
      mocks.searchChatFocusCompaniesAction.mockRejectedValue(
        new Error("Chat is unavailable."),
      );
      renderWithIntl(<Harness />);
      await searchCompanies("Gamma");

      expect(
        await screen.findByText("Company search is unavailable. Try again."),
      ).toBeVisible();
    });

    it("recovers from an unavailable search when the query changes", async () => {
      mocks.searchChatFocusCompaniesAction
        .mockResolvedValueOnce({ status: "unavailable" })
        .mockResolvedValueOnce({ companies: [gamma], status: "loaded" });
      renderWithIntl(<Harness />);
      await searchCompanies("Gam");
      await screen.findByText("Company search is unavailable. Try again.");
      await act(async () => {
        fireEvent.change(companyInput(), { target: { value: "Gamma" } });
      });
      expect(
        await screen.findByRole("option", { name: "Gamma Systems" }),
      ).toBeVisible();
    });

    it("returns to the loaded Companies when the query is cleared", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(
        <Harness initial={{ companyId: "company-a", roleId: "role-a1" }} />,
      );
      await searchCompanies("Gamma");
      await screen.findByRole("option", { name: "Gamma Systems" });
      await act(async () => {
        fireEvent.change(companyInput(), { target: { value: "" } });
      });

      await waitFor(() => expect(optionNames()).toEqual(["Acme", "Beta"]));
      expect(latest).toEqual({ companyId: null, roleId: null });
    });

    it("keeps the loaded results when the text changes only by whitespace", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(<Harness />);
      await searchCompanies("Gamma");
      await screen.findByRole("option", { name: "Gamma Systems" });

      await act(async () => {
        fireEvent.change(companyInput(), { target: { value: "Gamma " } });
      });

      expect(optionNames()).toEqual(["Gamma Systems"]);
      expect(companyInput()).toHaveAttribute("aria-busy", "false");
      expect(screen.queryByText("Searching companies…")).toBeNull();
      expect(mocks.searchChatFocusCompaniesAction).toHaveBeenCalledOnce();
    });

    it("ignores an earlier search that resolves after a later one", async () => {
      const resolvers = new Map<string, (value: unknown) => void>();
      mocks.searchChatFocusCompaniesAction.mockImplementation(
        (query: string) =>
          new Promise((resolve) => {
            resolvers.set(query, resolve);
          }),
      );
      renderWithIntl(<Harness />);
      await searchCompanies("Gam");
      await waitFor(() => expect(resolvers.has("Gam")).toBe(true));
      await act(async () => {
        fireEvent.change(companyInput(), { target: { value: "Gamma" } });
      });
      await waitFor(() => expect(resolvers.has("Gamma")).toBe(true));

      await act(async () => {
        resolvers.get("Gamma")?.({ companies: [gamma], status: "loaded" });
      });
      await screen.findByRole("option", { name: "Gamma Systems" });
      await act(async () => {
        resolvers.get("Gam")?.({
          companies: [{ companyId: "company-x", name: "Gamut Labs" }],
          status: "loaded",
        });
      });

      expect(optionNames()).toEqual(["Gamma Systems"]);
      expect(companyInput()).toHaveAttribute("aria-busy", "false");
    });

    it("keeps a focused Company that is not among the loaded Companies selectable", async () => {
      renderWithIntl(
        <Harness
          initial={{ companyId: "company-z", roleId: "role-z1" }}
          pickerOptions={{
            companies: options.companies,
            roles: [
              ...options.roles,
              {
                companyId: "company-z",
                companyName: "Zeta Labs",
                roleId: "role-z1",
                status: "active",
                title: "Recruiter",
              },
            ],
          }}
        />,
      );
      expect(companyInput()).toHaveValue("Zeta Labs");
      await openCompanies();
      expect(optionNames()).toEqual(["Zeta Labs", "Acme", "Beta"]);
      expect(
        screen.getByRole("option", { name: "Zeta Labs", selected: true }),
      ).toBeVisible();
    });

    it("keeps the focused Company when a search does not return it", async () => {
      mocks.searchChatFocusCompaniesAction.mockResolvedValue({
        companies: [gamma],
        status: "loaded",
      });
      renderWithIntl(
        <Harness initial={{ companyId: "company-a", roleId: null }} />,
      );
      await searchCompanies("Gamma");
      await screen.findByRole("option", { name: "Gamma Systems" });
      expect(optionNames()).toEqual(["Gamma Systems"]);

      await act(async () => {
        fireEvent.keyDown(companyInput(), { key: "Escape" });
      });
      await waitFor(() => expect(companyInput()).toHaveValue("Acme"));
      await openCompanies();
      expect(optionNames()).toEqual(["Acme", "Beta"]);
    });

    it("names the Company of a Role picked first, whatever the search found", async () => {
      renderWithIntl(<Harness />);
      await open("Role");
      await choose("Analyst at Beta");
      expect(companyInput()).toHaveValue("Beta");
    });

    it("disables the Company search with the pickers", () => {
      renderWithIntl(<Harness disabled />);
      expect(companyInput()).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Open company options" }),
      ).toBeDisabled();
    });
  });
});
