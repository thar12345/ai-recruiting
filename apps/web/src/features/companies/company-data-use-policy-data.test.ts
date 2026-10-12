// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadCompanyDataUsePolicies: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadCompanyDataUsePolicies: mocks.loadCompanyDataUsePolicies,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadCompanyDataUsePolicyData } from "./company-data-use-policy-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};
const identity = {
  companyId: "00000000-0000-4000-8000-000000000201",
  name: "Acme Labs",
  slug: "acme-labs",
};
const database = Object.freeze({ close: mocks.close });
const entry = {
  basisCode: "contract_amendment",
  documentReference: "MSA section 9",
  effectiveFrom: new Date("2026-10-01T00:00:00Z"),
  note: null,
  policyId: "00000000-0000-4000-8000-000000000301",
  recordedAt: new Date("2026-10-02T09:30:00Z"),
  recordedByDisplayName: "Synthetic Recorder",
  recordedByMemberId: "00000000-0000-4000-8000-000000000101",
  trainingUse: "allowed",
} as const;

describe("loadCompanyDataUsePolicyData", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-12T23:30:00Z"));
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue(database);
    mocks.close.mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it("projects the stored history into a serialisable view", async () => {
    mocks.loadCompanyDataUsePolicies.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        companyLockVersion: "3",
        currentPolicyId: entry.policyId,
        policies: [entry],
      },
    });

    const state = await loadCompanyDataUsePolicyData(identity);

    expect(state).toEqual({
      status: "ready",
      view: {
        companyId: identity.companyId,
        companyLockVersion: "3",
        companyName: "Acme Labs",
        companySlug: "acme-labs",
        entries: [
          {
            basisCode: "contract_amendment",
            documentReference: "MSA section 9",
            effectiveFrom: "2026-10-01T00:00:00.000Z",
            note: null,
            policyId: entry.policyId,
            recordedAt: "2026-10-02T09:30:00.000Z",
            recordedByDisplayName: "Synthetic Recorder",
            trainingUse: "allowed",
          },
        ],
        todayIsoDate: "2026-10-12",
      },
    });
    expect(JSON.stringify(state)).not.toContain("recordedByMemberId");
    expect(mocks.loadCompanyDataUsePolicies).toHaveBeenCalledExactlyOnceWith(
      database,
      { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
      identity.companyId,
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a Company with no policy as ready with an empty history", async () => {
    mocks.loadCompanyDataUsePolicies.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        companyLockVersion: "0",
        currentPolicyId: null,
        policies: [],
      },
    });
    await expect(loadCompanyDataUsePolicyData(identity)).resolves.toMatchObject(
      { status: "ready", view: { companyLockVersion: "0", entries: [] } },
    );
  });

  it("reports a Company that is gone as not found", async () => {
    mocks.loadCompanyDataUsePolicies.mockResolvedValue({
      outcome: "not_found",
    });
    await expect(loadCompanyDataUsePolicyData(identity)).resolves.toEqual({
      status: "not_found",
    });
  });

  it("answers a refusal as unavailable, never as an empty history", async () => {
    mocks.loadCompanyDataUsePolicies.mockResolvedValue({
      outcome: "actor_forbidden",
    });
    await expect(loadCompanyDataUsePolicyData(identity)).resolves.toEqual({
      status: "unavailable",
    });
  });

  it.each(["configuration", "connection", "read"])(
    "answers a failed %s as unavailable and closes the handle",
    async (failure) => {
      if (failure === "configuration") {
        mocks.loadWebServerConfig.mockImplementationOnce(() => {
          throw new Error("synthetic private configuration");
        });
      } else if (failure === "connection") {
        mocks.createDatabase.mockImplementationOnce(() => {
          throw new Error("synthetic connection failure");
        });
      } else {
        mocks.loadCompanyDataUsePolicies.mockRejectedValueOnce(
          new Error("synthetic read failure"),
        );
      }
      await expect(loadCompanyDataUsePolicyData(identity)).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.close).toHaveBeenCalledTimes(failure === "read" ? 1 : 0);
    },
  );

  it("preserves the authentication redirect", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(loadCompanyDataUsePolicyData(identity)).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("does not let a failing close hide the loaded history", async () => {
    mocks.loadCompanyDataUsePolicies.mockResolvedValue({
      outcome: "loaded",
      snapshot: {
        companyLockVersion: "0",
        currentPolicyId: null,
        policies: [],
      },
    });
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(loadCompanyDataUsePolicyData(identity)).resolves.toMatchObject(
      { status: "ready" },
    );
  });
});
