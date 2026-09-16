// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadHardExclusions: vi.fn(),
  loadPage: vi.fn(),
  loadProgress: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (load) => {
  const actual = await load<typeof import("@provena/application")>();
  return {
    ...actual,
    loadSourcingRunHardExclusions: mocks.loadHardExclusions,
    loadSourcingRunProgress: mocks.loadProgress,
    loadSourcingRunResultsPage: mocks.loadPage,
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

const id = (suffix: string) =>
  `00000000-0000-4000-8000-${suffix.padStart(12, "0")}`;

const ids = {
  auth: id("1"),
  company: id("2"),
  member: id("3"),
  role: id("4"),
  run: id("5"),
  strategy: id("6"),
} as const;

function readyPage() {
  return {
    outcome: "ready",
    page: {
      company: { id: ids.company, name: "Acme" },
      page: { number: 1, size: 50, totalPages: 0, totalRows: 0 },
      role: { id: ids.role, title: "VP Sales" },
      rows: [],
      run: {
        companyBrainVersionId: null,
        completedAt: null,
        completionRevision: 1,
        createdAt: "2026-09-08T16:00:00.000Z",
        failureCode: null,
        id: ids.run,
        isLatest: true,
        provenance: {
          companyBrainCurrent: false,
          roleBrainCurrent: true,
          strategyCurrent: true,
        },
        requestedBatchSize: 100,
        roleBrainVersionId: ids.role,
        runNumber: 3,
        source: "crust_search",
        startedAt: null,
        status: "running",
        strategyVersionId: ids.strategy,
      },
      schemaVersion: 1,
      sort: "fit",
      summary: null,
    },
    schemaVersion: 1,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.close.mockResolvedValue(undefined);
  mocks.createDatabase.mockReturnValue({ close: mocks.close });
  mocks.loadProgress.mockResolvedValue({ outcome: "unavailable" });
  mocks.loadHardExclusions.mockResolvedValue({ outcome: "unavailable" });
  mocks.requireActiveMember.mockResolvedValue({
    authUserId: ids.auth,
    id: ids.member,
  });
});

describe("loadSourcingResultsPanelData hard exclusions", () => {
  it("reads the selected Run's hard exclusions beside its progress", async () => {
    mocks.loadPage.mockResolvedValue(readyPage());
    const check = {
      enforcement: "not_checked",
      hardExclusions: [
        {
          description: "Only manages people rather than building.",
          id: "management_only_exclusion",
          label: "Management only",
        },
      ],
      manualConfirmationRequired: true,
    };
    mocks.loadHardExclusions.mockResolvedValue({ check, outcome: "ready" });
    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        panel: {
          hardExclusions: {
            enforcement: "not_checked",
            exclusions: check.hardExclusions,
            manualConfirmationRequired: true,
            status: "loaded",
          },
        },
        status: "loaded",
      },
    );
    expect(mocks.loadHardExclusions).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      roleId: ids.role,
      sourcingRunId: ids.run,
    });
  });

  it("keeps the page readable and marks the check unavailable when it fails", async () => {
    mocks.loadPage.mockResolvedValue(readyPage());
    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        panel: { hardExclusions: { status: "unavailable" } },
        status: "loaded",
      },
    );
  });

  it("redirects a Member the check refuses", async () => {
    mocks.loadPage.mockResolvedValue(readyPage());
    mocks.loadHardExclusions.mockResolvedValue({ outcome: "forbidden" });
    await loadSourcingResultsPanelData(ids.role);
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });
});

describe("loadSourcingResultsPanelData", () => {
  it("loads latest only when the URL has no explicit Run", async () => {
    mocks.loadPage.mockResolvedValue(readyPage());
    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        panel: {
          page: { totalRows: 0 },
          progress: null,
          run: { id: ids.run, number: 3, status: "running" },
        },
        status: "loaded",
      },
    );
    expect(mocks.loadPage).toHaveBeenCalledWith(
      expect.anything(),
      {
        actorAuthUserId: ids.auth,
        actorMemberId: ids.member,
        page: 1,
        roleId: ids.role,
        runId: null,
        sort: "fit",
      },
      undefined,
    );
    expect(mocks.loadProgress).toHaveBeenCalledWith(expect.anything(), {
      actorAuthUserId: ids.auth,
      actorMemberId: ids.member,
      roleId: ids.role,
      sourcingRunId: ids.run,
    });
  });

  it("passes the exact selected sort to the protected read", async () => {
    mocks.loadPage.mockResolvedValue(readyPage());
    await loadSourcingResultsPanelData(ids.role, {
      explicit: true,
      page: 2,
      runId: ids.run,
      sort: "receptivity",
    });
    expect(mocks.loadPage).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ page: 2, runId: ids.run, sort: "receptivity" }),
      undefined,
    );
  });

  it("does not query or substitute latest for a malformed explicit Run", async () => {
    await expect(
      loadSourcingResultsPanelData(ids.role, {
        explicit: true,
        page: 1,
        runId: null,
        sort: "fit",
      }),
    ).resolves.toEqual({ status: "selection_not_found" });
    expect(mocks.loadPage).not.toHaveBeenCalled();
  });

  it("shows a truthful empty state for a Role without Runs", async () => {
    mocks.loadPage.mockResolvedValue({ outcome: "no_runs", schemaVersion: 1 });
    await expect(loadSourcingResultsPanelData(ids.role)).resolves.toMatchObject(
      {
        panel: { progress: null, results: [], run: null },
        status: "loaded",
      },
    );
  });

  it("keeps an explicit foreign Run as controlled not-found", async () => {
    mocks.loadPage.mockResolvedValue({
      outcome: "not_found",
      schemaVersion: 1,
    });
    await expect(
      loadSourcingResultsPanelData(ids.role, {
        explicit: true,
        page: 2,
        runId: ids.run,
        sort: "fit",
      }),
    ).resolves.toEqual({ status: "selection_not_found" });
  });

  it("preserves authorization redirect outside the availability boundary", async () => {
    const signal = new Error("redirect-signal");
    mocks.loadPage.mockResolvedValue({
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
