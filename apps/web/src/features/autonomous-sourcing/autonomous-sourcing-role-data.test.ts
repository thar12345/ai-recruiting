// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingAdvance: vi.fn(),
  loadAutonomousSourcingPersonaModes: vi.fn(),
  loadAutonomousSourcingRole: vi.fn(),
  loadWebServerConfig: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  advanceView,
  applicationAdvanceView,
} from "./autonomous-sourcing-advance-test-fixtures";
import { loadAutonomousSourcingRoleData } from "./autonomous-sourcing-role-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const view = {
  cycle: null,
  role: {
    companyId: "00000000-0000-4000-8000-000000000401",
    companyName: "Alpha Co",
    enabled: true,
    pauseReason: null,
    roleId,
    roleTitle: "Staff Engineer",
    startBlocker: null,
  },
  spend: {
    cycleCapMicroUsd: 75_000_000,
    monthSpendMicroUsd: 0,
    monthlyCapMicroUsd: 500_000_000,
    policyVersionId: "00000000-0000-4000-8000-000000000301",
  },
  targets: [],
  targetsTruncated: false,
};

describe("loadAutonomousSourcingRoleData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingAdvance: mocks.loadAutonomousSourcingAdvance,
      loadAutonomousSourcingPersonaModes:
        mocks.loadAutonomousSourcingPersonaModes,
      loadAutonomousSourcingRole: mocks.loadAutonomousSourcingRole,
    });
    mocks.loadAutonomousSourcingPersonaModes.mockResolvedValue({
      modes: new Map([[roleId, "per_company"]]),
      outcome: "loaded",
    });
    mocks.loadAutonomousSourcingAdvance.mockResolvedValue({
      outcome: "loaded",
      view: applicationAdvanceView(),
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
  });

  it("reads the Role as the authenticated Member and projects it", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
      status: "ready",
      view: {
        advance: advanceView(),
        companyName: "Alpha Co",
        cycle: null,
        enabled: true,
        personaMode: "per_company",
        roleId,
        roleTitle: "Staff Engineer",
        spend: { monthUsd: 0, monthlyCapUsd: 500 },
      },
    });
    const member = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    expect(mocks.loadAutonomousSourcingRole).toHaveBeenCalledExactlyOnceWith(
      member,
      roleId,
    );
    expect(mocks.loadAutonomousSourcingAdvance).toHaveBeenCalledExactlyOnceWith(
      member,
      roleId,
    );
    expect(
      mocks.loadAutonomousSourcingPersonaModes,
    ).toHaveBeenCalledExactlyOnceWith(member, [roleId]);
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads the persona mode of a Role that runs on the new sourcing", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingPersonaModes.mockResolvedValue({
      modes: new Map([[roleId, "role_personas"]]),
      outcome: "loaded",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toMatchObject(
      { status: "ready", view: { personaMode: "role_personas" } },
    );
  });

  it("never draws a Role whose mode the read did not answer as a per-company Role", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    for (const answer of [
      { modes: new Map(), outcome: "loaded" },
      { outcome: "invalid_request" },
    ]) {
      mocks.loadAutonomousSourcingPersonaModes.mockResolvedValueOnce(answer);
      await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
        status: "unavailable",
      });
    }
    mocks.loadAutonomousSourcingPersonaModes.mockRejectedValueOnce(
      new Error("down"),
    );
    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("redirects a Member the persona mode read refuses", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingPersonaModes.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Role the advance read does not find as not found", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingAdvance.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("redirects a Member the advance read refuses", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingAdvance.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a failed advance read as unavailable, though the Role read worked", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingAdvance.mockRejectedValue(new Error("down"));

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(loadAutonomousSourcingRoleData("nope")).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingRole.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingRoleData(roleId)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable, never as an empty list, and still closes", async () => {
    mocks.loadAutonomousSourcingRole.mockRejectedValue(new Error("down"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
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

      await expect(loadAutonomousSourcingRoleData(roleId)).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.loadAutonomousSourcingRole).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(loadAutonomousSourcingRoleData(roleId)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
