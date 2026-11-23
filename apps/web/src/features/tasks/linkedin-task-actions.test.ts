// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  slackEnabled: vi.fn(),
  member: vi.fn(),
  create: vi.fn(),
  dismiss: vi.fn(),
  restore: vi.fn(),
  slackDismiss: vi.fn(),
  close: vi.fn(),
  refresh: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.config,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.create }));
vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidate,
}));
vi.mock("@/features/companies/company-slack-channel-data", () => ({
  slackClientApprovalEnabled: mocks.slackEnabled,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.member,
}));
import {
  dismissLinkedInTaskAction,
  restoreLinkedInTaskAction,
} from "./linkedin-task-actions";
import { linkedInTasksEnabled } from "./linkedin-tasks-runtime.server";
const id = "00000000-0000-4000-8000-000000000001";
const authId = "00000000-0000-4000-8000-000000000002";
const input = { taskId: id, idempotencyKey: id };
const configured = {
  databaseUrl: "postgresql://test-only",
  heyReachApiKey: "synthetic-key",
  heyReachWorkspaceId: "123",
};
describe("LinkedIn sender task actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.config.mockReturnValue(configured);
    mocks.slackEnabled.mockReturnValue(false);
    mocks.member.mockResolvedValue({ id, authUserId: authId });
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockReturnValue({
      dismissLinkedInSenderTask: mocks.dismiss,
      restoreLinkedInSenderTask: mocks.restore,
      dismissOperatorTask: mocks.slackDismiss,
      close: mocks.close,
    });
  });

  it("opens only with both HeyReach settings and closes on unreadable config", () => {
    expect(linkedInTasksEnabled()).toBe(true);
    mocks.config.mockReturnValue({ ...configured, heyReachApiKey: undefined });
    expect(linkedInTasksEnabled()).toBe(false);
    mocks.config.mockReturnValue({
      ...configured,
      heyReachWorkspaceId: undefined,
    });
    expect(linkedInTasksEnabled()).toBe(false);
    mocks.config.mockImplementation(() => {
      throw new Error("invalid environment");
    });
    expect(linkedInTasksEnabled()).toBe(false);
  });

  it("refuses before authentication or the database while the gate is closed", async () => {
    mocks.config.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    mocks.slackEnabled.mockReturnValue(true);
    expect(await dismissLinkedInTaskAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(await restoreLinkedInTaskAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(mocks.member).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not swallow an authorization redirect or trust posted actor fields", async () => {
    const redirect = new Error("synthetic redirect");
    mocks.member.mockRejectedValueOnce(redirect);
    await expect(dismissLinkedInTaskAction(input)).rejects.toBe(redirect);
    expect(
      await dismissLinkedInTaskAction({ ...input, actorMemberId: id }),
    ).toEqual({ status: "error", code: "invalid" });
    expect(
      await restoreLinkedInTaskAction({ ...input, taskId: "nope" }),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each(["dismissed", "replayed"])(
    "dismisses through the LinkedIn door only and refreshes after %s",
    async (outcome) => {
      mocks.dismiss.mockResolvedValue({ outcome, taskId: id });
      expect(await dismissLinkedInTaskAction(input)).toEqual({
        status: "success",
      });
      expect(mocks.dismiss).toHaveBeenCalledWith({
        ...input,
        actorMemberId: id,
        actorAuthUserId: authId,
        correlationId: expect.any(String),
      });
      expect(mocks.slackDismiss).not.toHaveBeenCalled();
      expect(mocks.revalidate).toHaveBeenCalledWith("/tasks");
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("keeps a stored change successful when revalidation fails", async () => {
    mocks.dismiss.mockResolvedValue({ outcome: "dismissed", taskId: id });
    mocks.revalidate.mockImplementation(() => {
      throw new Error("revalidation failed");
    });
    expect(await dismissLinkedInTaskAction(input)).toEqual({
      status: "success",
    });
  });

  it.each([
    ["not_found", "not_found"],
    ["not_open", "not_open"],
    ["idempotency_conflict", "idempotency_conflict"],
    ["actor_forbidden", "unavailable"],
  ] as const)("maps a dismiss %s refusal to %s", async (outcome, code) => {
    mocks.dismiss.mockResolvedValue({ outcome });
    expect(await dismissLinkedInTaskAction(input)).toEqual({
      status: "error",
      code,
    });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it.each(["not_dismissed", "restore_expired", "work_completed"] as const)(
    "never invents success for a %s restore",
    async (outcome) => {
      mocks.restore.mockResolvedValue({ outcome });
      expect(await restoreLinkedInTaskAction(input)).toEqual({
        status: "error",
        code: outcome,
      });
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it("contains database failures and closes the handle", async () => {
    mocks.restore.mockRejectedValue(new Error("private synthetic detail"));
    mocks.close.mockRejectedValue(new Error("close failed"));
    expect(await restoreLinkedInTaskAction(input)).toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
