// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  member: vi.fn(),
  create: vi.fn(),
  dismiss: vi.fn(),
  restore: vi.fn(),
  close: vi.fn(),
  refresh: vi.fn(),
  revalidate: vi.fn(),
  count: vi.fn(),
  load: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidate,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.enabled,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.member,
}));
import { dismissTaskAction, restoreTaskAction } from "./tasks-actions";
import { loadTasksPageData, loadTasksBadgeData } from "./tasks-data";
const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const input = { taskId: id, idempotencyKey: id };
describe("Tasks protected boundary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.member.mockResolvedValue({ id, authUserId: authId });
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockReturnValue({
      dismissOperatorTask: mocks.dismiss,
      restoreOperatorTask: mocks.restore,
      countOpenOperatorTasks: mocks.count,
      loadOperatorTasks: mocks.load,
      close: mocks.close,
    });
  });
  it("keeps every read and mutation closed when disabled", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await dismissTaskAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(await restoreTaskAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
    expect(await loadTasksBadgeData()).toBeNull();
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("does not swallow an authorization redirect or trust browser actor fields", async () => {
    const redirect = new Error("synthetic redirect");
    mocks.member.mockRejectedValueOnce(redirect);
    await expect(dismissTaskAction(input)).rejects.toBe(redirect);
    expect(await restoreTaskAction({ ...input, actorMemberId: id })).toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each(["dismissed", "replayed"])(
    "refreshes only after a committed %s",
    async (outcome) => {
      mocks.dismiss.mockResolvedValue({ outcome, taskId: id });
      expect(await dismissTaskAction(input)).toEqual({ status: "success" });
      expect(mocks.dismiss).toHaveBeenCalledWith({
        ...input,
        actorMemberId: id,
        actorAuthUserId: authId,
        correlationId: expect.any(String),
      });
      expect(mocks.revalidate).toHaveBeenCalledWith("/tasks");
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );
  it("restores through the same actor pair and never invents success for completed work", async () => {
    mocks.restore
      .mockResolvedValueOnce({ outcome: "restored", taskId: id })
      .mockResolvedValueOnce({ outcome: "work_completed" });
    expect(await restoreTaskAction(input)).toEqual({ status: "success" });
    expect(await restoreTaskAction(input)).toEqual({
      status: "error",
      code: "work_completed",
    });
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.restore).toHaveBeenCalledWith({
      ...input,
      actorMemberId: id,
      actorAuthUserId: authId,
      correlationId: expect.any(String),
    });
  });
  it("contains sensitive database failures and closes the handle", async () => {
    mocks.dismiss.mockRejectedValue(new Error("private synthetic detail"));
    expect(await dismissTaskAction(input)).toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
  it("loads only the guarded scoped projection and distinguishes unavailable from empty", async () => {
    mocks.load
      .mockResolvedValueOnce({
        outcome: "loaded",
        schemaVersion: 1,
        generatedAt: "2026-09-23T12:00:00Z",
        rows: [],
        truncated: false,
      })
      .mockResolvedValueOnce({ outcome: "actor_forbidden" });
    expect(await loadTasksPageData()).toEqual({
      status: "ready",
      generatedAt: "2026-09-23T12:00:00Z",
      rows: [],
      truncated: false,
      sources: { slack: "ready", linkedin: "closed" },
    });
    expect(mocks.load).toHaveBeenCalledWith({
      actorMemberId: id,
      actorAuthUserId: authId,
      limit: 100,
    });
    expect(await loadTasksPageData()).toEqual({ status: "unavailable" });
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });
  it("hides zero, forbidden and failed badge reads, and retains a positive count", async () => {
    mocks.count
      .mockResolvedValueOnce({ outcome: "loaded", count: 3 })
      .mockResolvedValueOnce({ outcome: "loaded", count: 0 })
      .mockResolvedValueOnce({ outcome: "actor_forbidden" })
      .mockRejectedValueOnce(new Error("synthetic"));
    expect(await loadTasksBadgeData()).toBe(3);
    expect(mocks.count).toHaveBeenCalledWith({
      actorMemberId: id,
      actorAuthUserId: authId,
    });
    expect(await loadTasksBadgeData()).toBeNull();
    expect(await loadTasksBadgeData()).toBeNull();
    expect(await loadTasksBadgeData()).toBeNull();
    expect(mocks.close).toHaveBeenCalledTimes(4);
  });
});
