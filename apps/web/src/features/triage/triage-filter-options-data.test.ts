// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  loadRolesDashboard: vi.fn(),
  requireActiveMember: vi.fn(),
  unstableRethrow: vi.fn(),
  webLogger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadRolesDashboard: mocks.loadRolesDashboard,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ unstable_rethrow: mocks.unstableRethrow }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));

import {
  loadTriageFilterOptionsData,
  toTriageFilterOptions,
} from "./triage-filter-options-data";

const actorMemberId = "22222222-2222-4222-8222-222222222222";
const otherMemberId = "33333333-3333-4333-8333-333333333333";

function row(
  company: [id: string, name: string],
  roleId: string,
  title: string,
  assigneeMemberId: string | null,
) {
  return {
    assignee:
      assigneeMemberId === null
        ? null
        : {
            displayName: null,
            email: "synthetic@example.test",
            memberId: assigneeMemberId,
          },
    company: { companyId: company[0], name: company[1], slug: company[1] },
    roleId,
    title,
  };
}

const warp: [string, string] = ["c-warp", "Warp"];
const nimbus: [string, string] = ["c-nimbus", "Nimbus Health"];

describe("toTriageFilterOptions", () => {
  it("groups Roles under their Company, both by name, marking the actor's own", () => {
    expect(
      toTriageFilterOptions(
        [
          row(warp, "r-sdr", "Sr SDR", actorMemberId),
          row(nimbus, "r-ml", "ML Engineer", otherMemberId),
          row(warp, "r-ae", "Founding AE", null),
        ],
        actorMemberId,
      ),
    ).toEqual([
      {
        companyId: "c-nimbus",
        companyName: "Nimbus Health",
        roles: [
          { assignedToActor: false, roleId: "r-ml", roleTitle: "ML Engineer" },
        ],
      },
      {
        companyId: "c-warp",
        companyName: "Warp",
        roles: [
          { assignedToActor: false, roleId: "r-ae", roleTitle: "Founding AE" },
          { assignedToActor: true, roleId: "r-sdr", roleTitle: "Sr SDR" },
        ],
      },
    ]);
  });

  it("lists nothing for an empty register", () => {
    expect(toTriageFilterOptions([], actorMemberId)).toEqual([]);
  });
});

describe("loadTriageFilterOptionsData", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue({ close: mocks.close });
    mocks.loadConfig.mockReset().mockReturnValue({
      databaseUrl: "postgresql://test-only",
    });
    mocks.requireActiveMember.mockReset().mockResolvedValue({
      authUserId: "11111111-1111-4111-8111-111111111111",
      id: actorMemberId,
    });
    mocks.loadRolesDashboard.mockReset().mockResolvedValue({
      counts: { active: 1, archived: 0, draft: 0 },
      filter: "active",
      ok: true,
      rows: [row(warp, "r-sdr", "Sr SDR", actorMemberId)],
    });
    mocks.unstableRethrow.mockReset();
    mocks.webLogger.error.mockReset();
  });

  it("reads the Active register as the actor and closes the handle", async () => {
    await expect(loadTriageFilterOptionsData()).resolves.toEqual({
      companies: [
        {
          companyId: "c-warp",
          companyName: "Warp",
          roles: [
            { assignedToActor: true, roleId: "r-sdr", roleTitle: "Sr SDR" },
          ],
        },
      ],
      status: "ready",
    });
    expect(mocks.createDatabase).toHaveBeenCalledWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.loadRolesDashboard).toHaveBeenCalledWith(
      { close: mocks.close },
      expect.objectContaining({
        actorAuthUserId: "11111111-1111-4111-8111-111111111111",
        actorMemberId,
        filter: "active",
      }),
    );
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("answers unavailable with a correlation id for a refused read", async () => {
    mocks.loadRolesDashboard.mockResolvedValue({
      error: { code: "roles_dashboard_forbidden", kind: "forbidden" },
      ok: false,
    });
    const result = await loadTriageFilterOptionsData();
    expect(result).toEqual({
      correlationId: expect.any(String),
      status: "unavailable",
    });
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        failure_stage: "read",
        operation: "filter_options",
        outcome: "roles_dashboard_forbidden",
      }),
      "triage_read_failed",
    );
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("never throws for a failing read and logs no error content", async () => {
    mocks.loadRolesDashboard.mockRejectedValue(
      new Error("synthetic secret detail"),
    );
    await expect(loadTriageFilterOptionsData()).resolves.toMatchObject({
      status: "unavailable",
    });
    expect(JSON.stringify(mocks.webLogger.error.mock.calls)).not.toContain(
      "synthetic secret detail",
    );
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });

  it("rethrows the Member guard's redirect", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mocks.requireActiveMember.mockRejectedValue(redirect);
    mocks.unstableRethrow.mockImplementation((error: unknown) => {
      throw error;
    });
    await expect(loadTriageFilterOptionsData()).rejects.toBe(redirect);
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("names the configuration stage when the handle cannot be built", async () => {
    mocks.loadConfig.mockImplementation(() => {
      throw new Error("missing");
    });
    await expect(loadTriageFilterOptionsData()).resolves.toMatchObject({
      status: "unavailable",
    });
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({ failure_stage: "configuration" }),
      "triage_read_failed",
    );
  });
});
