// @vitest-environment node

import { defaultMarketSignalRules } from "@provena/domain";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadMarketCompanySignals: vi.fn(),
  loadMarketSignalsOverview: vi.fn(),
  readMarketOpennessForFunctionForMember: vi.fn(),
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

import {
  companyOf,
  marketIds,
  opennessCompanyOf,
  overviewOf,
} from "./market-signals-test-fixtures";
import {
  loadMarketCompanyData,
  loadMarketSignalsOverviewData,
  loadMarketTeamOpennessData,
} from "./market-signals-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const memberActor = {
  actorAuthUserId: actor.authUserId,
  actorMemberId: actor.id,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    close: mocks.close,
    loadMarketCompanySignals: mocks.loadMarketCompanySignals,
    loadMarketSignalsOverview: mocks.loadMarketSignalsOverview,
    readMarketOpennessForFunctionForMember:
      mocks.readMarketOpennessForFunctionForMember,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.redirect.mockImplementation((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  });
});

describe("loadMarketSignalsOverviewData", () => {
  it("reads the overview as the authenticated Member through the web runtime and projects it", async () => {
    mocks.loadMarketSignalsOverview.mockResolvedValue({
      outcome: "loaded",
      overview: overviewOf(),
    });

    const state = await loadMarketSignalsOverviewData();

    expect(state).toMatchObject({
      status: "ready",
      view: { asOf: "2026-11-23", dormantCount: 4, trackedCount: 3 },
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.loadMarketSignalsOverview).toHaveBeenCalledExactlyOnceWith(
      memberActor,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable, never an empty list, when the read throws, and still closes the handle", async () => {
    mocks.loadMarketSignalsOverview.mockRejectedValue(new Error("down"));

    await expect(loadMarketSignalsOverviewData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the configuration cannot be read", async () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("missing");
    });

    await expect(loadMarketSignalsOverviewData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("sends a refused Member to the not-authorized page", async () => {
    mocks.loadMarketSignalsOverview.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadMarketSignalsOverviewData()).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
  });

  it("lets the redirect of a Member who is not active pass, and opens no database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("REDIRECT:/not-authorized"),
    );

    await expect(loadMarketSignalsOverviewData()).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("survives a close that fails", async () => {
    mocks.loadMarketSignalsOverview.mockResolvedValue({
      outcome: "loaded",
      overview: overviewOf(),
    });
    mocks.close.mockRejectedValue(new Error("close"));

    await expect(loadMarketSignalsOverviewData()).resolves.toMatchObject({
      status: "ready",
    });
  });
});

describe("loadMarketCompanyData", () => {
  it("reads the company as the authenticated Member and projects it", async () => {
    mocks.loadMarketCompanySignals.mockResolvedValue({
      company: companyOf(),
      outcome: "loaded",
    });

    const state = await loadMarketCompanyData(marketIds.company);

    expect(state).toMatchObject({
      status: "ready",
      view: {
        listing: { lockVersion: "4" },
        marketCompanyId: marketIds.company,
        name: "Company 1",
      },
    });
    expect(mocks.loadMarketCompanySignals).toHaveBeenCalledExactlyOnceWith(
      memberActor,
      marketIds.company,
    );
  });

  it("is not found for an id that is not a uuid, and opens no database", async () => {
    await expect(loadMarketCompanyData("not-a-uuid")).resolves.toEqual({
      status: "not_found",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
  });

  it("is not found for a company that does not exist", async () => {
    mocks.loadMarketCompanySignals.mockResolvedValue({ outcome: "not_found" });

    await expect(loadMarketCompanyData(marketIds.other)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("is unavailable when the read throws", async () => {
    mocks.loadMarketCompanySignals.mockRejectedValue(new Error("down"));

    await expect(loadMarketCompanyData(marketIds.company)).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends a refused Member to the not-authorized page", async () => {
    mocks.loadMarketCompanySignals.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadMarketCompanyData(marketIds.company)).rejects.toThrow(
      "REDIRECT:/not-authorized",
    );
  });
});

describe("loadMarketTeamOpennessData", () => {
  const loaded = (companies: readonly unknown[]) => ({
    asOf: "2026-11-23",
    companies,
    outcome: "loaded",
    rulesByPolicyVersion: new Map([
      [opennessCompanyOf().marketCompanyId, defaultMarketSignalRules],
    ]),
  });

  it("is not chosen without a team, and opens no database", async () => {
    await expect(
      loadMarketTeamOpennessData(marketIds.company, null),
    ).resolves.toEqual({ status: "not_chosen" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
  });

  it("reads the one company for the team as the authenticated Member through the web runtime", async () => {
    const company = opennessCompanyOf({
      policyVersionId: marketIds.company,
      signals: [],
    });
    mocks.readMarketOpennessForFunctionForMember.mockResolvedValue(
      loaded([company]),
    );

    const state = await loadMarketTeamOpennessData(marketIds.company, "sales");

    expect(state).toMatchObject({
      status: "ready",
      view: { companyScore: 50, score: 0, state: "current" },
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(
      mocks.readMarketOpennessForFunctionForMember,
    ).toHaveBeenCalledExactlyOnceWith(
      memberActor,
      [marketIds.company],
      "sales",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable when the read throws, and still closes the handle", async () => {
    mocks.readMarketOpennessForFunctionForMember.mockRejectedValue(
      new Error("down"),
    );

    await expect(
      loadMarketTeamOpennessData(marketIds.other, "sales"),
    ).resolves.toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable for a refused request, an id that is not a uuid, and a company that is not tracked", async () => {
    mocks.readMarketOpennessForFunctionForMember.mockResolvedValueOnce({
      outcome: "invalid_request",
    });
    await expect(
      loadMarketTeamOpennessData(marketIds.target, "sales"),
    ).resolves.toEqual({ status: "unavailable" });
    await expect(
      loadMarketTeamOpennessData("not-a-uuid", "sales"),
    ).resolves.toEqual({ status: "unavailable" });
    mocks.readMarketOpennessForFunctionForMember.mockResolvedValueOnce(
      loaded([{ marketCompanyId: marketIds.role, state: "untracked" }]),
    );
    await expect(
      loadMarketTeamOpennessData(marketIds.role, "sales"),
    ).resolves.toEqual({ status: "unavailable" });
  });

  it("sends a refused Member to the not-authorized page", async () => {
    mocks.readMarketOpennessForFunctionForMember.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(
      loadMarketTeamOpennessData(marketIds.member, "sales"),
    ).rejects.toThrow("REDIRECT:/not-authorized");
  });

  it("lets the redirect of a Member who is not active pass, and opens no database", async () => {
    mocks.requireActiveMember.mockRejectedValue(
      new Error("REDIRECT:/not-authorized"),
    );

    await expect(
      loadMarketTeamOpennessData(marketIds.role, "sales"),
    ).rejects.toThrow("REDIRECT:/not-authorized");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
