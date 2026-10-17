// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadRoleBrainWorkspace: vi.fn(),
  loadRoleIdentity: vi.fn(),
  recordRoleTranscript: vi.fn(),
  redirect: vi.fn(),
  removeTranscriptObject: vi.fn(),
  revalidatePath: vi.fn(),
  requireActiveMember: vi.fn(),
  uploadTranscriptObject: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadRoleBrainWorkspace: mocks.loadRoleBrainWorkspace,
  loadRoleIdentity: mocks.loadRoleIdentity,
  recordRoleTranscript: mocks.recordRoleTranscript,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({
  createDatabase: mocks.createDatabase,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/server/role-brain-transcript-storage", () => ({
  removeTranscriptObject: mocks.removeTranscriptObject,
  uploadTranscriptObject: mocks.uploadTranscriptObject,
}));

import { idleTranscriptActionState } from "./transcript-action-state";
import {
  pasteRoleTranscriptAction,
  uploadRoleTranscriptAction,
} from "./transcript-actions";

const actor = Object.freeze({
  authUserId: "11111111-1111-4111-8111-111111111111",
  id: "22222222-2222-4222-8222-222222222222",
});
const companyId = "33333333-3333-4333-8333-333333333333";
const roleId = "44444444-4444-4444-8444-444444444444";
const idempotencyKey = "55555555-5555-4555-8555-555555555555";
const database = Object.freeze({ close: mocks.close });

function pasteForm(text = "Manager: This role is remote in Canada."): FormData {
  const formData = new FormData();
  formData.set("idempotencyKey", idempotencyKey);
  formData.set("roleId", roleId);
  formData.set("transcriptText", text);
  return formData;
}

function uploadForm(file: File): FormData {
  const formData = new FormData();
  formData.set("idempotencyKey", idempotencyKey);
  formData.set("roleId", roleId);
  formData.set("transcriptFile", file);
  return formData;
}

describe("Role transcript Server Actions", () => {
  beforeEach(() => {
    mocks.close.mockReset().mockResolvedValue(undefined);
    mocks.createDatabase.mockReset().mockReturnValue(database);
    mocks.loadRoleBrainWorkspace.mockReset().mockResolvedValue({
      ok: true,
      workspace: {
        companyId,
        currentVersionId: null,
        latestApprovedVersionId: null,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
        transcripts: [],
      },
    });
    mocks.loadRoleIdentity.mockReset().mockResolvedValue({
      identity: { roleId, status: "active" },
      ok: true,
    });
    mocks.recordRoleTranscript.mockReset().mockResolvedValue({
      ok: true,
      transcript: {
        companyId,
        roleBrainId: "66666666-6666-4666-8666-666666666666",
        roleId,
        transcriptId: "77777777-7777-4777-8777-777777777777",
        versionNumber: 1,
        wasReplayed: false,
      },
    });
    mocks.redirect.mockReset().mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.removeTranscriptObject.mockReset().mockResolvedValue(undefined);
    mocks.revalidatePath.mockReset();
    mocks.requireActiveMember.mockReset().mockResolvedValue(actor);
    mocks.uploadTranscriptObject.mockReset().mockResolvedValue({
      object: {
        bucket: "intake-transcripts",
        objectPath: `${companyId}/${roleId}/77777777-7777-4777-8777-777777777777/transcript.vtt`,
      },
      ok: true,
    });
  });

  it("authenticates, parses, and stores a pasted transcript", async () => {
    await expect(
      pasteRoleTranscriptAction(idleTranscriptActionState, pasteForm()),
    ).resolves.toEqual({ status: "success", versionNumber: 1 });

    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.recordRoleTranscript).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        artifact: null,
        idempotencyKey,
        rawText: "Manager: This role is remote in Canada.",
        roleId,
        sourceKind: "granola_paste",
      }),
    );
    expect(mocks.recordRoleTranscript.mock.calls[0]?.[1].lines).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        speakerLabel: "Manager",
        text: "This role is remote in Canada.",
      }),
    ]);
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}`);
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("rejects unexpected form fields before opening the database", async () => {
    const formData = pasteForm();
    formData.set("untrusted", "value");

    await expect(
      pasteRoleTranscriptAction(idleTranscriptActionState, formData),
    ).resolves.toEqual({ code: "invalid_input", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.recordRoleTranscript).not.toHaveBeenCalled();
  });

  it("authorizes the Role before uploading and records only object metadata", async () => {
    const file = new File(
      ["WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Manager>Remote in Canada"],
      "intake.vtt",
      { type: "text/vtt" },
    );

    await expect(
      uploadRoleTranscriptAction(idleTranscriptActionState, uploadForm(file)),
    ).resolves.toEqual({ status: "success", versionNumber: 1 });

    expect(mocks.loadRoleBrainWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
    expect(mocks.uploadTranscriptObject).toHaveBeenCalledWith(
      expect.objectContaining({
        bytes: expect.any(Uint8Array),
        companyId,
        extension: ".vtt",
        mediaType: "text/vtt",
        roleId,
      }),
    );
    expect(mocks.recordRoleTranscript).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        artifact: expect.objectContaining({
          bucket: "intake-transcripts",
          mediaType: "text/vtt",
          originalFilename: "intake.vtt",
        }),
        rawText: null,
        sourceKind: "granola_upload",
      }),
    );
    expect(mocks.removeTranscriptObject).not.toHaveBeenCalled();
  });

  it("refuses an archived Role before any object reaches Storage", async () => {
    mocks.loadRoleIdentity.mockResolvedValue({
      identity: { roleId, status: "archived" },
      ok: true,
    });
    const file = new File(["Manager: Synthetic transcript"], "intake.txt", {
      type: "text/plain",
    });

    await expect(
      uploadRoleTranscriptAction(idleTranscriptActionState, uploadForm(file)),
    ).resolves.toEqual({ code: "role_archived", status: "error" });
    expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    expect(mocks.removeTranscriptObject).not.toHaveBeenCalled();
    expect(mocks.recordRoleTranscript).not.toHaveBeenCalled();
  });

  it.each([
    [{ error: { kind: "not_found" }, ok: false }, "not_found"],
    [null, "unavailable"],
  ])(
    "refuses before Storage when the Role status read is %j",
    async (identity, code) => {
      if (identity === null) {
        mocks.loadRoleIdentity.mockRejectedValue(new Error("synthetic"));
      } else {
        mocks.loadRoleIdentity.mockResolvedValue(identity);
      }
      const file = new File(["Manager: Synthetic transcript"], "intake.txt", {
        type: "text/plain",
      });

      await expect(
        uploadRoleTranscriptAction(idleTranscriptActionState, uploadForm(file)),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    },
  );

  it("removes an uploaded object when the database command fails", async () => {
    mocks.recordRoleTranscript.mockResolvedValue({
      error: { code: "role_brain_role_not_found", kind: "not_found" },
      ok: false,
    });
    const file = new File(["Manager: Synthetic transcript"], "intake.txt", {
      type: "text/plain",
    });

    await expect(
      uploadRoleTranscriptAction(idleTranscriptActionState, uploadForm(file)),
    ).resolves.toEqual({ code: "not_found", status: "error" });
    expect(mocks.removeTranscriptObject).toHaveBeenCalledWith(
      expect.objectContaining({ bucket: "intake-transcripts" }),
    );
  });

  it("rejects unsupported transcript files without a storage side effect", async () => {
    const file = new File(["binary-ish"], "intake.pdf", {
      type: "application/pdf",
    });

    await expect(
      uploadRoleTranscriptAction(idleTranscriptActionState, uploadForm(file)),
    ).resolves.toEqual({ code: "unsupported_file", status: "error" });
    expect(mocks.loadRoleBrainWorkspace).not.toHaveBeenCalled();
    expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    expect(mocks.recordRoleTranscript).not.toHaveBeenCalled();
  });
});
