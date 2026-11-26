// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingHomeData: vi.fn(),
  loadAutonomousSourcingOutcomeMetrics: vi.fn(),
  loadAutonomousSourcingReviewMetrics: vi.fn(),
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
vi.mock("./autonomous-sourcing-data", () => ({
  loadAutonomousSourcingHomeData: mocks.loadAutonomousSourcingHomeData,
}));

import { loadAutonomousSourcingMetricsData } from "./autonomous-sourcing-metrics-data";
import {
  applicationOutcomeAcrossView,
  applicationOutcomeRoleView,
  screenOutcomeAcrossView,
  screenOutcomeRoleView,
} from "./autonomous-sourcing-outcome-metrics-test-fixtures";
import {
  applicationAcrossMetricsView,
  applicationRoleMetricsView,
  metricsRoleId,
  metricsRoleThreeId,
  metricsRoleTwoId,
  screenAcrossMetricsView,
  screenRoleMetricsView,
} from "./autonomous-sourcing-metrics-test-fixtures";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const homeRows = [
  { roleId: metricsRoleId, roleTitle: "Staff Engineer" },
  { roleId: metricsRoleTwoId, roleTitle: "Designer" },
];

describe("loadAutonomousSourcingMetricsData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingOutcomeMetrics:
        mocks.loadAutonomousSourcingOutcomeMetrics,
      loadAutonomousSourcingReviewMetrics:
        mocks.loadAutonomousSourcingReviewMetrics,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadAutonomousSourcingOutcomeMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationOutcomeRoleView,
    });
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`REDIRECT:${path}`);
    });
    mocks.loadAutonomousSourcingHomeData.mockResolvedValue({
      status: "ready",
      view: { rows: homeRows, truncated: false },
    });
  });

  it("reads one Role's figures as the authenticated Member for the window and split asked", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationRoleMetricsView,
    });

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).resolves.toEqual({
      outcome: {
        roleTitles: "not_needed",
        status: "ready",
        view: screenOutcomeRoleView,
      },
      roleTitles: "not_needed",
      status: "ready",
      view: screenRoleMetricsView,
    });
    expect(
      mocks.loadAutonomousSourcingReviewMetrics,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      {
        asOf: expect.any(Date),
        roleId: metricsRoleId,
        split: "none",
        windowDays: 90,
      },
    );
    expect(
      mocks.loadAutonomousSourcingOutcomeMetrics,
    ).toHaveBeenCalledExactlyOnceWith(
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      {
        asOf: mocks.loadAutonomousSourcingReviewMetrics.mock.calls[0]![1].asOf,
        roleId: metricsRoleId,
        windowDays: 90,
      },
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.loadAutonomousSourcingHomeData).not.toHaveBeenCalled();
  });

  it("asks as of now, with the window in days and none for all time", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationRoleMetricsView,
    });
    const before = Date.now();

    await loadAutonomousSourcingMetricsData(metricsRoleId, "all", "policy");

    const query = mocks.loadAutonomousSourcingReviewMetrics.mock.calls[0]![1];
    expect(query.windowDays).toBeNull();
    expect(query.split).toBe("policy");
    expect(query.asOf.getTime()).toBeGreaterThanOrEqual(before);
    expect(query.asOf.getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("reads every Role's figures with the Role titles from the home read", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationAcrossMetricsView,
    });
    mocks.loadAutonomousSourcingOutcomeMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationOutcomeAcrossView,
    });

    await expect(
      loadAutonomousSourcingMetricsData(null, 90, "none"),
    ).resolves.toEqual({
      outcome: {
        roleTitles: "ready",
        status: "ready",
        view: screenOutcomeAcrossView,
      },
      roleTitles: "ready",
      status: "ready",
      view: screenAcrossMetricsView,
    });
    expect(
      mocks.loadAutonomousSourcingReviewMetrics.mock.calls[0]![1].roleId,
    ).toBeNull();
    expect(
      screenAcrossMetricsView.perRole?.map((row) => row.roleTitle),
    ).toEqual(["Staff Engineer", "Designer", null]);
    expect(screenAcrossMetricsView.perRole?.[2]?.roleId).toBe(
      metricsRoleThreeId,
    );
  });

  it("keeps the figures and says the titles are unavailable when the home read fails", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationAcrossMetricsView,
    });
    mocks.loadAutonomousSourcingHomeData.mockResolvedValue({
      status: "unavailable",
    });

    const state = await loadAutonomousSourcingMetricsData(null, 90, "none");

    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(state.roleTitles).toBe("unavailable");
    expect(state.view.groups[0]!.queue).toEqual(
      screenAcrossMetricsView.groups[0]!.queue,
    );
    expect(state.view.perRole?.map((row) => row.roleTitle)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("names the Roles a cut-short home list holds and leaves the others without a title", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationAcrossMetricsView,
    });
    mocks.loadAutonomousSourcingHomeData.mockResolvedValue({
      status: "ready",
      view: { rows: homeRows.slice(0, 1), truncated: true },
    });

    const state = await loadAutonomousSourcingMetricsData(null, 90, "none");

    expect(state.status).toBe("ready");
    if (state.status !== "ready") return;
    expect(state.roleTitles).toBe("ready");
    expect(state.view.perRole?.map((row) => row.roleTitle)).toEqual([
      "Staff Engineer",
      null,
      null,
    ]);
  });

  it("reads a home with no active Role as titles that are ready and name no one", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationAcrossMetricsView,
    });
    mocks.loadAutonomousSourcingHomeData.mockResolvedValue({ status: "empty" });

    const state = await loadAutonomousSourcingMetricsData(null, 90, "none");

    expect(state).toMatchObject({ roleTitles: "ready", status: "ready" });
  });

  it("reports a Role that does not exist as not found", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "role_not_found",
    });

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).resolves.toEqual({ status: "not_found" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports an id that is not a UUID as not found without opening a database", async () => {
    await expect(
      loadAutonomousSourcingMetricsData("nope", 90, "none"),
    ).resolves.toEqual({ status: "not_found" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redirects a Member the database refuses, after closing the handle", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      loadAutonomousSourcingMetricsData(null, 90, "none"),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.loadAutonomousSourcingHomeData).not.toHaveBeenCalled();
  });

  it("reports a question the read refused as unavailable", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "invalid_request",
    });

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).resolves.toEqual({
      outcome: {
        roleTitles: "not_needed",
        status: "ready",
        view: screenOutcomeRoleView,
      },
      status: "unavailable",
    });
  });

  it("reports a thrown read as unavailable, never as zeros, and still closes", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockRejectedValue(
      new Error("down"),
    );
    mocks.loadAutonomousSourcingOutcomeMetrics.mockRejectedValue(
      new Error("down"),
    );
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).resolves.toEqual({
      outcome: { status: "unavailable" },
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("leaves the review figures when only the outcome read fails, and draws only its own sections as unavailable", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationRoleMetricsView,
    });
    for (const failure of [
      () =>
        mocks.loadAutonomousSourcingOutcomeMetrics.mockRejectedValue(
          new Error("down"),
        ),
      () =>
        mocks.loadAutonomousSourcingOutcomeMetrics.mockResolvedValue({
          outcome: "invalid_request",
        }),
      () =>
        mocks.loadAutonomousSourcingOutcomeMetrics.mockResolvedValue({
          outcome: "role_not_found",
        }),
    ]) {
      failure();
      await expect(
        loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
      ).resolves.toEqual({
        outcome: { status: "unavailable" },
        roleTitles: "not_needed",
        status: "ready",
        view: screenRoleMetricsView,
      });
    }
  });

  it("leaves the outcome figures when only the review read fails", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockRejectedValue(
      new Error("down"),
    );

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).resolves.toEqual({
      outcome: {
        roleTitles: "not_needed",
        status: "ready",
        view: screenOutcomeRoleView,
      },
      status: "unavailable",
    });
  });

  it("starts both reads before either answers, as of the same time", async () => {
    let releaseReview: (value: unknown) => void = () => undefined;
    mocks.loadAutonomousSourcingReviewMetrics.mockReturnValue(
      new Promise((resolve) => {
        releaseReview = resolve;
      }),
    );

    const pending = loadAutonomousSourcingMetricsData(
      metricsRoleId,
      90,
      "none",
    );
    await vi.waitFor(() =>
      expect(mocks.loadAutonomousSourcingOutcomeMetrics).toHaveBeenCalledOnce(),
    );
    expect(mocks.loadAutonomousSourcingReviewMetrics).toHaveBeenCalledOnce();
    expect(
      mocks.loadAutonomousSourcingOutcomeMetrics.mock.calls[0]![1].asOf,
    ).toBe(mocks.loadAutonomousSourcingReviewMetrics.mock.calls[0]![1].asOf);
    releaseReview({ outcome: "loaded", view: applicationRoleMetricsView });
    await expect(pending).resolves.toMatchObject({ status: "ready" });
  });

  it("redirects a Member the outcome read refuses, even when the review read answered", async () => {
    mocks.loadAutonomousSourcingReviewMetrics.mockResolvedValue({
      outcome: "loaded",
      view: applicationRoleMetricsView,
    });
    mocks.loadAutonomousSourcingOutcomeMetrics.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing",
    async (failure) => {
      if (failure === "configuration") {
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("missing");
        });
      } else {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("refused");
        });
      }

      await expect(
        loadAutonomousSourcingMetricsData(metricsRoleId, 90, "none"),
      ).resolves.toEqual({
        outcome: { status: "unavailable" },
        status: "unavailable",
      });
    },
  );

  it("lets the authentication redirect through before any read", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("REDIRECT:/login"));

    await expect(
      loadAutonomousSourcingMetricsData(null, 90, "none"),
    ).rejects.toThrow("REDIRECT:/login");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
