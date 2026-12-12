// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingExclusions: vi.fn(),
  loadAutonomousSourcingTargetList: vi.fn(),
  loadAutonomousSourcingTargetListBuild: vi.fn(),
  loadAutonomousSourcingTargetMarketSignals: vi.fn(),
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
const approvalRule = { maxApprovalPercent: 10, minDecisions: 10 };
const view = {
  approvalRule,
  clientName: "Synthetic Client",
  clientStage: null,
  companies: [],
  cycleNumber: null,
  enabled: true,
  pauseReason: null,
  truncated: false,
};
const noBuild = {
  build: null,
  outcome: "loaded",
  refresh: { allowed: true, blocker: null },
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
      loadAutonomousSourcingTargetListBuild:
        mocks.loadAutonomousSourcingTargetListBuild,
      loadAutonomousSourcingTargetMarketSignals:
        mocks.loadAutonomousSourcingTargetMarketSignals,
    });
    mocks.loadAutonomousSourcingTargetListBuild.mockResolvedValue(noBuild);
    mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
      companies: [],
      outcome: "loaded",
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
        approvalRule,
        buildPanel: {
          build: null,
          refresh: { allowed: true, blocker: null },
          status: "loaded",
        },
        client: { name: "Synthetic Client", stage: null },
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
        marketAvailable: true,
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
    expect(
      mocks.loadAutonomousSourcingTargetListBuild,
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

  it("reads the market signals of the listed companies by their target ids, apart from the list", async () => {
    const listed = (n: number) => ({
      approval: { approvedCount: 0, decidedCount: 0 },
      domain: null,
      excluded: false,
      identified: true,
      lastSearch: null,
      lockVersion: 0,
      name: `Listed ${n}`,
      pinned: false,
      position: n,
      sources: [],
      stage: null,
      status: "queued",
      statusReason: null,
      targetCompanyId: `00000000-0000-4000-8000-00000000030${n}`,
    });
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view: { ...view, companies: [listed(1), listed(2)], cycleNumber: 1 },
    });
    mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
      companies: [
        {
          market: {
            liveSignalCount: 1,
            marketCompanyId: "00000000-0000-4000-8000-000000000901",
            score: {
              opennessScore: 30,
              scoredOn: "2026-11-23",
              state: "current",
            },
            signals: [
              {
                kind: "layoffs",
                occurredOn: "2026-11-13",
                origin: "news_research",
                publisher: "news.example.test",
                signalId: "00000000-0000-4000-8000-000000000902",
                sourceUrl: "https://news.example.test/story",
                strength: "high",
              },
            ],
            signalsTruncated: false,
            trackingStatus: "tracked",
          },
          targetCompanyId: "00000000-0000-4000-8000-000000000301",
        },
        {
          market: null,
          targetCompanyId: "00000000-0000-4000-8000-000000000302",
        },
      ],
      outcome: "loaded",
    });

    const state = await loadAutonomousSourcingCompaniesData(roleId);

    expect(
      mocks.loadAutonomousSourcingTargetMarketSignals,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      roleId,
      [
        "00000000-0000-4000-8000-000000000301",
        "00000000-0000-4000-8000-000000000302",
      ],
    );
    expect(state).toMatchObject({
      status: "ready",
      view: {
        companies: [
          {
            market: {
              marketCompanyId: "00000000-0000-4000-8000-000000000901",
              status: "matched",
              summary: { liveSignalCount: 1, score: 30, scoreState: "current" },
            },
          },
          { market: { status: "untracked" } },
        ],
        marketAvailable: true,
      },
    });
  });

  it.each([
    [
      "throws",
      () =>
        mocks.loadAutonomousSourcingTargetMarketSignals.mockRejectedValue(
          new Error("down"),
        ),
    ],
    [
      "answers a refusal",
      () =>
        mocks.loadAutonomousSourcingTargetMarketSignals.mockResolvedValue({
          outcome: "actor_forbidden",
        }),
    ],
  ])(
    "keeps the whole list and draws no score for any company when the market read %s",
    async (_name, arrange) => {
      mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
        outcome: "loaded",
        view: {
          ...view,
          companies: [
            {
              approval: { approvedCount: 0, decidedCount: 0 },
              domain: null,
              excluded: false,
              identified: true,
              lastSearch: null,
              lockVersion: 0,
              name: "Listed 1",
              pinned: false,
              position: 1,
              sources: [],
              stage: null,
              status: "queued",
              statusReason: null,
              targetCompanyId: "00000000-0000-4000-8000-000000000301",
            },
          ],
          cycleNumber: 1,
        },
      });
      arrange();

      const state = await loadAutonomousSourcingCompaniesData(roleId);

      expect(state).toMatchObject({
        status: "ready",
        view: {
          companies: [{ market: { status: "unavailable" }, name: "Listed 1" }],
          marketAvailable: false,
        },
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("asks no market read when the list is not loaded", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "role_not_found",
    });

    await loadAutonomousSourcingCompaniesData(roleId);

    expect(
      mocks.loadAutonomousSourcingTargetMarketSignals,
    ).not.toHaveBeenCalled();
  });

  it("marks a company an exclusion covers", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view: {
        ...view,
        companies: [
          {
            approval: { approvedCount: 0, decidedCount: 0 },
            domain: null,
            excluded: false,
            identified: false,
            lastSearch: null,
            lockVersion: 0,
            name: "Partner Co",
            pinned: false,
            position: 1,
            sources: [],
            stage: null,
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

  it("shows the list with an unavailable build panel when only the build read failed", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingTargetListBuild.mockRejectedValue(
      new Error("down"),
    );

    await expect(
      loadAutonomousSourcingCompaniesData(roleId),
    ).resolves.toMatchObject({
      status: "ready",
      view: { buildPanel: { status: "unavailable" }, emptyKey: "none" },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("carries the running build into the view and names an empty list by it", async () => {
    mocks.loadAutonomousSourcingTargetList.mockResolvedValue({
      outcome: "loaded",
      view,
    });
    mocks.loadAutonomousSourcingTargetListBuild.mockResolvedValue({
      build: {
        aiCostMicroUsd: 0,
        buildId: "00000000-0000-4000-8000-000000000501",
        completedAt: null,
        counts: {
          added: 0,
          confirmed: 0,
          exclusionsAdded: 0,
          exclusionsSkipped: 0,
          merged: 0,
          notChecked: 0,
          notConfirmed: 0,
          recommended: 0,
          uncertain: 0,
        },
        cycleStartOutcome: null,
        errorCode: null,
        exaCostMicroUsd: 0,
        requestedAt: new Date("2026-11-21T10:00:00Z"),
        status: "researching",
        triggerKind: "switch_on",
      },
      outcome: "loaded",
      refresh: { allowed: true, blocker: null },
    });

    await expect(
      loadAutonomousSourcingCompaniesData(roleId),
    ).resolves.toMatchObject({
      status: "ready",
      view: {
        buildPanel: { build: { key: "running" }, status: "loaded" },
        emptyKey: "building",
      },
    });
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
