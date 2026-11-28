// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  workspace: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
  close: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.actor,
}));
vi.mock("@/features/roles/role-workspace-data", () => ({
  loadRoleWorkspaceData: mocks.workspace,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
import { loadLinkedInControlData } from "./linkedin-control-data";
const roleId = "00000000-0000-4000-8000-000000000101";
beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: "member", authUserId: "auth" });
  mocks.workspace.mockResolvedValue({
    status: "ready",
    view: { companyId: "company" },
  });
  mocks.create.mockReturnValue({
    loadLinkedInControlState: mocks.load,
    close: mocks.close,
  });
  mocks.close.mockResolvedValue(undefined);
  mocks.load.mockResolvedValue({
    outcome: "loaded",
    generation: 3,
    enabled: true,
    pauseKind: null,
    pausedAt: null,
    enrollments: [{ enrollmentId: "not serialized", status: "active" }],
  });
});
it("loads trusted role scope and serializes only control-state facts", async () => {
  expect(await loadLinkedInControlData(roleId)).toEqual({
    status: "ready",
    view: { generation: 3, enabled: true, pauseKind: null, pausedAt: null },
  });
  expect(mocks.load).toHaveBeenCalledWith(
    { actorMemberId: "member", actorAuthUserId: "auth" },
    { companyId: "company", roleId },
  );
});
it("rejects malformed role before scoped reads", async () => {
  expect(await loadLinkedInControlData("bad")).toEqual({ status: "not_found" });
  expect(mocks.workspace).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
it.each(["incomplete", "actor_forbidden", "future_outcome"])(
  "keeps %s state unavailable",
  async (outcome) => {
    mocks.load.mockResolvedValue({ outcome });
    expect(await loadLinkedInControlData(roleId)).toEqual({
      status: "unavailable",
    });
  },
);
it("keeps SQL failure unavailable and closes connection", async () => {
  mocks.load.mockRejectedValue(new Error("private detail"));
  expect(await loadLinkedInControlData(roleId)).toEqual({
    status: "unavailable",
  });
  expect(mocks.close).toHaveBeenCalledOnce();
});
it("propagates the Member redirect", async () => {
  const redirect = new Error("redirect");
  mocks.actor.mockRejectedValue(redirect);
  await expect(loadLinkedInControlData(roleId)).rejects.toBe(redirect);
});
