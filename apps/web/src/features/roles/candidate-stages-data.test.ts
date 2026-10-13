// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleCandidateStages: vi.fn(),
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

import { loadCandidateStagesData } from "./candidate-stages-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const roleId = "00000000-0000-4000-8000-000000000201";

describe("loadCandidateStagesData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadRoleCandidateStages: mocks.loadRoleCandidateStages,
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.loadRoleCandidateStages.mockResolvedValue({
      candidacies: [
        {
          candidacyId: "00000000-0000-4000-8000-000000000301",
          currentState: "introduced",
          fullName: "Ada Stage",
          lockVersion: "0",
          stateEventId: "00000000-0000-4000-8000-000000000401",
          stateSince: new Date("2026-10-01T09:30:00Z"),
        },
      ],
      outcome: "loaded",
    });
  });

  it("passes the Member pair and Role and returns the view", async () => {
    await expect(loadCandidateStagesData(roleId)).resolves.toMatchObject({
      status: "ready",
      view: {
        rows: [
          {
            fullName: "Ada Stage",
            nextStates: ["scheduled", "rejected_by_client"],
          },
        ],
      },
    });
    expect(mocks.loadRoleCandidateStages).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads an empty Role as ready with no rows", async () => {
    mocks.loadRoleCandidateStages.mockResolvedValueOnce({
      candidacies: [],
      outcome: "loaded",
    });

    await expect(loadCandidateStagesData(roleId)).resolves.toEqual({
      status: "ready",
      view: { rows: [] },
    });
  });

  it.each(["actor_forbidden", "role_not_found"])(
    "reads %s as not found",
    async (outcome) => {
      mocks.loadRoleCandidateStages.mockResolvedValueOnce({ outcome });

      await expect(loadCandidateStagesData(roleId)).resolves.toEqual({
        status: "not_found",
      });
    },
  );

  it("reads a failed query as unavailable, not as empty", async () => {
    mocks.loadRoleCandidateStages.mockRejectedValueOnce(new Error("synthetic"));

    await expect(loadCandidateStagesData(roleId)).resolves.toEqual({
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

      await expect(loadCandidateStagesData(roleId)).resolves.toEqual({
        status: "unavailable",
      });
    },
  );

  it("keeps the authentication redirect outside the read", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(loadCandidateStagesData(roleId)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("survives a close failure", async () => {
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadCandidateStagesData(roleId)).resolves.toMatchObject({
      status: "ready",
    });
  });
});
