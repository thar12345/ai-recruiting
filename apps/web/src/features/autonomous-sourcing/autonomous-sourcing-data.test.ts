// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingHome: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadAutonomousSourcingHomeData } from "./autonomous-sourcing-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const policy = {
  companiesPerCycle: 15,
  cycleCapMicroUsd: 75_000_000,
  monthlyRoleCapMicroUsd: 500_000_000,
  policyVersionId: "00000000-0000-4000-8000-000000000301",
  profilesPerCompany: 50,
  versionNumber: 1,
};
const role = {
  companyId: "00000000-0000-4000-8000-000000000401",
  companyName: "Alpha Co",
  enabled: true,
  enabledChangedAt: new Date("2026-11-19T17:00:00Z"),
  lockVersion: BigInt(3),
  pauseReason: null,
  readiness: "ready",
  roleId: "00000000-0000-4000-8000-000000000201",
  roleTitle: "Staff Engineer",
};

describe("loadAutonomousSourcingHomeData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingHome: mocks.loadAutonomousSourcingHome,
    });
    mocks.close.mockResolvedValue(undefined);
  });

  it("reads the home as the authenticated Member and projects it", async () => {
    mocks.loadAutonomousSourcingHome.mockResolvedValue({
      home: { policy, roles: [role], truncated: false },
      outcome: "loaded",
    });

    await expect(loadAutonomousSourcingHomeData()).resolves.toEqual({
      status: "ready",
      view: {
        limits: {
          companiesPerCycle: 15,
          cycleCapUsd: 75,
          monthlyRoleCapUsd: 500,
          profilesPerCompany: 50,
        },
        rows: [
          {
            companyName: "Alpha Co",
            enabled: true,
            lockVersion: "3",
            readiness: "ready",
            roleId: role.roleId,
            roleTitle: "Staff Engineer",
          },
        ],
        truncated: false,
      },
    });
    expect(mocks.loadAutonomousSourcingHome).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports no active Roles as empty, not unavailable", async () => {
    mocks.loadAutonomousSourcingHome.mockResolvedValue({
      home: { policy, roles: [], truncated: false },
      outcome: "loaded",
    });

    await expect(loadAutonomousSourcingHomeData()).resolves.toEqual({
      status: "empty",
    });
  });

  it("reports a refused Member as unavailable, never as an empty list", async () => {
    mocks.loadAutonomousSourcingHome.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingHomeData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable and still closes", async () => {
    mocks.loadAutonomousSourcingHome.mockRejectedValue(new Error("down"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadAutonomousSourcingHomeData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });

      await expect(loadAutonomousSourcingHomeData()).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.loadAutonomousSourcingHome).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(loadAutonomousSourcingHomeData()).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
