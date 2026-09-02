import { describe, expect, it, vi } from "vitest";

import {
  approveRoleBrain,
  editRoleBrain,
  loadRoleBrainApproval,
  type RoleBrainReviewPort,
} from "../src/index.js";
import { roleBrainSections } from "@provena/domain";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  correlationId: "33333333-3333-4333-8333-333333333333",
  idempotencyKey: "44444444-4444-4444-8444-444444444444",
  itemId: "55555555-5555-4555-8555-555555555555",
  lineId: "66666666-6666-4666-8666-666666666666",
  roleId: "77777777-7777-4777-8777-777777777777",
  versionId: "88888888-8888-4888-8888-888888888888",
} as const;

function port(): RoleBrainReviewPort {
  return {
    approveRoleBrain: vi.fn().mockResolvedValue({
      approvedVersionId: ids.versionId,
      outcome: "approved",
      versionNumber: 2,
      wasReplayed: false,
    }),
    editRoleBrain: vi.fn().mockResolvedValue({
      outcome: "created",
      versionId: ids.versionId,
      versionNumber: 2,
      wasReplayed: false,
    }),
    loadRoleBrainApproval: vi.fn().mockResolvedValue({
      approval: {
        currentVersionId: ids.versionId,
        latestApprovedVersionId: ids.versionId,
        lockVersion: 2,
        roleId: ids.roleId,
      },
      outcome: "loaded",
    }),
  };
}

const snapshot = roleBrainSections.map((section) => ({
  coverage:
    section === "must_have" ? ("covered" as const) : ("not_covered" as const),
  items:
    section === "must_have"
      ? [
          {
            displayText: "TypeScript",
            evidenceExemptionReason: null,
            evidenceLineIds: [ids.lineId],
            sourceItemId: ids.itemId,
          },
        ]
      : [],
  section,
}));

describe("Role Brain review use cases", () => {
  it("creates one complete immutable edit", async () => {
    const repository = port();
    await expect(
      editRoleBrain(repository, {
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.itemId,
        expectedLockVersion: 1,
        idempotencyKey: ids.idempotencyKey,
        roleId: ids.roleId,
        snapshot,
      }),
    ).resolves.toEqual({
      ok: true,
      version: { id: ids.versionId, versionNumber: 2, wasReplayed: false },
    });
  });

  it("maps an edit race and an invalid approval without leaking state", async () => {
    const repository = port();
    vi.mocked(repository.editRoleBrain).mockResolvedValueOnce({
      outcome: "stale",
    });
    vi.mocked(repository.approveRoleBrain).mockResolvedValueOnce({
      outcome: "invalid_version",
    });
    await expect(
      editRoleBrain(repository, {
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.itemId,
        expectedLockVersion: 1,
        idempotencyKey: ids.idempotencyKey,
        roleId: ids.roleId,
        snapshot,
      }),
    ).resolves.toMatchObject({
      error: { code: "role_brain_edit_conflict" },
      ok: false,
    });
    await expect(
      approveRoleBrain(repository, {
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.versionId,
        expectedLockVersion: 2,
        roleId: ids.roleId,
      }),
    ).resolves.toMatchObject({
      error: { code: "role_brain_approval_invalid" },
      ok: false,
    });
  });

  it("loads the public approval snapshot", async () => {
    await expect(
      loadRoleBrainApproval(port(), {
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        roleId: ids.roleId,
      }),
    ).resolves.toEqual({
      approval: {
        currentVersionId: ids.versionId,
        latestApprovedVersionId: ids.versionId,
        lockVersion: 2,
        roleId: ids.roleId,
      },
      ok: true,
    });
  });
});
