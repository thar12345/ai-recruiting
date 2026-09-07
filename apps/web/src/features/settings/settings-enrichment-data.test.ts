// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireActiveMember: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
import { loadSettingsEnrichmentData } from "./settings-enrichment-data";

const actor = {
  authUserId: "00000000-0000-4000-8000-000000000001",
  id: "00000000-0000-4000-8000-000000000002",
};
const summary = {
  health: {
    provider: "crust" as const,
    status: "connected" as const,
    lastHealthCheckAt: "2026-09-07T12:00:00.000Z",
    lastErrorCode: null,
  },
  credits: { outcome: "available" as const, remaining: null },
  figures: { outcome: "unavailable" as const },
};

describe("prepared Settings Crust data seam", () => {
  beforeEach(() => mocks.requireActiveMember.mockResolvedValue(actor));
  it("requires admission before opening its isolated read handle, projects only safe fields and closes", async () => {
    const read = vi.fn().mockResolvedValue(summary);
    const close = vi.fn().mockResolvedValue(undefined);
    const factory = vi.fn(() => ({
      loadEnrichmentConnectionSummary: read,
      close,
    }));
    expect(await loadSettingsEnrichmentData(factory)).toEqual(summary);
    expect(mocks.requireActiveMember.mock.invocationCallOrder[0]).toBeLessThan(
      factory.mock.invocationCallOrder[0] ?? Infinity,
    );
    expect(read).toHaveBeenCalledWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("never opens a handle if active-Member admission redirects", async () => {
    const refusal = new Error("synthetic-auth-redirect");
    mocks.requireActiveMember.mockRejectedValueOnce(refusal);
    const factory = vi.fn();
    await expect(loadSettingsEnrichmentData(factory)).rejects.toBe(refusal);
    expect(factory).not.toHaveBeenCalled();
  });
  it("returns unavailable on a refused or failed read, with no fake empty figures", async () => {
    const read = vi
      .fn()
      .mockRejectedValue(new Error("synthetic-private-database-message"));
    const close = vi.fn().mockResolvedValue(undefined);
    expect(
      await loadSettingsEnrichmentData(() => ({
        loadEnrichmentConnectionSummary: read,
        close,
      })),
    ).toEqual({
      health: null,
      credits: { outcome: "unavailable" },
      figures: { outcome: "unavailable" },
    });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("retains successful query truth if handle cleanup fails", async () => {
    expect(
      await loadSettingsEnrichmentData(() => ({
        loadEnrichmentConnectionSummary: vi.fn().mockResolvedValue(summary),
        close: vi.fn().mockRejectedValue(new Error("synthetic-close-error")),
      })),
    ).toEqual(summary);
  });
  it("contains a factory failure without borrowing the Instantly or allowlist read", async () => {
    expect(
      await loadSettingsEnrichmentData(() => {
        throw new Error("synthetic-unavailable");
      }),
    ).toEqual({
      health: null,
      credits: { outcome: "unavailable" },
      figures: { outcome: "unavailable" },
    });
  });
});
