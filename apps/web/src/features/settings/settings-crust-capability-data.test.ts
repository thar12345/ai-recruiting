// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireActiveMember: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import { loadSettingsCrustCapabilityData } from "./settings-crust-capability-data";

const actor = Object.freeze({
  authUserId: "00000000-0000-4000-8000-000000000001",
  id: "00000000-0000-4000-8000-000000000002",
});

const summary = Object.freeze({
  provider: "crust" as const,
  global: Object.freeze({
    status: "available" as const,
    observedAt: "2026-09-07T12:00:00.000Z",
    creditsRemaining: 350,
    tokenLimitRpm: null,
  }),
  capabilities: Object.freeze({
    search: Object.freeze({
      status: "available" as const,
      effectiveRateLimitRpm: 30,
    }),
    profileEnrich: Object.freeze({
      status: "available" as const,
      effectiveRateLimitRpm: 15,
    }),
    contactEnrichment: Object.freeze({
      status: "denied" as const,
      effectiveRateLimitRpm: null,
    }),
  }),
});

describe("Settings Crust capability data", () => {
  beforeEach(() => mocks.requireActiveMember.mockResolvedValue(actor));

  it("authorizes before opening its isolated handle and closes after reading", async () => {
    const load = vi.fn().mockResolvedValue(summary);
    const close = vi.fn().mockResolvedValue(undefined);
    const factory = vi.fn(() => ({ loadCrustCapabilitySummary: load, close }));

    await expect(
      loadSettingsCrustCapabilityData(factory),
    ).resolves.toStrictEqual(summary);
    expect(mocks.requireActiveMember.mock.invocationCallOrder[0]).toBeLessThan(
      factory.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(load).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("does not open a handle when active-Member admission redirects", async () => {
    const refusal = new Error("synthetic-auth-redirect");
    mocks.requireActiveMember.mockRejectedValueOnce(refusal);
    const factory = vi.fn();

    await expect(loadSettingsCrustCapabilityData(factory)).rejects.toBe(
      refusal,
    );
    expect(factory).not.toHaveBeenCalled();
  });

  it.each(["null", "throw", "factory"] as const)(
    "returns explicit unavailable capability rows when the %s path fails",
    async (failure) => {
      const close = vi.fn().mockResolvedValue(undefined);
      const factory =
        failure === "factory"
          ? () => {
              throw new Error("synthetic-factory-failure");
            }
          : () => ({
              loadCrustCapabilitySummary:
                failure === "throw"
                  ? vi.fn().mockRejectedValue(new Error("synthetic-db-failure"))
                  : vi.fn().mockResolvedValue(null),
              close,
            });

      await expect(loadSettingsCrustCapabilityData(factory)).resolves.toEqual({
        provider: "crust",
        global: {
          status: "unavailable",
          observedAt: null,
          creditsRemaining: null,
          tokenLimitRpm: null,
        },
        capabilities: {
          search: { status: "unavailable", effectiveRateLimitRpm: null },
          profileEnrich: {
            status: "unavailable",
            effectiveRateLimitRpm: null,
          },
          contactEnrichment: {
            status: "unavailable",
            effectiveRateLimitRpm: null,
          },
        },
      });
      if (failure !== "factory") expect(close).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps a successful read when cleanup fails", async () => {
    await expect(
      loadSettingsCrustCapabilityData(() => ({
        loadCrustCapabilitySummary: vi.fn().mockResolvedValue(summary),
        close: vi.fn().mockRejectedValue(new Error("synthetic-close-failure")),
      })),
    ).resolves.toStrictEqual(summary);
  });
});
