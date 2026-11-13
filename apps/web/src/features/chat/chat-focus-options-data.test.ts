// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRolesDashboard: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  searchActiveRoleCompanies: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@provena/application", () => ({
  loadRolesDashboard: mocks.loadRolesDashboard,
  searchActiveRoleCompanies: mocks.searchActiveRoleCompanies,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadChatFocusOptions } from "./chat-focus-options-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const company = (n: number) => ({
  companyId: `00000000-0000-4000-8000-0000000003${n}0`,
  logoVersion: null,
  name: `Company ${n}`,
  primaryDomain: null,
  slug: `company-${n}`,
});
const row = (n: number, companyNumber: number, status: string) => ({
  activity: { availability: "unavailable" },
  assignee: null,
  company: {
    companyId: company(companyNumber).companyId,
    name: company(companyNumber).name,
    slug: company(companyNumber).slug,
  },
  health: {},
  roleId: `00000000-0000-4000-8000-0000000004${n}0`,
  status,
  title: `Role ${n}`,
});

describe("loadChatFocusOptions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://x",
    });
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      companies: [company(1), company(2)],
      ok: true,
    });
    mocks.loadRolesDashboard.mockImplementation(
      async (_database: unknown, query: { filter: string }) => ({
        ok: true,
        rows:
          query.filter === "active"
            ? [row(1, 1, "active"), row(2, 2, "paused")]
            : [row(3, 1, "draft")],
      }),
    );
  });

  it("lists active Companies and the Roles that are not archived, and nothing else", async () => {
    await expect(loadChatFocusOptions()).resolves.toEqual({
      options: {
        companies: [
          { companyId: company(1).companyId, name: "Company 1" },
          { companyId: company(2).companyId, name: "Company 2" },
        ],
        roles: [
          {
            companyId: company(1).companyId,
            companyName: "Company 1",
            roleId: row(1, 1, "active").roleId,
            status: "active",
            title: "Role 1",
          },
          {
            companyId: company(2).companyId,
            companyName: "Company 2",
            roleId: row(2, 2, "paused").roleId,
            status: "paused",
            title: "Role 2",
          },
          {
            companyId: company(1).companyId,
            companyName: "Company 1",
            roleId: row(3, 1, "draft").roleId,
            status: "draft",
            title: "Role 3",
          },
        ],
      },
      status: "ready",
    });
    expect(
      mocks.loadRolesDashboard.mock.calls.map(
        (call) => (call[1] as { filter: string }).filter,
      ),
    ).toEqual(["active", "draft"]);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends a forbidden actor to the not-authorized page", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadChatFocusOptions()).rejects.toThrow(
      "redirect:/not-authorized",
    );
  });

  it.each([
    [
      "a refused company search",
      () =>
        mocks.searchActiveRoleCompanies.mockResolvedValue({
          error: { code: "x", kind: "validation" },
          ok: false,
        }),
    ],
    [
      "a refused dashboard",
      () =>
        mocks.loadRolesDashboard.mockResolvedValue({
          error: { code: "x", kind: "validation" },
          ok: false,
        }),
    ],
    [
      "a failed read",
      () => mocks.loadRolesDashboard.mockRejectedValue(new Error("down")),
    ],
  ])("reports unavailable for %s", async (_name, arrange) => {
    arrange();
    await expect(loadChatFocusOptions()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
