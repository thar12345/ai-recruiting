import { act, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { renderWithIntl } from "@/test/render-with-intl";

import { FocusPickers, type ChatFocusValue } from "./focus-pickers";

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

function Harness({ initial }: Readonly<{ initial?: ChatFocusValue }>) {
  const [value, setValue] = useState<ChatFocusValue>(
    initial ?? { companyId: null, roleId: null },
  );
  return (
    <FocusPickers
      onChange={(next) => {
        latest = next;
        setValue(next);
      }}
      options={options}
      value={value}
    />
  );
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

function optionNames(): string[] {
  return within(screen.getByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent ?? "");
}

describe("FocusPickers", () => {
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
    await open("Company");
    expect(optionNames()).toEqual(["Any company", "Acme", "Beta"]);
    await choose("Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: null });
    await open("Role");
    expect(optionNames()).toEqual(["Any role", "Analyst"]);
  });

  it("clears the Role when another Company is picked", async () => {
    renderWithIntl(
      <Harness initial={{ companyId: "company-a", roleId: "role-a1" }} />,
    );
    await open("Company");
    await choose("Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: null });
  });

  it("clears the Role with 'Any company'", async () => {
    renderWithIntl(
      <Harness initial={{ companyId: "company-a", roleId: "role-a1" }} />,
    );
    await open("Company");
    await choose("Any company");
    expect(latest).toEqual({ companyId: null, roleId: null });
  });

  it("names the Company of a Role picked first", async () => {
    renderWithIntl(<Harness />);
    await open("Role");
    await choose("Analyst at Beta");
    expect(latest).toEqual({ companyId: "company-b", roleId: "role-b1" });
  });
});
