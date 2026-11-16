// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertChatPilot: vi.fn(),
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
  loadWebServerConfig: () => Object.freeze({ databaseUrl: "postgresql://x" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { searchChatFocusCompaniesAction } from "./chat-focus-search-actions";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
});
const company = Object.freeze({
  companyId: "00000000-0000-4000-8000-000000000310",
  logoVersion: null,
  name: "Gamma Systems",
  primaryDomain: "gamma.example",
  slug: "gamma-systems",
});
const database = Object.freeze({ close: mocks.close });

describe("searchChatFocusCompaniesAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.assertChatPilot.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      companies: [company],
      ok: true,
    });
  });

  it("searches active Companies for the chat pilot Member and returns only ids and names", async () => {
    await expect(searchChatFocusCompaniesAction("  Gamma ")).resolves.toEqual({
      companies: [{ companyId: company.companyId, name: "Gamma Systems" }],
      status: "loaded",
    });
    expect(mocks.assertChatPilot).toHaveBeenCalledExactlyOnceWith(actor);
    expect(mocks.searchActiveRoleCompanies).toHaveBeenCalledExactlyOnceWith(
      database,
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        limit: 50,
        query: "Gamma",
      },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("answers a search no Company matches with an empty list", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      companies: [],
      ok: true,
    });
    await expect(searchChatFocusCompaniesAction("Nobody")).resolves.toEqual({
      companies: [],
      status: "loaded",
    });
  });

  it("refuses an oversized query before opening the database", async () => {
    await expect(
      searchChatFocusCompaniesAction("x".repeat(201)),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.searchActiveRoleCompanies).not.toHaveBeenCalled();
  });

  it("fails closed without an active Member", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect:/login"));
    await expect(searchChatFocusCompaniesAction("Gamma")).rejects.toThrow(
      "redirect:/login",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails closed for a Member outside the chat pilot", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("not found"));
    await expect(searchChatFocusCompaniesAction("Gamma")).rejects.toThrow(
      "not found",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.searchActiveRoleCompanies).not.toHaveBeenCalled();
  });

  it("sends a Member the read forbids to the not-authorized page", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      error: { kind: "forbidden" },
      ok: false,
    });
    await expect(searchChatFocusCompaniesAction("Gamma")).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a read that failed as unavailable", async () => {
    mocks.searchActiveRoleCompanies.mockResolvedValue({
      error: { kind: "unavailable" },
      ok: false,
    });
    await expect(searchChatFocusCompaniesAction("Gamma")).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("reports a database that cannot be reached as unavailable and closes it", async () => {
    mocks.searchActiveRoleCompanies.mockRejectedValue(new Error("down"));
    await expect(searchChatFocusCompaniesAction("Gamma")).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
