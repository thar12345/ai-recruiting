// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAutonomousSourcingPolicy: vi.fn(),
  loadAutonomousSourcingWeekRule: vi.fn(),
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

import { loadAutonomousSourcingPolicyData } from "./autonomous-sourcing-policy-data";
import {
  currentPolicyFixture,
  policyWeekTimeZone,
  seedPolicyFixture,
} from "./autonomous-sourcing-policy-test-fixtures";
import { toAutonomousSourcingPolicyView } from "./autonomous-sourcing-policy-view-model";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000102",
  id: "00000000-0000-4000-8000-000000000101",
};

describe("loadAutonomousSourcingPolicyData", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.loadWebServerConfig.mockReturnValue({
      databaseUrl: "postgresql://synthetic-only",
    });
    mocks.createDatabase.mockReturnValue({
      close: mocks.close,
      loadAutonomousSourcingPolicy: mocks.loadAutonomousSourcingPolicy,
      loadAutonomousSourcingWeekRule: mocks.loadAutonomousSourcingWeekRule,
    });
    mocks.loadAutonomousSourcingWeekRule.mockResolvedValue({
      outcome: "loaded",
      timeZone: policyWeekTimeZone,
    });
    mocks.close.mockResolvedValue(undefined);
  });

  it("reads the settings as the authenticated Member and projects them", async () => {
    const policy = currentPolicyFixture();
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "loaded",
      policy,
    });

    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "ready",
      view: toAutonomousSourcingPolicyView(policy, policyWeekTimeZone),
    });
    expect(mocks.loadAutonomousSourcingPolicy).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(
      mocks.loadAutonomousSourcingWeekRule,
    ).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("carries the time zone the approval week runs on", async () => {
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "loaded",
      policy: currentPolicyFixture(),
    });
    mocks.loadAutonomousSourcingWeekRule.mockResolvedValue({
      outcome: "loaded",
      timeZone: "Pacific/Auckland",
    });

    await expect(loadAutonomousSourcingPolicyData()).resolves.toMatchObject({
      status: "ready",
      view: { weekTimeZone: "Pacific/Auckland" },
    });
  });

  it("reports the week rule refused or thrown as unavailable, never the settings without their week", async () => {
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "loaded",
      policy: currentPolicyFixture(),
    });
    mocks.loadAutonomousSourcingWeekRule.mockResolvedValueOnce({
      outcome: "actor_forbidden",
    });
    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "unavailable",
    });
    mocks.loadAutonomousSourcingWeekRule.mockRejectedValueOnce(
      new Error("down"),
    );
    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("projects the seeded version as the default settings", async () => {
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "loaded",
      policy: seedPolicyFixture(),
    });

    await expect(loadAutonomousSourcingPolicyData()).resolves.toMatchObject({
      status: "ready",
      view: { isDefault: true, reason: null, versionNumber: 1 },
    });
  });

  it("reports a refused Member as unavailable, never as default values", async () => {
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "actor_forbidden",
    });

    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a thrown read as unavailable and still closes", async () => {
    mocks.loadAutonomousSourcingPolicy.mockRejectedValue(new Error("down"));
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));

    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("reports a policy the page cannot show as unavailable", async () => {
    const policy = currentPolicyFixture();
    const settings: Record<string, number> = { ...policy.settings };
    delete settings.cycle_cap_micro_usd;
    mocks.loadAutonomousSourcingPolicy.mockResolvedValue({
      outcome: "loaded",
      policy: { ...policy, settings },
    });

    await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
      status: "unavailable",
    });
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

      await expect(loadAutonomousSourcingPolicyData()).resolves.toEqual({
        status: "unavailable",
      });
      expect(mocks.loadAutonomousSourcingPolicy).not.toHaveBeenCalled();
    },
  );

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));

    await expect(loadAutonomousSourcingPolicyData()).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });
});
