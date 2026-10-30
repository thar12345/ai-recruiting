import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireActiveMember: vi.fn(),
  createDatabase: vi.fn(),
  close: vi.fn(),
  load: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgres://test" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
import { loadCampaignSendingStateData } from "./campaign-sending-state-data";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
describe("campaign Sending state DAL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActiveMember.mockResolvedValue({
      id: id(1),
      authUserId: id(2),
    });
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue({
      loadCampaignSendingState: mocks.load,
      close: mocks.close,
    });
  });
  it("loads an exact Role through the active pair and closes", async () => {
    mocks.load.mockResolvedValue({
      kind: "available",
      value: {
        roleId: id(3),
        campaignId: null,
        campaignStatus: null,
        currentVersionId: null,
        launchedVersionId: null,
        observedAt: "2026-09-10T12:00:00.000Z",
        sendingApprovalRecorded: true,
        providerCampaigns: [],
      },
    });
    await expect(loadCampaignSendingStateData(id(3))).resolves.toMatchObject({
      status: "ready",
      view: { aggregateState: "not_launched" },
    });
    expect(mocks.load).toHaveBeenCalledWith({
      actorMemberId: id(1),
      actorAuthUserId: id(2),
      roleId: id(3),
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it.each([
    ["not_found", "not_found"],
    ["unavailable", "unavailable"],
  ] as const)(
    "retains %s independently of legacy setup",
    async (kind, status) => {
      mocks.load.mockResolvedValue({ kind });
      await expect(loadCampaignSendingStateData(id(3))).resolves.toEqual({
        status,
      });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
  it("fails closed and closes when the progress read fails", async () => {
    mocks.load.mockRejectedValue(new Error("private"));
    await expect(loadCampaignSendingStateData(id(3))).resolves.toEqual({
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
