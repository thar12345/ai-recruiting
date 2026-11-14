import { describe, expect, it } from "vitest";

import type { ChatFocusOptions } from "./chat-focus-options-data";
import {
  chatIdFromPathname,
  nextFocus,
  rolesForCompany,
  toSidebarChat,
  unreadSignature,
  withFocus,
  withViewed,
} from "./chat-shell-view-model";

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

describe("toSidebarChat", () => {
  it("links to the chat and keeps the title and the unread mark", () => {
    expect(
      toSidebarChat({
        hasRunningTurn: false,
        id: "00000000-0000-4000-8000-000000000201",
        title: "Acme search",
        unread: true,
      }),
    ).toEqual({
      href: "/chat/00000000-0000-4000-8000-000000000201",
      id: "00000000-0000-4000-8000-000000000201",
      running: false,
      title: "Acme search",
      unread: true,
    });
  });

  it("keeps a missing title as null", () => {
    expect(
      toSidebarChat({
        hasRunningTurn: true,
        id: "x",
        title: null,
        unread: false,
      }),
    ).toMatchObject({ running: true, title: null, unread: false });
  });
});

describe("rolesForCompany", () => {
  it("limits the Roles to the Company's own", () => {
    expect(
      rolesForCompany(options, "company-a").map((role) => role.roleId),
    ).toEqual(["role-a1", "role-a2"]);
    expect(
      rolesForCompany(options, "company-b").map((role) => role.roleId),
    ).toEqual(["role-b1"]);
  });

  it("offers every Role when no Company is picked, and none for an unknown Company", () => {
    expect(rolesForCompany(options, null)).toHaveLength(3);
    expect(rolesForCompany(options, "company-z")).toEqual([]);
  });
});

describe("nextFocus", () => {
  const none = { companyId: null, roleId: null };

  it("keeps the Role when the new Company owns it", () => {
    expect(
      nextFocus(
        options,
        { companyId: null, roleId: "role-a1" },
        { companyId: "company-a" },
      ),
    ).toEqual({ companyId: "company-a", roleId: "role-a1" });
  });

  it("clears the Role when another Company is picked", () => {
    expect(
      nextFocus(
        options,
        { companyId: "company-a", roleId: "role-a1" },
        { companyId: "company-b" },
      ),
    ).toEqual({ companyId: "company-b", roleId: null });
  });

  it("clears the Role with the Company when 'any company' is picked", () => {
    expect(
      nextFocus(
        options,
        { companyId: "company-a", roleId: "role-a1" },
        { companyId: null },
      ),
    ).toEqual(none);
  });

  it("names the Company of a picked Role", () => {
    expect(nextFocus(options, none, { roleId: "role-b1" })).toEqual({
      companyId: "company-b",
      roleId: "role-b1",
    });
  });

  it("clears only the Role when 'any role' is picked", () => {
    expect(
      nextFocus(
        options,
        { companyId: "company-a", roleId: "role-a1" },
        { roleId: null },
      ),
    ).toEqual({ companyId: "company-a", roleId: null });
  });

  it("ignores a Role the options do not know", () => {
    const current = { companyId: "company-a", roleId: null };
    expect(nextFocus(options, current, { roleId: "role-z" })).toBe(current);
  });
});

describe("withFocus", () => {
  const fallback = { company: "Company", role: "Role" };
  const none = {
    companyId: null,
    companyName: null,
    roleId: null,
    roleName: null,
  };

  it("changes nothing when the focus is in the lists, or there is none", () => {
    expect(withFocus(options, none, fallback)).toBe(options);
    expect(
      withFocus(
        options,
        {
          companyId: "company-a",
          companyName: "Acme",
          roleId: "role-a1",
          roleName: "Founding Engineer",
        },
        fallback,
      ),
    ).toBe(options);
  });

  it("adds a Company and Role the lists did not hold, by their own names", () => {
    const next = withFocus(
      options,
      {
        companyId: "company-z",
        companyName: "Zed",
        roleId: "role-z",
        roleName: "Archivist",
      },
      fallback,
    );
    expect(next.companies.at(-1)).toEqual({
      companyId: "company-z",
      name: "Zed",
    });
    expect(next.roles.at(-1)).toMatchObject({
      companyId: "company-z",
      companyName: "Zed",
      roleId: "role-z",
      title: "Archivist",
    });
    expect(options.companies).toHaveLength(2);
  });

  it("uses the fallback labels for names that could not be read", () => {
    const next = withFocus(
      options,
      {
        companyId: "company-z",
        companyName: null,
        roleId: "role-z",
        roleName: null,
      },
      fallback,
    );
    expect(next.companies.at(-1)?.name).toBe("Company");
    expect(next.roles.at(-1)?.title).toBe("Role");
  });
});

describe("chatIdFromPathname", () => {
  it("names the chat a path opens", () => {
    expect(chatIdFromPathname("/chat/abc")).toBe("abc");
    expect(chatIdFromPathname("/chat/a%20b")).toBe("a b");
  });

  it.each([
    "/chat",
    "/chat/",
    "/chat/abc/extra",
    "/roles/abc",
    "/chats/abc",
    "/chat/%E0%A4%A",
  ])("names none for %s", (pathname) => {
    expect(chatIdFromPathname(pathname)).toBeNull();
  });
});

describe("unreadSignature", () => {
  const item = (id: string, unread: boolean) => ({
    hasRunningTurn: false,
    id,
    title: null,
    unread,
  });

  it("changes when a chat's unread mark does, and not when its title does", () => {
    const before = unreadSignature([item("a", true), item("b", false)]);
    expect(unreadSignature([item("a", false), item("b", false)])).not.toBe(
      before,
    );
    expect(
      unreadSignature([{ ...item("a", true), title: "New" }, item("b", false)]),
    ).toBe(before);
  });

  it("is empty when the chats could not be read", () => {
    expect(unreadSignature(null)).toBe("");
    expect(unreadSignature([])).toBe("");
  });
});

describe("withViewed", () => {
  const chat = (id: string, unread: boolean) => ({
    href: `/chat/${id}` as const,
    id,
    running: false,
    title: id,
    unread,
  });

  it("clears the unread mark of a chat the Member opened and leaves the rest", () => {
    const chats = [chat("a", true), chat("b", true), chat("c", false)];
    expect(
      withViewed(chats, ["a", "c"]).map(({ id, unread }) => [id, unread]),
    ).toEqual([
      ["a", false],
      ["b", true],
      ["c", false],
    ]);
  });

  it("returns the same chats when none was opened", () => {
    const chats = [chat("a", true)];
    expect(withViewed(chats, [])).toEqual(chats);
  });
});
