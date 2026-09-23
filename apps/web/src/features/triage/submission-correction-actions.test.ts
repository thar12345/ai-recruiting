// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  member: vi.fn(),
  create: vi.fn(),
  correct: vi.fn(),
  close: vi.fn(),
  refresh: vi.fn(),
  revalidate: vi.fn(),
  log: vi.fn(),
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
vi.mock("@/observability", () => ({ webLogger: { error: mocks.log } }));
vi.mock("./triage-runtime-availability.server", () => ({
  triageInboxEnabled: () => true,
}));

import { recordSubmissionDecisionCorrectionAction } from "./submission-correction-actions";

const id = "00000000-0000-4000-8000-000000000001";
const input = {
  submissionId: id,
  decision: "approve" as const,
  noteText: "Warp changed its mind.",
  expectedLockVersion: 4,
  idempotencyKey: id,
};

describe("submission decision correction action", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.member.mockResolvedValue({ id, authUserId: id });
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockReturnValue({
      recordSubmissionDecisionCorrection: mocks.correct,
      close: mocks.close,
    });
  });

  it("keeps disabled and empty-note requests away from the database", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await recordSubmissionDecisionCorrectionAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    mocks.enabled.mockReturnValue(true);
    expect(
      await recordSubmissionDecisionCorrectionAction({
        ...input,
        noteText: " ",
      }),
    ).toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("records an exact-version correction with the guarded actor and refreshes", async () => {
    mocks.correct.mockResolvedValue({ outcome: "recorded" });
    expect(await recordSubmissionDecisionCorrectionAction(input)).toEqual({
      status: "success",
    });
    expect(mocks.correct).toHaveBeenCalledWith(
      expect.objectContaining({
        ...input,
        actorAuthUserId: id,
        actorMemberId: id,
        correlationId: expect.any(String),
      }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("accepts correction to Pass before intro and preserves the after-intro refusal", async () => {
    mocks.correct
      .mockResolvedValueOnce({ outcome: "recorded" })
      .mockResolvedValueOnce({ outcome: "correction_not_supported" });
    const pass = { ...input, decision: "pass" };
    expect(await recordSubmissionDecisionCorrectionAction(pass)).toEqual({
      status: "success",
    });
    expect(mocks.correct).toHaveBeenCalledWith(
      expect.objectContaining({ decision: "pass" }),
    );
    expect(await recordSubmissionDecisionCorrectionAction(pass)).toEqual({
      status: "error",
      code: "correction_not_supported",
    });
  });

  it("exposes a stale lock without retrying the write", async () => {
    mocks.correct.mockResolvedValue({ outcome: "conflict" });
    expect(await recordSubmissionDecisionCorrectionAction(input)).toEqual({
      status: "conflict",
    });
    expect(mocks.correct).toHaveBeenCalledOnce();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});
