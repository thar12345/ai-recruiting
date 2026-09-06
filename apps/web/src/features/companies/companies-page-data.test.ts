// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  searchActiveRoleCompanies: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  searchActiveRoleCompanies: mocks.searchActiveRoleCompanies,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadCompaniesPageData } from "./companies-page-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
};
const database = { close: mocks.close };

describe("loadCompaniesPageData", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.searchActiveRoleCompanies.mockReset().mockResolvedValue({
      companies: [
        {
          companyId: "00000000-0000-4000-8000-000000000401",
          name: "New Company",
          primaryDomain: null,
          slug: "new-company",
        },
      ],
      ok: true,
    });
  });

  it("loads every active persisted Company through the protected read", async () => {
    await expect(loadCompaniesPageData()).resolves.toEqual({
      companies: [
        {
          companyId: "00000000-0000-4000-8000-000000000401",
          name: "New Company",
          primaryDomain: null,
          slug: "new-company",
        },
      ],
      status: "ready",
    });
    expect(mocks.searchActiveRoleCompanies).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      query: "",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("redirects a forbidden actor after closing the database", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadCompaniesPageData()).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["query", "close"] as const)(
    "degrades a %s failure to unavailable",
    async (failure) => {
      if (failure === "query") {
        mocks.searchActiveRoleCompanies.mockRejectedValue(new Error("private"));
      } else {
        mocks.close.mockRejectedValue(new Error("private"));
      }

      await expect(loadCompaniesPageData()).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );
});
