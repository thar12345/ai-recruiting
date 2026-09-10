// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  resumeEnrollment: vi.fn(),
  stopEnrollment: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  resumeEnrollmentAction,
  stopEnrollmentAction,
} from "./member-sending-control-actions";
import {
  idleResumeEnrollmentActionState,
  idleStopEnrollmentActionState,
} from "./member-sending-control-state";

const roleId = "10000000-0000-4000-8000-000000000001";
const enrollmentId = "20000000-0000-4000-8000-000000000001";
const transitionId = "30000000-0000-4000-8000-000000000001";
const actor = {
  authUserId: "40000000-0000-4000-8000-000000000001",
  id: "50000000-0000-4000-8000-000000000001",
};

function form(): FormData {
  const value = new FormData();
  value.set("roleId", roleId);
  value.set("enrollmentId", enrollmentId);
  return value;
}

describe("Sending Member control actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.close.mockResolvedValue(undefined);
    mocks.stopEnrollment.mockResolvedValue({
      outcome: "stop_requested",
      enrollmentId,
      transitionId,
    });
    mocks.resumeEnrollment.mockResolvedValue({
      outcome: "resume_requested",
      enrollmentId,
      transitionId,
    });
  });

  it.each([
    [
      "Stop",
      stopEnrollmentAction,
      idleStopEnrollmentActionState,
      "stopEnrollment",
    ],
    [
      "Resume",
      resumeEnrollmentAction,
      idleResumeEnrollmentActionState,
      "resumeEnrollment",
    ],
  ] as const)(
    "%s authenticates, mints correlation, issues one command, closes and refreshes",
    async (_label, action, initial, method) => {
      const posted = form();
      posted.set("$ACTION_ID_synthetic", "ignored");
      await expect(action(initial as never, posted)).resolves.toEqual({
        status: "success",
        enrollmentId,
        transitionId,
      });
      expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
      expect(mocks[method]).toHaveBeenCalledExactlyOnceWith({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        roleId,
        enrollmentId,
        correlationId: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
        ),
      });
      expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
        `/roles/${roleId}/outreach`,
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("binds a crafted Role route identity to the protected enrollment command", async () => {
    const craftedRoleId = "10000000-0000-4000-8000-000000000099";
    const posted = form();
    posted.set("roleId", craftedRoleId);
    mocks.stopEnrollment.mockResolvedValue({ outcome: "not_found" });

    await expect(
      stopEnrollmentAction(idleStopEnrollmentActionState, posted),
    ).resolves.toEqual({ status: "error", code: "not_found" });
    expect(mocks.stopEnrollment).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId: craftedRoleId,
      enrollmentId,
      correlationId: expect.any(String),
    });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["extra", "duplicate", "invalid_uuid", "file"])(
    "refuses %s input before opening the database",
    async (kind) => {
      const posted = form();
      if (kind === "extra") posted.set("correlationId", transitionId);
      if (kind === "duplicate") posted.append("enrollmentId", enrollmentId);
      if (kind === "invalid_uuid") posted.set("roleId", "../another-role");
      if (kind === "file") posted.set("enrollmentId", new Blob([enrollmentId]));
      await expect(
        stopEnrollmentAction(idleStopEnrollmentActionState, posted),
      ).resolves.toEqual({ status: "error", code: "invalid_request" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.stopEnrollment).not.toHaveBeenCalled();
    },
  );

  it("lets the auth guard refuse before validation or database work", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("guard redirect"));
    await expect(
      stopEnrollmentAction(idleStopEnrollmentActionState, form()),
    ).rejects.toThrow("guard redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each(["not_stoppable", "not_found", "unavailable"] as const)(
    "preserves the Stop refusal %s without refreshing",
    async (outcome) => {
      mocks.stopEnrollment.mockResolvedValue({ outcome });
      await expect(
        stopEnrollmentAction(idleStopEnrollmentActionState, form()),
      ).resolves.toEqual({ status: "error", code: outcome });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it.each([
    "mailbox_not_releasable",
    "held",
    "not_paused",
    "not_found",
    "unavailable",
  ] as const)("preserves the Resume refusal %s", async (outcome) => {
    mocks.resumeEnrollment.mockResolvedValue({ outcome });
    await expect(
      resumeEnrollmentAction(idleResumeEnrollmentActionState, form()),
    ).resolves.toEqual({ status: "error", code: outcome });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("fails closed and redacts thrown database details", async () => {
    mocks.resumeEnrollment.mockRejectedValue(new Error("private SQL detail"));
    await expect(
      resumeEnrollmentAction(idleResumeEnrollmentActionState, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("closes finally and keeps an accepted result if close or refresh fails", async () => {
    mocks.close.mockRejectedValue(new Error("private close detail"));
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("cache unavailable");
    });
    await expect(
      stopEnrollmentAction(idleStopEnrollmentActionState, form()),
    ).resolves.toEqual({ status: "success", enrollmentId, transitionId });
    expect(mocks.revalidatePath).toHaveBeenCalledOnce();
  });
});
