// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enabled: vi.fn(),
  member: vi.fn(),
  create: vi.fn(),
  withdraw: vi.fn(),
  retry: vi.fn(),
  close: vi.fn(),
  wake: vi.fn(),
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
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: mocks.wake,
}));
vi.mock("@/observability", () => ({ webLogger: { error: mocks.log } }));
vi.mock("./triage-runtime-availability.server", () => ({
  triageInboxEnabled: () => true,
}));

import {
  retrySubmissionDeliveryAction,
  withdrawSubmissionAction,
} from "./submission-delivery-actions";

const id = "00000000-0000-4000-8000-000000000001";
const input = { submissionId: id, idempotencyKey: id };
describe("Member submission delivery actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.enabled.mockReturnValue(true);
    mocks.member.mockResolvedValue({ id, authUserId: id });
    mocks.close.mockResolvedValue(undefined);
    mocks.create.mockReturnValue({
      withdrawSubmission: mocks.withdraw,
      retrySubmissionDelivery: mocks.retry,
      close: mocks.close,
    });
  });
  it("keeps gate-off and malformed requests away from the command", async () => {
    mocks.enabled.mockReturnValue(false);
    expect(await retrySubmissionDeliveryAction(input)).toEqual({
      status: "error",
      code: "not_enabled",
    });
    expect(mocks.create).not.toHaveBeenCalled();
    mocks.enabled.mockReturnValue(true);
    expect(
      await withdrawSubmissionAction({ ...input, expectedLockVersion: -1 }),
    ).toEqual({ status: "error", code: "invalid" });
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it("uses the guarded actor and exact version, then wakes only a committed update", async () => {
    mocks.withdraw.mockResolvedValue({
      outcome: "withdrawn",
      lockVersion: 3,
      outboxEventId: id,
      wasReplayed: false,
    });
    expect(
      await withdrawSubmissionAction({ ...input, expectedLockVersion: 2 }),
    ).toEqual({ status: "success" });
    expect(mocks.withdraw).toHaveBeenCalledWith(
      expect.objectContaining({
        ...input,
        expectedLockVersion: 2,
        actorMemberId: id,
        actorAuthUserId: id,
      }),
    );
    expect(mocks.wake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: id }),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.close).toHaveBeenCalledOnce();
  });
  it("does not invent an update event for an unposted withdrawal", async () => {
    mocks.withdraw.mockResolvedValue({
      outcome: "withdrawn",
      lockVersion: 3,
      outboxEventId: null,
      wasReplayed: false,
    });
    await withdrawSubmissionAction({ ...input, expectedLockVersion: 2 });
    expect(mocks.wake).not.toHaveBeenCalled();
  });
  it("preserves stale-version conflicts and does not wake refused work", async () => {
    mocks.withdraw.mockResolvedValue({ outcome: "conflict", lockVersion: 4 });
    expect(
      await withdrawSubmissionAction({ ...input, expectedLockVersion: 2 }),
    ).toEqual({ status: "conflict" });
    expect(mocks.wake).not.toHaveBeenCalled();
  });
  it("returns the channel's refusal reason and requeues only a successful retry", async () => {
    mocks.retry
      .mockResolvedValueOnce({
        outcome: "channel_unhealthy",
        refusalReason: "bot_removed",
      })
      .mockResolvedValueOnce({
        outcome: "requested",
        outboxEventId: id,
        wasReplayed: true,
      });
    expect(await retrySubmissionDeliveryAction(input)).toEqual({
      status: "error",
      code: "channel_unhealthy",
      reason: "bot_removed",
    });
    expect(mocks.wake).not.toHaveBeenCalled();
    expect(await retrySubmissionDeliveryAction(input)).toEqual({
      status: "success",
    });
    expect(mocks.wake).toHaveBeenCalledOnce();
  });
  it("returns a safe failure and closes the handle after a database exception", async () => {
    mocks.retry.mockRejectedValueOnce(
      new Error("private data must not reach the result"),
    );
    expect(await retrySubmissionDeliveryAction(input)).toEqual({
      status: "error",
      code: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.wake).not.toHaveBeenCalled();
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("private data");
  });
});
