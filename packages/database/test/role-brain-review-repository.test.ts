import { describe, expect, it, vi } from "vitest";

import { createRoleBrainReviewRepository } from "../src/role-brain-review-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  correlationId: "33333333-3333-4333-8333-333333333333",
  idempotencyKey: "44444444-4444-4444-8444-444444444444",
  roleId: "55555555-5555-4555-8555-555555555555",
  versionId: "66666666-6666-4666-8666-666666666666",
} as const;

describe("Role Brain review repository", () => {
  it("maps edit and approval rows through protected commands", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce([
        {
          outcome: "created",
          versionId: ids.versionId,
          versionNumber: 2,
          wasReplayed: false,
        },
      ])
      .mockResolvedValueOnce([
        {
          approvedVersionId: ids.versionId,
          outcome: "approved",
          versionNumber: 2,
          wasReplayed: false,
        },
      ]);
    const repository = createRoleBrainReviewRepository(execute);
    await expect(
      repository.editRoleBrain({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.versionId,
        expectedLockVersion: 1,
        idempotencyKey: ids.idempotencyKey,
        roleId: ids.roleId,
        snapshot: [],
      }),
    ).resolves.toMatchObject({ outcome: "created", versionNumber: 2 });
    await expect(
      repository.approveRoleBrain({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.versionId,
        expectedLockVersion: 2,
        roleId: ids.roleId,
      }),
    ).resolves.toMatchObject({ outcome: "approved", versionNumber: 2 });
  });

  it("maps the narrow public approval snapshot", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        currentVersionId: ids.versionId,
        latestApprovedVersionId: ids.versionId,
        lockVersion: 3n,
        outcome: "loaded",
        roleId: ids.roleId,
      },
    ]);
    await expect(
      createRoleBrainReviewRepository(execute).loadRoleBrainApproval({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        roleId: ids.roleId,
      }),
    ).resolves.toEqual({
      approval: {
        currentVersionId: ids.versionId,
        latestApprovedVersionId: ids.versionId,
        lockVersion: 3,
        roleId: ids.roleId,
      },
      outcome: "loaded",
    });
  });

  it("rejects malformed database output", async () => {
    const repository = createRoleBrainReviewRepository(
      vi.fn().mockResolvedValue([{ outcome: "approved" }]),
    );
    await expect(
      repository.approveRoleBrain({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.versionId,
        expectedLockVersion: 2,
        roleId: ids.roleId,
      }),
    ).rejects.toThrow("Role Brain review database unavailable.");
  });
});
