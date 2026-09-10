// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  load: vi.fn(),
  member: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadSettingsSendingHealth: mocks.load,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.member,
}));

import { loadSettingsSendingHealthData } from "./settings-sending-health-data";

describe("Settings sending health loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createDatabase.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.member.mockResolvedValue({ id: "member", authUserId: "auth" });
  });
  it("serializes evidence clocks for the client boundary", async () => {
    mocks.load.mockResolvedValue({
      kind: "available",
      generatedAt: new Date("2026-09-10T12:00:00Z"),
      operatorAttentionCount: 0,
      today: { kind: "unknown" },
      mailboxes: [
        {
          halt: {
            kind: "halted",
            haltedAt: new Date("2026-09-10T11:00:00Z"),
            reason: "bounce_rate",
            rate: 0.03,
            windowSent: 60,
          },
        },
      ],
    });
    await expect(loadSettingsSendingHealthData()).resolves.toMatchObject({
      generatedAt: "2026-09-10T12:00:00.000Z",
      mailboxes: [{ halt: { haltedAt: "2026-09-10T11:00:00.000Z" } }],
    });
  });
  it("isolates a failed health read", async () => {
    mocks.load.mockRejectedValue(new Error("offline"));
    await expect(loadSettingsSendingHealthData()).resolves.toEqual({
      kind: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
