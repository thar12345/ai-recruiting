// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleCandidates: vi.fn(),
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

import { candidatePipelineStates } from "@provena/domain";

import { loadRoleCandidatesData } from "./role-candidates-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";

function counts(overrides: Record<string, number> = {}) {
  return {
    ...Object.fromEntries(candidatePipelineStates.map((state) => [state, 0])),
    ...overrides,
  };
}

function loaded(
  options: {
    filteredTotal?: number;
    offset?: number;
    pageCount?: number;
    rows?: readonly unknown[];
    total?: number;
  } = {},
) {
  const total = options.total ?? 1;
  return {
    outcome: "loaded",
    rows: options.rows ?? [
      {
        candidacyId: "00000000-0000-4000-8000-000000000301",
        currentCompanyName: "Northwind",
        currentState: "cpl_approved",
        currentTitle: "Staff Engineer",
        foundBy: {
          source: "crust_search",
          threadId: "00000000-0000-4000-8000-000000000501",
          threadNumber: 1,
          title: "SDRs from competitors",
        },
        fullName: "Ada Pipeline",
        linkedinOnly: true,
        lockVersion: "0",
        personId: "00000000-0000-4000-8000-000000000401",
        score: "87.5000",
        stateSince: new Date("2026-10-01T09:30:00Z"),
        tier: 1,
      },
    ],
    summary: {
      filteredTotal: options.filteredTotal ?? total,
      limit: 50,
      offset: options.offset ?? 0,
      pageCount: options.pageCount ?? 1,
      roleId,
      stateCounts: counts({ cpl_approved: total }),
      total,
    },
  };
}

describe("loadRoleCandidatesData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadRoleCandidates: mocks.loadRoleCandidates,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadRoleCandidates.mockResolvedValue(loaded());
  });

  it("passes the Member pair, Role, filter and page offset and returns the view", async () => {
    await expect(
      loadRoleCandidatesData(roleId, "cpl_approved", 1),
    ).resolves.toMatchObject({
      status: "ready",
      view: {
        activeState: "cpl_approved",
        filteredTotal: 1,
        page: 1,
        pageCount: 1,
        rows: [
          {
            foundBy: {
              kind: "chat",
              threadId: "00000000-0000-4000-8000-000000000501",
              title: "SDRs from competitors",
            },
            fullName: "Ada Pipeline",
            linkedinOnly: true,
            score: 87.5,
          },
        ],
        total: 1,
      },
    });
    expect(mocks.loadRoleCandidates).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      limit: 50,
      offset: 0,
      roleId,
      state: "cpl_approved",
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("turns a page number into a fifty-row offset", async () => {
    mocks.loadRoleCandidates.mockResolvedValueOnce(
      loaded({ filteredTotal: 120, offset: 100, pageCount: 3, total: 120 }),
    );

    await expect(
      loadRoleCandidatesData(roleId, null, 3),
    ).resolves.toMatchObject({
      status: "ready",
      view: { page: 3, pageCount: 3 },
    });
    expect(mocks.loadRoleCandidates).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ offset: 100, state: null }),
    );
  });

  it("reads an empty Role as ready with no rows", async () => {
    mocks.loadRoleCandidates.mockResolvedValueOnce(
      loaded({ filteredTotal: 0, pageCount: 0, rows: [], total: 0 }),
    );

    await expect(
      loadRoleCandidatesData(roleId, null, 1),
    ).resolves.toMatchObject({ status: "ready", view: { rows: [], total: 0 } });
  });

  it("lands a page past the end on the last page", async () => {
    mocks.loadRoleCandidates
      .mockResolvedValueOnce(
        loaded({
          filteredTotal: 120,
          offset: 450,
          pageCount: 3,
          rows: [],
          total: 120,
        }),
      )
      .mockResolvedValueOnce(
        loaded({ filteredTotal: 120, offset: 100, pageCount: 3, total: 120 }),
      );

    await expect(
      loadRoleCandidatesData(roleId, null, 10),
    ).resolves.toMatchObject({ status: "ready", view: { page: 3 } });
    expect(mocks.loadRoleCandidates).toHaveBeenCalledTimes(2);
    expect(mocks.loadRoleCandidates).toHaveBeenLastCalledWith(
      expect.objectContaining({ offset: 100 }),
    );
  });

  it("does not look for another page when the filter matches nothing", async () => {
    mocks.loadRoleCandidates.mockResolvedValueOnce(
      loaded({ filteredTotal: 0, pageCount: 0, rows: [], total: 4 }),
    );

    await expect(
      loadRoleCandidatesData(roleId, "offer", 2),
    ).resolves.toMatchObject({
      status: "ready",
      view: { filteredTotal: 0, rows: [] },
    });
    expect(mocks.loadRoleCandidates).toHaveBeenCalledOnce();
  });

  it.each(["actor_forbidden", "role_not_found"])(
    "reads %s as not found",
    async (outcome) => {
      mocks.loadRoleCandidates.mockResolvedValueOnce({ outcome });

      await expect(loadRoleCandidatesData(roleId, null, 1)).resolves.toEqual({
        status: "not_found",
      });
    },
  );

  it("reads a refused request as unavailable, not as not found", async () => {
    mocks.loadRoleCandidates.mockResolvedValueOnce({
      outcome: "invalid_request",
    });

    await expect(loadRoleCandidatesData(roleId, null, 1)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it("reads a failed query as unavailable, not as empty", async () => {
    mocks.loadRoleCandidates.mockRejectedValueOnce(new Error("synthetic"));

    await expect(loadRoleCandidatesData(roleId, null, 1)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reads an unavailable %s as unavailable",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });

      await expect(loadRoleCandidatesData(roleId, null, 1)).resolves.toEqual({
        status: "unavailable",
      });
    },
  );

  it("keeps the authentication redirect outside the read", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(loadRoleCandidatesData(roleId, null, 1)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("survives a close failure", async () => {
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      loadRoleCandidatesData(roleId, null, 1),
    ).resolves.toMatchObject({ status: "ready" });
  });
});
