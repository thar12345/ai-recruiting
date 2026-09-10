// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  campaignReleaseRuntimeAvailable: true,
  close: vi.fn(),
  createDatabase: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  resumeMailboxSends: vi.fn(),
}));
vi.mock("./campaign-runtime-availability", () => ({
  get campaignReleaseRuntimeAvailable() {
    return mocks.campaignReleaseRuntimeAvailable;
  },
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

import { idleResumeMailboxSendsActionState } from "./resume-mailbox-sends-action-state";
import { resumeMailboxSendsAction } from "./resume-mailbox-sends-actions";

const roleId = "10000000-0000-4000-8000-000000000001";
const inboxId = "20000000-0000-4000-8000-000000000001";
const actor = {
  authUserId: "40000000-0000-4000-8000-000000000001",
  id: "50000000-0000-4000-8000-000000000001",
};
function form() {
  const data = new FormData();
  data.set("roleId", roleId);
  data.set("sendingInboxId", inboxId);
  return data;
}

describe("resumeMailboxSendsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.campaignReleaseRuntimeAvailable = true;
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.createDatabase.mockReturnValue(mocks);
    mocks.close.mockResolvedValue(undefined);
    mocks.resumeMailboxSends.mockResolvedValue({
      outcome: "resume_requested",
      sendingInboxId: inboxId,
      transitionId: null,
      resumeTransitionCount: 0,
      waitingCandidateCount: 2,
    });
  });

  it("authenticates, mints the correlation, issues one command, closes and refreshes", async () => {
    await expect(
      resumeMailboxSendsAction(idleResumeMailboxSendsActionState, form()),
    ).resolves.toEqual({ status: "success", sendingInboxId: inboxId });
    expect(mocks.resumeMailboxSends).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      sendingInboxId: inboxId,
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.revalidatePath).toHaveBeenCalledExactlyOnceWith(
      `/roles/${roleId}/outreach`,
    );
  });

  it.each(["not_halted", "not_found", "unavailable"] as const)(
    "preserves the %s refusal without refreshing",
    async (outcome) => {
      mocks.resumeMailboxSends.mockResolvedValue({ outcome });
      await expect(
        resumeMailboxSendsAction(idleResumeMailboxSendsActionState, form()),
      ).resolves.toEqual({ status: "error", code: outcome });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("refuses malformed input before opening a database", async () => {
    const data = form();
    data.append("sendingInboxId", inboxId);
    await expect(
      resumeMailboxSendsAction(idleResumeMailboxSendsActionState, data),
    ).resolves.toEqual({ status: "error", code: "invalid_request" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("fails closed before opening a database while campaign release is unavailable", async () => {
    mocks.campaignReleaseRuntimeAvailable = false;
    await expect(
      resumeMailboxSendsAction(idleResumeMailboxSendsActionState, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.resumeMailboxSends).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("lets authentication refusal escape without database work", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("guard redirect"));
    await expect(
      resumeMailboxSendsAction(idleResumeMailboxSendsActionState, form()),
    ).rejects.toThrow("guard redirect");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("redacts database failures and closes finally", async () => {
    mocks.resumeMailboxSends.mockRejectedValue(new Error("private SQL"));
    await expect(
      resumeMailboxSendsAction(idleResumeMailboxSendsActionState, form()),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
