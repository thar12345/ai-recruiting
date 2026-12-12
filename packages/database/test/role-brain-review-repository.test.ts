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
        seniorityBand: null,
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
        seniorityBand: null,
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
        seniorityBand: null,
      },
      outcome: "loaded",
    });
  });

  const band = Object.freeze({
    levelMax: "senior",
    levelMin: "mid",
    yearsMax: 10,
    yearsMin: 3,
  } as const);

  function editCommand(seniorityBand: typeof band | null) {
    return {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      correlationId: ids.correlationId,
      expectedCurrentVersionId: ids.versionId,
      expectedLockVersion: 1,
      idempotencyKey: ids.idempotencyKey,
      roleId: ids.roleId,
      seniorityBand,
      snapshot: [],
    };
  }

  const createdRow = Object.freeze({
    outcome: "created",
    versionId: ids.versionId,
    versionNumber: 2,
    wasReplayed: false,
  });

  it("sends the band to the version-2 edit door as JSON, and no band as SQL null", async () => {
    const execute = vi.fn().mockResolvedValue([createdRow]);
    const repository = createRoleBrainReviewRepository(execute);

    await repository.editRoleBrain(editCommand(band));
    await repository.editRoleBrain(editCommand(null));

    const [withBand, withoutBand] = execute.mock.calls;
    expect((withBand![0] as readonly string[]).join("?")).toContain(
      "private.edit_role_brain_v2(",
    );
    expect(withBand!.slice(1)).toContain(JSON.stringify(band));
    expect(withoutBand!.slice(1)).toContain(null);
  });

  it("refuses to send an invalid band to the database", async () => {
    const execute = vi.fn().mockResolvedValue([createdRow]);
    const repository = createRoleBrainReviewRepository(execute);

    await expect(
      repository.editRoleBrain({
        ...editCommand(band),
        seniorityBand: { ...band, levelMin: "director" },
      }),
    ).rejects.toThrow("Role Brain review database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads the version-2 approval door and maps the band of the current version", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        currentVersionId: ids.versionId,
        latestApprovedVersionId: null,
        lockVersion: 1,
        outcome: "loaded",
        roleId: ids.roleId,
        seniorityBand: { ...band },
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
        latestApprovedVersionId: null,
        lockVersion: 1,
        roleId: ids.roleId,
        seniorityBand: band,
      },
      outcome: "loaded",
    });
    expect(
      (execute.mock.calls[0]![0] as readonly string[]).join("?"),
    ).toContain("private.load_role_brain_approval_v2(");
  });

  it("rejects an approval snapshot whose band is not exactly a valid band", async () => {
    const loaded = {
      currentVersionId: ids.versionId,
      latestApprovedVersionId: null,
      lockVersion: 1,
      outcome: "loaded",
      roleId: ids.roleId,
    };
    const query = {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      roleId: ids.roleId,
    };
    for (const row of [
      loaded,
      { ...loaded, seniorityBand: { ...band, levelMax: "junior" } },
      { ...loaded, seniorityBand: { ...band, yearsMax: 51 } },
      { ...loaded, seniorityBand: { ...band, extra: 1 } },
      { ...loaded, seniorityBand: JSON.stringify(band) },
    ]) {
      await expect(
        createRoleBrainReviewRepository(
          vi.fn().mockResolvedValue([row]),
        ).loadRoleBrainApproval(query),
      ).rejects.toThrow("Role Brain review database unavailable.");
    }
  });

  it("requires a refusal snapshot to carry no band", async () => {
    const query = {
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      roleId: ids.roleId,
    };
    const refused = {
      currentVersionId: null,
      latestApprovedVersionId: null,
      lockVersion: null,
      outcome: "role_not_found",
      roleId: null,
      seniorityBand: null,
    };
    await expect(
      createRoleBrainReviewRepository(
        vi.fn().mockResolvedValue([refused]),
      ).loadRoleBrainApproval(query),
    ).resolves.toEqual({ outcome: "role_not_found" });
    await expect(
      createRoleBrainReviewRepository(
        vi.fn().mockResolvedValue([{ ...refused, seniorityBand: { ...band } }]),
      ).loadRoleBrainApproval(query),
    ).rejects.toThrow("Role Brain review database unavailable.");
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
