// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  workspace: vi.fn(),
  create: vi.fn(),
  load: vi.fn(),
  executions: vi.fn(),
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
    loadLinkedInControlExecutions: mocks.executions,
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
  mocks.executions.mockResolvedValue({
    outcome: "loaded",
    reviewFingerprint: "sha256:review",
    pendingPauseIntentCount: 1,
    summarizedStops: {
      observedPaused: 2,
      observedInactive: 1,
      noRemoteResource: 0,
    },
    executions: [
      {
        executionId: "00000000-0000-4000-8000-000000000301",
        operation: "stop_lead",
        stageId: "00000000-0000-4000-8000-000000000201",
        enrollmentId: "00000000-0000-4000-8000-000000000202",
        state: "claimed",
        unknownReason: null,
        operatorReason: null,
        possibleDispatchAt: "2026-11-22T10:00:00.000Z",
        acknowledgedAt: "2026-11-22T10:00:01.000Z",
        observedAt: null,
        quiescence: "unproven",
        revision: 3,
      },
    ],
  });
});
it("loads trusted role scope and serializes only control-state facts", async () => {
  expect(await loadLinkedInControlData(roleId)).toEqual({
    status: "ready",
    view: {
      generation: 3,
      enabled: true,
      pauseKind: null,
      pausedAt: null,
      executions: {
        status: "ready",
        reviewFingerprint: "sha256:review",
        pendingPauseIntentCount: 1,
        summarizedStops: {
          observedPaused: 2,
          observedInactive: 1,
          noRemoteResource: 0,
        },
        items: [
          {
            executionId: "00000000-0000-4000-8000-000000000301",
            operation: "stop_lead",
            stageId: "00000000-0000-4000-8000-000000000201",
            enrollmentId: "00000000-0000-4000-8000-000000000202",
            progress: "retrying",
            unknownReason: null,
            operatorReason: null,
          },
        ],
      },
    },
  });
  for (const read of [mocks.load, mocks.executions])
    expect(read).toHaveBeenCalledWith(
      { actorMemberId: "member", actorAuthUserId: "auth" },
      { companyId: "company", roleId },
    );
});
it.each([
  [
    "refused",
    () => mocks.executions.mockResolvedValue({ outcome: "incomplete" }),
  ],
  [
    "failed",
    () => mocks.executions.mockRejectedValue(new Error("private detail")),
  ],
])(
  "keeps local control state when the HeyReach read is %s",
  async (_label, arrange) => {
    arrange();
    expect(await loadLinkedInControlData(roleId)).toMatchObject({
      status: "ready",
      view: { generation: 3, executions: { status: "unavailable" } },
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  },
);
it("rejects malformed role before scoped reads", async () => {
  expect(await loadLinkedInControlData("bad")).toEqual({ status: "not_found" });
  expect(mocks.workspace).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});
it("does not read HeyReach state when local state is refused", async () => {
  mocks.load.mockResolvedValue({ outcome: "not_found" });
  expect(await loadLinkedInControlData(roleId)).toEqual({
    status: "not_found",
  });
  expect(mocks.executions).not.toHaveBeenCalled();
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
