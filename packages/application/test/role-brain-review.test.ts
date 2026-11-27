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
        seniorityBand: null,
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
        seniorityBand: null,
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
        seniorityBand: null,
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
        seniorityBand: null,
      },
      ok: true,
    });
  });

  it("carries a valid seniority band to the port and its absence as null", async () => {
    const repository = port();
    const seniorityBand = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    } as const;
    const command = {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      correlationId: ids.correlationId,
      expectedCurrentVersionId: ids.itemId,
      expectedLockVersion: 1,
      idempotencyKey: ids.idempotencyKey,
      roleId: ids.roleId,
      snapshot,
    };

    await expect(
      editRoleBrain(repository, { ...command, seniorityBand }),
    ).resolves.toMatchObject({ ok: true });
    expect(repository.editRoleBrain).toHaveBeenLastCalledWith(
      expect.objectContaining({ seniorityBand }),
    );
    await expect(
      editRoleBrain(repository, { ...command, seniorityBand: null }),
    ).resolves.toMatchObject({ ok: true });
    expect(repository.editRoleBrain).toHaveBeenLastCalledWith(
      expect.objectContaining({ seniorityBand: null }),
    );
  });

  it("refuses an invalid seniority band before it reaches the port", async () => {
    const repository = port();
    const valid = {
      levelMax: "senior",
      levelMin: "mid",
      yearsMax: 10,
      yearsMin: 3,
    } as const;
    for (const seniorityBand of [
      { ...valid, levelMax: "junior" },
      { ...valid, levelMin: "staff" },
      { ...valid, yearsMax: 51 },
      { ...valid, yearsMin: 11 },
      { ...valid, yearsMin: 2.5 },
      { ...valid, extra: true },
      { levelMax: "senior", levelMin: "mid", yearsMin: 3 },
    ]) {
      await expect(
        editRoleBrain(repository, {
          actorAuthUserId: ids.actorAuthUserId,
          actorMemberId: ids.actorMemberId,
          correlationId: ids.correlationId,
          expectedCurrentVersionId: ids.itemId,
          expectedLockVersion: 1,
          idempotencyKey: ids.idempotencyKey,
          roleId: ids.roleId,
          // The command type forbids these; a caller outside it is what is refused.
          seniorityBand: seniorityBand as never,
          snapshot,
        }),
      ).resolves.toEqual({
        error: { code: "role_brain_edit_invalid", kind: "validation" },
        ok: false,
      });
    }
    expect(repository.editRoleBrain).not.toHaveBeenCalled();
  });
});
