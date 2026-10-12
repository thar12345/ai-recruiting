// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingLabelQueue: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadSourcingLabelQueue: mocks.loadSourcingLabelQueue,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadSourcingCalibrationData } from "./sourcing-calibration-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";
const runId = "00000000-0000-4000-8000-000000000202";
const queue = {
  expiredCount: 0,
  labellable: true,
  labelledByYouCount: 0,
  remainingCount: 1,
  roleActive: true,
  roleBrainApproved: true,
  roleId,
  runId: null,
  sampleCount: 1,
  suppressedCount: 0,
};
const sample = {
  criteria: [
    {
      requirementId: null,
      role: "preference",
      strategyCriterionId: "00000000-0000-4000-8000-000000000301",
      text: "Seems ambitious",
    },
  ],
  drawnAt: new Date("2026-10-12T09:00:00Z"),
  fullName: "Ada Lovelace",
  headline: "Engineer",
  linkedinUrl: null,
  profile: { status: "unsupported_profile" },
  profileSnapshotId: "00000000-0000-4000-8000-000000000302",
  runNumber: 2,
  sampleId: "00000000-0000-4000-8000-000000000303",
  sourcingRunId: runId,
  strategyVersionId: "00000000-0000-4000-8000-000000000304",
};

describe("loadSourcingCalibrationData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
  });

  it("reads five samples for the Member and returns a view without the pipeline's evidence", async () => {
    mocks.loadSourcingLabelQueue.mockResolvedValue({
      outcome: "loaded",
      queue,
      samples: [sample],
    });

    const data = await loadSourcingCalibrationData(roleId, runId);

    expect(mocks.loadSourcingLabelQueue).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        limit: 5,
        roleId,
        runId,
      },
    );
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://test-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(data.status).toBe("ready");
    if (data.status !== "ready") throw new Error("unreachable");
    expect(data.asOfUtc).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
    expect(data.view.samples).toEqual([
      {
        criteria: [
          {
            strategyCriterionId: "00000000-0000-4000-8000-000000000301",
            text: "Seems ambitious",
          },
        ],
        fullName: "Ada Lovelace",
        headline: "Engineer",
        linkedinUrl: null,
        profile: null,
        runNumber: 2,
        sampleId: sample.sampleId,
        strategyVersionId: sample.strategyVersionId,
      },
    ]);
  });

  it.each(["role_not_found", "run_not_found"])(
    "hides the card on %s",
    async (outcome) => {
      mocks.loadSourcingLabelQueue.mockResolvedValue({ outcome });
      await expect(loadSourcingCalibrationData(roleId, null)).resolves.toEqual({
        status: "hidden",
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each(["actor_forbidden", "invalid_request"])(
    "draws %s as unavailable, never as an empty queue",
    async (outcome) => {
      mocks.loadSourcingLabelQueue.mockResolvedValue({ outcome });
      await expect(loadSourcingCalibrationData(roleId, null)).resolves.toEqual({
        status: "unavailable",
      });
    },
  );

  it("does not throw when the read fails and still closes the database", async () => {
    mocks.loadSourcingLabelQueue.mockRejectedValue(new Error("down"));
    await expect(loadSourcingCalibrationData(roleId, null)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("does not throw when the database cannot be opened", async () => {
    mocks.createDatabase.mockImplementation(() => {
      throw new Error("config");
    });
    await expect(loadSourcingCalibrationData(roleId, null)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.loadSourcingLabelQueue).not.toHaveBeenCalled();
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(loadSourcingCalibrationData(roleId, null)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
