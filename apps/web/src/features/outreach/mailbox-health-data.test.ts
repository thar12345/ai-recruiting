// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  create: vi.fn(),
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
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.member,
}));

import { loadRoleMailboxHealthData } from "./mailbox-health-data";

describe("Role mailbox health loader", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.create.mockReturnValue({ close: mocks.close });
    mocks.close.mockResolvedValue(undefined);
    mocks.member.mockResolvedValue({ id: "member", authUserId: "auth" });
  });
  it("serializes the database evidence clock", async () => {
    mocks.load.mockResolvedValue({
      kind: "available",
      generatedAt: new Date("2026-09-10T12:00:00Z"),
      operatorAttentionCount: 0,
      today: { kind: "unknown" },
      mailboxes: [
        {
          roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
          sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          email: "sender@example.test",
          today: { kind: "unknown" },
          sevenDay: { kind: "unknown" },
          allTime: { kind: "unknown" },
          complaints: {
            kind: "unavailable",
            reason: "capability_unavailable",
          },
          halt: { kind: "none" },
          waitingCandidateCount: 0,
          bounceRateThreshold: 0.02,
          complaintRateThreshold: 0.001,
          minimumWindowSends: 50,
        },
      ],
    });
    await expect(
      loadRoleMailboxHealthData("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    ).resolves.toMatchObject({
      generatedAt: "2026-09-10T12:00:00.000Z",
      mailboxes: [
        {
          complaintRateThreshold: 0.001,
          sendingInboxId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
        },
      ],
      roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    });
  });
  it("isolates an unreadable block", async () => {
    mocks.load.mockRejectedValue(new Error("offline"));
    await expect(
      loadRoleMailboxHealthData("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    ).resolves.toEqual({ kind: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("refuses an invalid Role before opening the database", async () => {
    await expect(loadRoleMailboxHealthData("role")).resolves.toEqual({
      kind: "unavailable",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
