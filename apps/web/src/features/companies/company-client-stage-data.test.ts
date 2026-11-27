// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadClientCompanyStage: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadClientCompanyStage: mocks.loadClientCompanyStage,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadCompanyClientStageData } from "./company-client-stage-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const identity = {
  companyId: "00000000-0000-4000-8000-000000000201",
  name: "Warp",
  slug: "warp",
};
const database = Object.freeze({ close: mocks.close });

describe("loadCompanyClientStageData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
  });

  it("reads as the authenticated Member and projects the stage into a serialisable view", async () => {
    mocks.loadClientCompanyStage.mockResolvedValue({
      outcome: "loaded",
      view: {
        capture: {
          settledAt: new Date("2026-11-26T10:00:00Z"),
          status: "found",
        },
        lockVersion: 2,
        stage: {
          fundingTotalUsd: 12_000_000,
          growthBasisPoints: 18_000,
          headcount: 20,
          latestRound: "series_a",
          latestRoundOn: "2026-01-02",
          observedAt: new Date("2026-11-26T10:00:00Z"),
          source: "provider",
        },
      },
    });

    await expect(loadCompanyClientStageData(identity)).resolves.toEqual({
      status: "ready",
      view: {
        capture: { settledAt: "2026-11-26T10:00:00.000Z", status: "found" },
        companyId: identity.companyId,
        companyName: "Warp",
        companySlug: "warp",
        lockVersion: "2",
        stage: {
          fundingTotalUsd: 12_000_000,
          growthBasisPoints: 18_000,
          headcount: 20,
          latestRound: "series_a",
          latestRoundOn: "2026-01-02",
          observedAt: "2026-11-26T10:00:00.000Z",
          source: "provider",
        },
      },
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.loadClientCompanyStage).toHaveBeenCalledExactlyOnceWith(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reads a Company with no stage as unknown at lock version 0, with an unsettled capture", async () => {
    mocks.loadClientCompanyStage.mockResolvedValue({
      outcome: "loaded",
      view: {
        capture: { settledAt: null, status: "dispatching" },
        lockVersion: 0,
        stage: null,
      },
    });
    await expect(loadCompanyClientStageData(identity)).resolves.toMatchObject({
      status: "ready",
      view: {
        capture: { settledAt: null, status: "dispatching" },
        lockVersion: "0",
        stage: null,
      },
    });
  });

  it("answers not found for a Company that is gone", async () => {
    mocks.loadClientCompanyStage.mockResolvedValue({
      outcome: "company_not_found",
    });
    await expect(loadCompanyClientStageData(identity)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("answers unavailable for a refusal, never as an unknown stage", async () => {
    mocks.loadClientCompanyStage.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadCompanyClientStageData(identity)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it.each(["read", "connection", "configuration"])(
    "answers unavailable when the %s fails and still closes",
    async (failure) => {
      if (failure === "read") {
        mocks.loadClientCompanyStage.mockRejectedValue(new Error("down"));
      } else if (failure === "connection") {
        mocks.createDatabase.mockImplementation(() => {
          throw new Error("down");
        });
      } else {
        mocks.loadWebServerConfig.mockImplementation(() => {
          throw new Error("down");
        });
      }
      await expect(loadCompanyClientStageData(identity)).resolves.toEqual({
        status: "unavailable",
      });
      if (failure === "read") expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(loadCompanyClientStageData(identity)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
