// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  listActiveAllowlistMembers: vi.fn(),
  projectMemberIdentity: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@provena/application", () => ({
  listActiveAllowlistMembers: mocks.listActiveAllowlistMembers,
}));

vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({
      databaseUrl: "postgresql://test-only",
      internalServiceToken: "test-only-internal-service-token-long-enough",
      workflowsInternalBaseUrl: "https://workflows-staging.provena.example",
    }),
}));

vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));

vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

vi.mock("@/lib/auth/require-member", () => ({
  projectMemberIdentity: mocks.projectMemberIdentity,
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadSettingsMemberData } from "./settings-member-data";

const actorMemberId = "00000000-0000-4000-8000-000000000101";
const actorAuthUserId = "00000000-0000-4000-8000-000000000201";
const database = Object.freeze({ close: mocks.close });
const member = Object.freeze({
  avatarUrl: "http://unsafe.example.test/avatar.png",
  displayName: "Ada Lovelace",
  email: "ada@example.com",
  id: actorMemberId,
  lockVersion: BigInt(4),
  status: "active",
});

describe("loadSettingsMemberData", () => {
  beforeEach(() => {
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: actorAuthUserId,
      id: actorMemberId,
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
    mocks.projectMemberIdentity.mockReturnValue({
      avatarUrl: null,
      displayName: "Ada Lovelace",
      initials: "AL",
    });
  });

  it("rechecks the actor and maps only the safe client projection", async () => {
    mocks.listActiveAllowlistMembers.mockResolvedValue({
      members: [member],
      ok: true,
    });

    await expect(loadSettingsMemberData()).resolves.toEqual({
      currentMemberId: actorMemberId,
      members: [
        {
          avatarUrl: null,
          displayName: "Ada Lovelace",
          email: "ada@example.com",
          id: actorMemberId,
          initials: "AL",
          lockVersion: "4",
        },
      ],
    });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.listActiveAllowlistMembers).toHaveBeenCalledWith(database, {
      actorAuthUserId,
      actorMemberId,
    });
    expect(mocks.projectMemberIdentity).toHaveBeenCalledWith(member);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("denies a Member who loses authorization during the list command", async () => {
    mocks.listActiveAllowlistMembers.mockResolvedValue({
      error: { code: "member_administration_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(loadSettingsMemberData()).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("keeps the actor identity but degrades a database failure safely", async () => {
    mocks.listActiveAllowlistMembers.mockRejectedValue(
      new Error("database detail"),
    );

    await expect(loadSettingsMemberData()).resolves.toEqual({
      currentMemberId: actorMemberId,
      members: null,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });
});
