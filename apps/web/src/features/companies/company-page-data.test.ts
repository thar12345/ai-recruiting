// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompanyIdentity: vi.fn(),
  loadCompanyPage: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCompanyIdentity: mocks.loadCompanyIdentity,
  loadCompanyPage: mocks.loadCompanyPage,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  loadCompanyIdentityData,
  loadCompanyOperationsData,
} from "./company-page-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000201",
  id: "00000000-0000-4000-8000-000000000101",
});
const companyId = "00000000-0000-4000-8000-000000000301";
const database = Object.freeze({ close: mocks.close });

describe("Company page data", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadCompanyIdentity.mockReset().mockResolvedValue({
      identity: {
        companyId,
        name: "Stored Systems",
        primaryDomain: "stored.example",
        slug: "stored-systems",
        status: "active",
      },
      ok: true,
    });
    mocks.loadCompanyPage.mockReset().mockResolvedValue({
      domains: [],
      overview: {
        companyId,
        name: "Stored Systems",
        primaryDomain: "stored.example",
        slug: "stored-systems",
        status: "active",
      },
      suppressions: [],
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("loads persisted A-owned identity with the active actor", async () => {
    await expect(loadCompanyIdentityData("stored-systems")).resolves.toEqual({
      identity: {
        companyId,
        name: "Stored Systems",
        primaryDomain: "stored.example",
        slug: "stored-systems",
        status: "active",
      },
      status: "ready",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      {
        runtime: "web",
        suppressionActor: {
          authUserId: actor.authUserId,
          memberId: actor.id,
        },
      },
    );
    expect(mocks.loadCompanyIdentity).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      slug: "stored-systems",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("preserves identity not-found and redirects forbidden only after close", async () => {
    mocks.loadCompanyIdentity.mockResolvedValueOnce({
      error: { code: "company_not_found", kind: "not_found" },
      ok: false,
    });
    await expect(loadCompanyIdentityData("missing")).resolves.toEqual({
      status: "not_found",
    });

    mocks.loadCompanyIdentity.mockResolvedValueOnce({
      error: { code: "company_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadCompanyIdentityData("stored-systems")).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("keeps B operations in its existing projection and local failure state", async () => {
    await expect(loadCompanyOperationsData("stored-systems")).resolves.toEqual({
      status: "ready",
      view: {
        companyId,
        domains: [],
        name: "Stored Systems",
        slug: "stored-systems",
        suppressions: [],
      },
    });

    mocks.loadCompanyPage.mockRejectedValueOnce(
      new Error("private B projection detail"),
    );
    await expect(loadCompanyOperationsData("stored-systems")).resolves.toEqual({
      status: "unavailable",
    });
  });

  it.each(["create", "query", "close"] as const)(
    "degrades an identity %s failure without leaking its detail",
    async (failure) => {
      if (failure === "create") {
        mocks.createDatabase.mockImplementationOnce(() => {
          throw new Error("private create detail");
        });
      } else if (failure === "query") {
        mocks.loadCompanyIdentity.mockRejectedValueOnce(
          new Error("private query detail"),
        );
      } else {
        mocks.close.mockRejectedValueOnce(new Error("private close detail"));
      }

      await expect(loadCompanyIdentityData("stored-systems")).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.redirect).not.toHaveBeenCalled();
    },
  );
});
