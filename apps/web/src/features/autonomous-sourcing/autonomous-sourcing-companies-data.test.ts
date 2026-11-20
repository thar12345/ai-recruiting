// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingExclusions: vi.fn(),
  loadAutonomousSourcingTargetList: vi.fn(),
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

import { loadAutonomousSourcingCompaniesData } from "./autonomous-sourcing-companies-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const view = {
  companies: [],
  cycleNumber: null,
  enabled: true,
  pauseReason: null,
  truncated: false,
};
const exclusionsView = {
  exclusions: [
    {
      createdAt: new Date("2026-11-20T10:00:00Z"),
      createdByName: null,
      displayName: "Synthetic Client",
      domain: "client.example.test",
      exclusionId: "00000000-0000-4000-8000-000000000401",
      kind: "client_self",
      liftable: false,
      lockVersion: 0,
      matchedCount: 0,
      note: null,
      origin: "system",
    },
  ],
  matches: [],
  truncated: false,
};

describe("loadAutonomousSourcingCompaniesData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingExclusions: mocks.loadAutonomousSourcingExclusions,
      loadAutonomousSourcingTargetList: mocks.loadAutonomousSourcingTargetList,
    });
    mocks.loadAutonomousSourcingExclusions.mockResolvedValue({
      outcome: "loaded",
      view: exclusionsView,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
  });

  it("reads the list as the authenticated Member and projects it", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view,
    });

    await expect(loadAutonomousSourcingCompaniesData(roleId)).resolves.toEqual({
      status: "ready",
      view: {
        companies: [],
        cycleNumber: null,
        emptyKey: "none",
        enabled: true,
        exclusions: {
          exclusions: [
            {
              createdAt: "2026-11-20T10:00:00.000Z",
              createdByName: null,
              displayName: "Synthetic Client",
              domain: "client.example.test",
              exclusionId: "00000000-0000-4000-8000-000000000401",
              kind: "client_self",
              liftable: false,
              lockVersion: 0,
              note: null,
            },
          ],
          truncated: false,
        },
        truncated: false,
      },
    });
    expect(
      mocks.loadAutonomousSourcingTargetList,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
    );
    expect(
      mocks.loadAutonomousSourcingExclusions,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("marks a company an exclusion covers", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view: {
        ...view,
        companies: [
          {
            domain: null,
            excluded: false,
            identified: false,
            lastSearch: null,
            lockVersion: 0,
            name: "Partner Co",
            pinned: false,
            position: 1,
            sources: [],
            status: "pending_lookup",
            statusReason: null,
            targetCompanyId: "00000000-0000-4000-8000-000000000301",
          },
        ],
        cycleNumber: 1,
      },
    });
    mocks.loadAutonomousSourcingExclusions.mockResolvedValue({
      outcome: "loaded",
      view: {
        ...exclusionsView,
        matches: [
          {
            exclusionId: "00000000-0000-4000-8000-000000000401",
            targetCompanyId: "00000000-0000-4000-8000-000000000301",
          },
        ],
      },
    });

    const state = await loadAutonomousSourcingCompaniesData(roleId);

    expect(state).toMatchObject({
      status: "ready",
      view: {
        companies: [
          {
            excludedBy: { kind: "client_self", note: null },
            status: { key: "excludedByRule" },
          },
        ],
      },
    });
  });

  it.each(["actor_forbidden"] as const)(
    "redirects when the exclusion read says %s, after closing the handle",
    async (outcome) => {
      mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
        outcome: "loaded",
        view,
      });
      mocks.loadAutonomousSourcingExclusions.mockResolvedValue({ outcome });

      await expect(loadAutonomousSourcingCompaniesData(roleId)).rejects.toThrow(
        "REDIRECT:/not-authorized",
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("reports a Role the exclusion read does not find as not found", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingExclusions.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(loadAutonomousSourcingCompaniesData(roleId)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("reports the page as unavailable when only the exclusion read failed, never as a list without it", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingExclusions.mockRejectedValue(new Error("down"));

    await expect(loadAutonomousSourcingCompaniesData(roleId)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(loadAutonomousSourcingCompaniesData(roleId)).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(loadAutonomousSourcingCompaniesData("nope")).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingCompaniesData(roleId)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable, never as an empty list, and still closes", async () => {
    mocks.loadAutonomousSourcingTargetList.mockRejectedValue(new Error("down"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadAutonomousSourcingCompaniesData(roleId)).resolves.toEqual({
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

      await expect(
        loadAutonomousSourcingCompaniesData(roleId),
      ).resolves.toEqual({ status: "unavailable" });
      expect(mocks.loadAutonomousSourcingTargetList).not.toHaveBeenCalled();
      expect(mocks.loadAutonomousSourcingExclusions).not.toHaveBeenCalled();
    },
  );

  it("lets a sign-in redirect through before any read", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/sign-in"));

    await expect(loadAutonomousSourcingCompaniesData(roleId)).rejects.toThrow(
      "REDIRECT:/sign-in",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
