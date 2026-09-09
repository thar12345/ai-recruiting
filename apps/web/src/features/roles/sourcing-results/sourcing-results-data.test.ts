// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSummary: vi.fn(),
  loadSurface: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => {
  const actual = await load<typeof import("@provena/application")>();
  return {
    ...actual,
    loadSourcingRunSummary: mocks.loadSummary,
    loadSourcingSurfaceSnapshot: mocks.loadSurface,
  };
});
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: { error: vi.fn() } }));

import { loadSourcingResultsPanelData } from "./sourcing-results-data";

const ids = {
  auth: "00000000-0000-4000-8000-000000000001",
  company: "00000000-0000-4000-8000-000000000002",
  member: "00000000-0000-4000-8000-000000000003",
  role: "00000000-0000-4000-8000-000000000004",
  run: "00000000-0000-4000-8000-000000000005",
} as const;

function readySummary(latestRun: Record<string, unknown> | null) {
  return {
    latestRun,
    outcome: "ready",
    roleId: ids.role,
    roleStatus: "active",
    schemaVersion: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("loadSourcingResultsPanelData", () => {
  it("loads the exact latest Run and projects its independent snapshot", async () => {
    mocks.loadSummary.mockResolvedValue(
      readySummary({ id: ids.run, runNumber: 3 }),
    );
    mocks.loadSurface.mockResolvedValue({
      outcome: "ready",
      schemaVersion: 1,
      snapshot: {
        companyId: ids.company,
        identityConflicts: [],
        results: [],
        roleId: ids.role,
        run: {
          id: ids.run,
          isLatest: true,
          runNumber: 3,
          source: "crust_search",
          status: "running",
        },
        schemaVersion: 1,
      },
    });

    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        panel: {
          counts: { excluded: 0, reviewable: 0, total: 0 },
          identityConflicts: [],
          results: [],
          run: { id: ids.run, number: 3, status: "running" },
        },
        status: "loaded",
      },
    );
    expect(mocks.loadSurface).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      roleId: ids.role,
      runId: ids.run,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("shows a truthful empty state without requesting a fabricated Run", async () => {
    mocks.loadSummary.mockResolvedValue(readySummary(null));

    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toEqual({
      panel: {
        counts: { excluded: 0, reviewable: 0, total: 0 },
        identityConflicts: [],
        results: [],
        roleId: ids.role,
        run: null,
      },
      status: "loaded",
    });
    expect(mocks.loadSurface).not.toHaveBeenCalled();
  });

  it("treats an unavailable safety read as unavailable rather than zero", async () => {
    mocks.loadSummary.mockResolvedValue(
      readySummary({ id: ids.run, runNumber: 1 }),
    );
    mocks.loadSurface.mockResolvedValue({ outcome: "unavailable" });

    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        correlationId: expect.any(String),
        status: "unavailable",
      },
    );
  });

  it("preserves the authorization redirect outside the availability boundary", async () => {
    const signal = new Error("redirect-signal");
    mocks.loadSummary.mockResolvedValue({
      outcome: "forbidden",
      schemaVersion: 1,
    });
    mocks.redirect.mockImplementationOnce(() => {
      throw signal;
    });

    await expect(loadSourcingResultsPanelData(ids.role)).rejects.toBe(signal);
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
