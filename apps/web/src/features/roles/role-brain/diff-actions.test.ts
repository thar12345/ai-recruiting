// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  applyRoleBrainDiff: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  decideRoleBrainDiff: vi.fn(),
  redirect: vi.fn(),
  requestRoleBrainDiff: vi.fn(),
  retryRoleBrainDiff: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleCommittedA2OutboxWake: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  applyRoleBrainDiff: mocks.applyRoleBrainDiff,
  decideRoleBrainDiff: mocks.decideRoleBrainDiff,
  requestRoleBrainDiff: mocks.requestRoleBrainDiff,
  retryRoleBrainDiff: mocks.retryRoleBrainDiff,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () => ({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedA2OutboxWake: mocks.scheduleCommittedA2OutboxWake,
}));

import {
  applyRoleBrainDiffAction,
  decideRoleBrainDiffAction,
  requestRoleBrainDiffAction,
  retryRoleBrainDiffAction,
} from "./diff-actions";
import { idleRoleBrainDiffActionState } from "./diff-action-state";

const ids = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
  changeSetId: "00000000-0000-4000-8000-000000000901",
  currentVersionId: "00000000-0000-4000-8000-000000000701",
  idempotencyKey: "00000000-0000-4000-8000-000000000801",
  outboxEventId: "00000000-0000-4000-8000-000000000802",
  proposalId: "00000000-0000-4000-8000-000000000902",
  roleId: "00000000-0000-4000-8000-000000000301",
  transcriptId: "00000000-0000-4000-8000-000000000601",
} as const;

const database = Object.freeze({ close: mocks.close });

describe("Role Brain weekly diff actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: ids.actorAuthUserId,
      id: ids.actorMemberId,
    });
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
  });

  it("queues an exact-version weekly comparison and wakes only its committed outbox row", async () => {
    mocks.requestRoleBrainDiff.mockResolvedValue({
      diff: {
        jobId: "00000000-0000-4000-8000-000000000803",
        outboxEventId: ids.outboxEventId,
      },
      ok: true,
    });
    const form = new FormData();
    form.set("roleId", ids.roleId);
    form.set("transcriptId", ids.transcriptId);
    form.set("expectedCurrentVersionId", ids.currentVersionId);
    form.set("expectedLockVersion", "4");
    form.set("idempotencyKey", ids.idempotencyKey);

    await expect(
      requestRoleBrainDiffAction(idleRoleBrainDiffActionState, form),
    ).resolves.toEqual({ action: "requested", status: "success" });
    expect(mocks.requestRoleBrainDiff).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        expectedCurrentVersionId: ids.currentVersionId,
        expectedLockVersion: 4,
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
      }),
    );
    expect(mocks.scheduleCommittedA2OutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: ids.outboxEventId }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${ids.roleId}`);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("fails closed before opening the database for extra or duplicated fields", async () => {
    const form = new FormData();
    form.append("roleId", ids.roleId);
    form.append("roleId", ids.roleId);
    form.set("transcriptId", ids.transcriptId);
    form.set("expectedCurrentVersionId", ids.currentVersionId);
    form.set("expectedLockVersion", "4");
    form.set("idempotencyKey", ids.idempotencyKey);

    await expect(
      requestRoleBrainDiffAction(idleRoleBrainDiffActionState, form),
    ).resolves.toEqual({ code: "conflict", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("queues one exact terminal successor and wakes its committed outbox row", async () => {
    mocks.retryRoleBrainDiff.mockResolvedValue({
      diff: {
        jobId: "00000000-0000-4000-8000-000000000804",
        outboxEventId: ids.outboxEventId,
      },
      ok: true,
    });
    const form = new FormData();
    form.set("roleId", ids.roleId);
    form.set("predecessorChangeSetId", ids.changeSetId);
    form.set("expectedCurrentVersionId", ids.currentVersionId);
    form.set("expectedLockVersion", "4");
    form.set("idempotencyKey", ids.idempotencyKey);

    await expect(
      retryRoleBrainDiffAction(idleRoleBrainDiffActionState, form),
    ).resolves.toEqual({ action: "retried", status: "success" });
    expect(mocks.retryRoleBrainDiff).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        expectedCurrentVersionId: ids.currentVersionId,
        expectedLockVersion: 4,
        predecessorChangeSetId: ids.changeSetId,
        roleId: ids.roleId,
      }),
    );
    expect(mocks.scheduleCommittedA2OutboxWake).toHaveBeenCalledWith(
      expect.objectContaining({ outboxEventId: ids.outboxEventId }),
    );
  });

  it("sends one optimistic proposal decision and maps stale state", async () => {
    mocks.decideRoleBrainDiff.mockResolvedValue({
      error: { code: "role_brain_diff_stale", kind: "conflict" },
      ok: false,
    });
    const form = new FormData();
    form.set("roleId", ids.roleId);
    form.set("changeSetId", ids.changeSetId);
    form.set("proposalId", ids.proposalId);
    form.set("decision", "accepted");
    form.set("expectedLockVersion", "3");

    await expect(
      decideRoleBrainDiffAction(idleRoleBrainDiffActionState, form),
    ).resolves.toEqual({ code: "stale", status: "error" });
    expect(mocks.decideRoleBrainDiff).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        changeSetId: ids.changeSetId,
        decision: "accepted",
        expectedLockVersion: 3,
        proposalId: ids.proposalId,
      }),
    );
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("applies only the exact reviewed change-set lock", async () => {
    mocks.applyRoleBrainDiff.mockResolvedValue({
      application: {
        acceptedCount: 1,
        outcome: "applied",
        versionId: ids.currentVersionId,
        versionNumber: 2,
      },
      ok: true,
    });
    const form = new FormData();
    form.set("roleId", ids.roleId);
    form.set("changeSetId", ids.changeSetId);
    form.set("expectedLockVersion", "5");

    await expect(
      applyRoleBrainDiffAction(idleRoleBrainDiffActionState, form),
    ).resolves.toEqual({ action: "applied", status: "success" });
    expect(mocks.applyRoleBrainDiff).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        changeSetId: ids.changeSetId,
        expectedLockVersion: 5,
        roleId: ids.roleId,
      }),
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${ids.roleId}`);
  });
});
