// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveRoleBrain: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  editRoleBrain: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  approveRoleBrain: mocks.approveRoleBrain,
  editRoleBrain: mocks.editRoleBrain,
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

import { idleRoleBrainReviewActionState } from "./review-action-state";
import { approveRoleBrainAction, editRoleBrainAction } from "./review-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const roleId = "33333333-3333-4333-8333-333333333333";
const versionId = "44444444-4444-4444-8444-444444444444";
const itemId = "55555555-5555-4555-8555-555555555555";
const lineId = "66666666-6666-4666-8666-666666666666";
const idempotencyKey = "77777777-7777-4777-8777-777777777777";
const database = Object.freeze({ close: mocks.close });
const sections = [
  "must_have",
  "nice_to_have",
  "anti_pattern",
  "target_company",
  "target_background",
  "salary_band",
  "location_rule",
  "seniority",
  "selling_point",
] as const;

function snapshot() {
  return sections.map((section) => ({
    coverage: section === "must_have" ? "covered" : "not_covered",
    items:
      section === "must_have"
        ? [
            {
              displayText: "Distributed systems experience",
              evidenceExemptionReason: null,
              evidenceLineIds: [lineId],
              sourceItemId: itemId,
            },
          ]
        : [],
    section,
  }));
}

const band = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
});

function editForm(seniorityBand: unknown = band): FormData {
  const form = new FormData();
  form.set("expectedCurrentVersionId", versionId);
  form.set("expectedLockVersion", "2");
  form.set("idempotencyKey", idempotencyKey);
  form.set("roleId", roleId);
  form.set("seniorityBand", JSON.stringify(seniorityBand));
  form.set("snapshot", JSON.stringify(snapshot()));
  return form;
}

function approvalForm(): FormData {
  const form = new FormData();
  form.set("expectedCurrentVersionId", versionId);
  form.set("expectedLockVersion", "3");
  form.set("roleId", roleId);
  return form;
}

describe("Role Brain review Server Actions", () => {
  beforeEach(() => {
    mocks.approveRoleBrain.mockReset().mockResolvedValue({
      approval: {
        versionId,
        versionNumber: 2,
        wasReplayed: false,
      },
      ok: true,
    });
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.editRoleBrain.mockReset().mockResolvedValue({
      ok: true,
      version: { id: versionId, versionNumber: 2, wasReplayed: false },
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.revalidatePath.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
  });

  it("submits the complete canonical snapshot with optimistic-lock fields", async () => {
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, editForm()),
    ).resolves.toEqual({
      status: "success",
      versionId,
      versionNumber: 2,
    });

    expect(mocks.editRoleBrain).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.any(String),
      expectedCurrentVersionId: versionId,
      expectedLockVersion: 2,
      idempotencyKey,
      roleId,
      seniorityBand: band,
      snapshot: snapshot(),
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(
      `/roles/${roleId}`,
      "layout",
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("submits no band as null, and a band only when it is complete and in order", async () => {
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, editForm(null)),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.editRoleBrain).toHaveBeenLastCalledWith(
      database,
      expect.objectContaining({ seniorityBand: null }),
    );

    mocks.editRoleBrain.mockClear();
    for (const invalidBand of [
      { ...band, levelMin: "senior", levelMax: "mid" },
      { ...band, levelMin: "staff" },
      { ...band, yearsMin: 11 },
      { ...band, yearsMax: 51 },
      { ...band, yearsMin: 2.5 },
      { ...band, extra: true },
      { levelMax: "senior", levelMin: "mid", yearsMin: 3 },
      "mid",
      [],
    ]) {
      await expect(
        editRoleBrainAction(
          idleRoleBrainReviewActionState,
          editForm(invalidBand),
        ),
      ).resolves.toEqual({ code: "invalid", status: "error" });
    }
    const unparsable = editForm();
    unparsable.set("seniorityBand", "{not json");
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, unparsable),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    const missing = editForm();
    missing.delete("seniorityBand");
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, missing),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.editRoleBrain).not.toHaveBeenCalled();
  });

  it("approves only the submitted current version and lock", async () => {
    await expect(
      approveRoleBrainAction(idleRoleBrainReviewActionState, approvalForm()),
    ).resolves.toEqual({
      status: "success",
      versionId,
      versionNumber: 2,
    });

    expect(mocks.approveRoleBrain).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      correlationId: expect.any(String),
      expectedCurrentVersionId: versionId,
      expectedLockVersion: 3,
      roleId,
    });
  });

  it("rejects unknown fields and source-free facts without an exemption", async () => {
    const unknown = editForm();
    unknown.set("transcriptText", "sensitive transcript content");
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, unknown),
    ).resolves.toEqual({ code: "invalid", status: "error" });

    const invalid = editForm();
    const invalidSnapshot = snapshot();
    invalidSnapshot[0]!.items[0]!.evidenceLineIds = [];
    invalid.set("snapshot", JSON.stringify(invalidSnapshot));
    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, invalid),
    ).resolves.toEqual({ code: "invalid", status: "error" });

    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("maps a stale approval to a reviewable conflict", async () => {
    mocks.approveRoleBrain.mockResolvedValue({
      error: { code: "role_brain_approval_conflict", kind: "conflict" },
      ok: false,
    });
    await expect(
      approveRoleBrainAction(idleRoleBrainReviewActionState, approvalForm()),
    ).resolves.toEqual({ code: "conflict", status: "error" });
  });

  it("does not swallow the forbidden redirect after closing the database", async () => {
    mocks.editRoleBrain.mockResolvedValue({
      error: { code: "role_brain_edit_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(
      editRoleBrainAction(idleRoleBrainReviewActionState, editForm()),
    ).rejects.toThrow("redirect:/not-authorized");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.redirect).toHaveBeenCalledWith("/not-authorized");
  });
});
