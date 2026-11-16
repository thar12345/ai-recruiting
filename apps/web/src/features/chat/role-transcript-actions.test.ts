// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  assertChatPilot: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAgentConversationHead: vi.fn(),
  loadRoleBrainWorkspace: vi.fn(),
  loadRoleIdentity: vi.fn(),
  redirect: vi.fn(),
  removeTranscriptObject: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  scheduleCommittedA2OutboxWake: vi.fn(),
  submitRoleTranscriptForExtraction: vi.fn(),
  uploadTranscriptObject: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", () => ({
  loadAgentConversationHead: mocks.loadAgentConversationHead,
  loadRoleBrainWorkspace: mocks.loadRoleBrainWorkspace,
  loadRoleIdentity: mocks.loadRoleIdentity,
  submitRoleTranscriptForExtraction: mocks.submitRoleTranscriptForExtraction,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: () =>
    Object.freeze({ databaseUrl: "postgresql://test-only" }),
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedA2OutboxWake: mocks.scheduleCommittedA2OutboxWake,
}));
vi.mock("@/server/role-brain-transcript-storage", () => ({
  removeTranscriptObject: mocks.removeTranscriptObject,
  uploadTranscriptObject: mocks.uploadTranscriptObject,
}));

import { idleChatRoleTranscriptActionState } from "./role-transcript-action-state";
import { submitChatRoleTranscriptAction } from "./role-transcript-actions";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = Object.freeze({ authUserId: id(2), id: id(1) });
const conversationId = id(10);
const roleId = id(11);
const companyId = id(12);
const transcriptKey = id(13);
const extractionKey = id(14);
const transcriptId = id(15);
const outboxEventId = id(16);
const database = Object.freeze({ close: mocks.close });
const text = "Manager: The hire is remote in Canada.";

function pasteForm(
  overrides: Readonly<Record<string, string>> = {},
  omit: readonly string[] = [],
): FormData {
  const formData = new FormData();
  const fields: Record<string, string> = {
    conversationId,
    extractionKey,
    roleId,
    transcriptKey,
    transcriptText: text,
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (!omit.includes(key)) formData.set(key, value);
  }
  return formData;
}

function uploadForm(file: File): FormData {
  const formData = new FormData();
  formData.set("conversationId", conversationId);
  formData.set("extractionKey", extractionKey);
  formData.set("roleId", roleId);
  formData.set("transcriptKey", transcriptKey);
  formData.set("transcriptFile", file);
  return formData;
}

const generated = {
  extraction: {
    jobId: id(17),
    kind: "generation",
    outboxEventId,
  },
  ok: true,
  transcript: { id: transcriptId, versionNumber: 1, wasReplayed: false },
} as const;

const submit = (formData: FormData) =>
  submitChatRoleTranscriptAction(idleChatRoleTranscriptActionState, formData);

describe("submitChatRoleTranscriptAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.assertChatPilot.mockResolvedValue(undefined);
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.loadAgentConversationHead.mockResolvedValue({
      head: { archivedAt: null, id: conversationId },
      outcome: "loaded",
    });
    mocks.loadRoleBrainWorkspace.mockResolvedValue({
      ok: true,
      workspace: { companyId, roleId },
    });
    mocks.loadRoleIdentity.mockResolvedValue({
      identity: { roleId, status: "active" },
      ok: true,
    });
    mocks.redirect.mockImplementation((destination: string) => {
      throw new Error(`redirect:${destination}`);
    });
    mocks.removeTranscriptObject.mockResolvedValue(undefined);
    mocks.requireActiveMember.mockResolvedValue(actor);
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue(generated);
    mocks.uploadTranscriptObject.mockResolvedValue({
      object: {
        bucket: "intake-transcripts",
        objectPath: `${companyId}/${roleId}/x/transcript.txt`,
      },
      ok: true,
    });
  });

  it("records a pasted transcript, queues the extraction and wakes the dispatcher", async () => {
    await expect(submit(pasteForm())).resolves.toEqual({
      extraction: { kind: "generation" },
      status: "success",
      transcript: { id: transcriptId, versionNumber: 1, wasReplayed: false },
    });

    expect(mocks.assertChatPilot).toHaveBeenCalledWith(actor);
    expect(mocks.loadAgentConversationHead).toHaveBeenCalledWith(database, {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    });
    expect(mocks.submitRoleTranscriptForExtraction).toHaveBeenCalledOnce();
    expect(mocks.submitRoleTranscriptForExtraction).toHaveBeenCalledWith(
      database,
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        artifact: null,
        extractionIdempotencyKey: extractionKey,
        idempotencyKey: transcriptKey,
        rawText: text,
        roleId,
        sourceKind: "granola_paste",
      }),
    );
    const command = mocks.submitRoleTranscriptForExtraction.mock.calls[0]?.[1];
    expect(command.lines).toEqual([
      expect.objectContaining({
        lineNumber: 1,
        speakerLabel: "Manager",
        text: "The hire is remote in Canada.",
      }),
    ]);
    expect(mocks.scheduleCommittedA2OutboxWake).toHaveBeenCalledWith({
      correlationId: command.correlationId,
      outboxEventId,
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith(`/roles/${roleId}`);
  });

  it("reports a refinement and wakes the dispatcher for it", async () => {
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue({
      ...generated,
      extraction: {
        changeSetId: id(18),
        jobId: id(17),
        kind: "refinement",
        outboxEventId,
      },
    });

    await expect(submit(pasteForm())).resolves.toMatchObject({
      extraction: { kind: "refinement" },
      status: "success",
    });
    expect(mocks.scheduleCommittedA2OutboxWake).toHaveBeenCalledOnce();
  });

  it("reports a recorded transcript whose extraction was not queued, and wakes nothing", async () => {
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue({
      ...generated,
      extraction: { code: "unavailable", kind: "not_requested" },
    });

    await expect(submit(pasteForm())).resolves.toEqual({
      extraction: { code: "unavailable", kind: "not_requested" },
      status: "success",
      transcript: { id: transcriptId, versionNumber: 1, wasReplayed: false },
    });
    expect(mocks.scheduleCommittedA2OutboxWake).not.toHaveBeenCalled();
  });

  it("never puts the transcript text in the state it returns", async () => {
    const state = await submit(pasteForm());

    expect(JSON.stringify(state)).not.toContain("remote in Canada");
  });

  it("reports a replayed transcript as such", async () => {
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue({
      ...generated,
      transcript: { id: transcriptId, versionNumber: 1, wasReplayed: true },
    });

    await expect(submit(pasteForm())).resolves.toMatchObject({
      transcript: { wasReplayed: true },
    });
  });

  it.each([
    ["an unexpected field", pasteForm({ untrusted: "x" })],
    ["a missing transcript key", pasteForm({}, ["transcriptKey"])],
    ["a missing extraction key", pasteForm({}, ["extractionKey"])],
    ["a missing conversation", pasteForm({}, ["conversationId"])],
    ["a malformed role id", pasteForm({ roleId: "not-an-id" })],
    ["a malformed conversation id", pasteForm({ conversationId: "x" })],
    ["a malformed key", pasteForm({ extractionKey: "x" })],
    [
      "a transcript over the byte cap by a margin",
      pasteForm({ transcriptText: "a".repeat(900_002) }),
    ],
  ])("refuses %s before any database is opened", async (_name, formData) => {
    await expect(submit(formData)).resolves.toEqual({
      code: "invalid_input",
      status: "error",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
  });

  it("refuses a repeated field", async () => {
    const formData = pasteForm();
    formData.append("roleId", roleId);

    await expect(submit(formData)).resolves.toMatchObject({
      code: "invalid_input",
    });
    expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
  });

  it("refuses a Member who is not in the chat pilot before reading the form", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("NEXT_NOT_FOUND"));

    await expect(submit(pasteForm())).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
  });

  it("stops at the Member check for one who is not active", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("redirect:/login"));

    await expect(submit(pasteForm())).rejects.toThrow("redirect:/login");
    expect(mocks.assertChatPilot).not.toHaveBeenCalled();
    expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
  });

  it.each([
    [
      "another Member's chat, which the head door does not return",
      { outcome: "actor_forbidden" },
    ],
    ["a chat that does not exist", { outcome: "conversation_not_found" }],
    [
      "an archived chat",
      { head: { archivedAt: new Date() }, outcome: "loaded" },
    ],
  ])(
    "refuses %s before any parse, Storage upload or write",
    async (_name, head) => {
      mocks.loadAgentConversationHead.mockResolvedValue(head);

      await expect(submit(pasteForm())).resolves.toEqual({
        code: "conversation_unavailable",
        status: "error",
      });
      expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    },
  );

  it.each([[{ outcome: "invalid_request" }], [null]])(
    "reports an unreadable conversation, %j, as unavailable",
    async (head) => {
      if (head === null) {
        mocks.loadAgentConversationHead.mockRejectedValue(new Error("down"));
      } else {
        mocks.loadAgentConversationHead.mockResolvedValue(head);
      }

      await expect(submit(pasteForm())).resolves.toEqual({
        code: "unavailable",
        status: "error",
      });
      expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["an empty transcript", "   \n  ", "empty"],
    ["a control character", "Manager: hi\u0001there", "binary"],
    [
      "a line over 10,000 characters",
      `Manager: ${"a".repeat(10_001)}`,
      "line_too_long",
    ],
    ["more than 10,000 lines", "line\n".repeat(10_001), "too_many_lines"],
    ["more than 900,000 bytes", "a".repeat(900_001), "too_large"],
  ])("writes nothing for %s", async (_name, transcriptText, code) => {
    await expect(submit(pasteForm({ transcriptText }))).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
  });

  it.each([
    ["role_brain_idempotency_conflict", "conflict", "conflict"],
    ["role_brain_role_not_found", "not_found", "not_found"],
    ["role_brain_invalid_request", "validation", "invalid_input"],
  ])("words the door's %s as %s", async (errorCode, kind, code) => {
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue({
      error: { code: errorCode, kind },
      ok: false,
    });

    await expect(submit(pasteForm())).resolves.toEqual({
      code,
      status: "error",
    });
    expect(mocks.scheduleCommittedA2OutboxWake).not.toHaveBeenCalled();
  });

  it("sends a revoked Member to the not-authorized page when the door refuses them", async () => {
    mocks.submitRoleTranscriptForExtraction.mockResolvedValue({
      error: { code: "role_brain_forbidden", kind: "forbidden" },
      ok: false,
    });

    await expect(submit(pasteForm())).rejects.toThrow(
      "redirect:/not-authorized",
    );
  });

  it("reports unavailable when the command throws, so the same keys replay", async () => {
    mocks.submitRoleTranscriptForExtraction.mockRejectedValue(
      new Error("down"),
    );

    await expect(submit(pasteForm())).resolves.toEqual({
      code: "unavailable",
      status: "error",
    });
    expect(mocks.scheduleCommittedA2OutboxWake).not.toHaveBeenCalled();
  });

  describe("an uploaded file", () => {
    const file = () =>
      new File(["Manager: Remote in Canada"], "intake.txt", {
        type: "text/plain",
      });

    it("authorizes the Role before Storage and records only object metadata", async () => {
      await expect(submit(uploadForm(file()))).resolves.toMatchObject({
        extraction: { kind: "generation" },
        status: "success",
      });

      expect(mocks.loadRoleIdentity).toHaveBeenCalled();
      expect(mocks.uploadTranscriptObject).toHaveBeenCalledWith(
        expect.objectContaining({ companyId, roleId, extension: ".txt" }),
      );
      expect(mocks.submitRoleTranscriptForExtraction).toHaveBeenCalledWith(
        database,
        expect.objectContaining({
          artifact: expect.objectContaining({ bucket: "intake-transcripts" }),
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

      await expect(submit(uploadForm(file()))).resolves.toEqual({
        code: "role_archived",
        status: "error",
      });
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
      expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
    });

    it("refuses a Role of an inactive Company, which the workspace read answers as not found, before Storage", async () => {
      mocks.loadRoleBrainWorkspace.mockResolvedValue({
        error: { code: "role_brain_role_not_found", kind: "not_found" },
        ok: false,
      });

      await expect(submit(uploadForm(file()))).resolves.toEqual({
        code: "not_found",
        status: "error",
      });
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    });

    it("sends a revoked Member away before Storage", async () => {
      mocks.loadRoleBrainWorkspace.mockResolvedValue({
        error: { code: "role_brain_forbidden", kind: "forbidden" },
        ok: false,
      });

      await expect(submit(uploadForm(file()))).rejects.toThrow(
        "redirect:/not-authorized",
      );
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    });

    it("refuses another Member's chat before any Role read or Storage upload", async () => {
      mocks.loadAgentConversationHead.mockResolvedValue({
        outcome: "actor_forbidden",
      });

      await expect(submit(uploadForm(file()))).resolves.toMatchObject({
        code: "conversation_unavailable",
      });
      expect(mocks.loadRoleBrainWorkspace).not.toHaveBeenCalled();
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    });

    it.each([
      [
        "a file over 900,000 bytes",
        new File(["a".repeat(900_001)], "big.txt", { type: "text/plain" }),
        "too_large",
      ],
      [
        "an unsupported type",
        new File(["x"], "intake.pdf", { type: "application/pdf" }),
        "unsupported_file",
      ],
      [
        "an empty file",
        new File([], "empty.txt", { type: "text/plain" }),
        "invalid_input",
      ],
      [
        "a binary file",
        new File([new Uint8Array([0x4d, 0x3a, 0x20, 0x01])], "a.txt", {
          type: "text/plain",
        }),
        "binary",
      ],
    ])("writes nothing for %s", async (_name, upload, code) => {
      await expect(submit(uploadForm(upload))).resolves.toEqual({
        code,
        status: "error",
      });
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
      expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
    });

    it("says storage is unavailable when the object cannot be stored", async () => {
      mocks.uploadTranscriptObject.mockResolvedValue({ ok: false });

      await expect(submit(uploadForm(file()))).resolves.toEqual({
        code: "storage_unavailable",
        status: "error",
      });
      expect(mocks.submitRoleTranscriptForExtraction).not.toHaveBeenCalled();
    });

    it.each([
      [
        "the door refuses the record",
        {
          error: { code: "role_brain_role_not_found", kind: "not_found" },
          ok: false,
        },
      ],
      [
        "the record is a replay of an earlier submit",
        {
          ...generated,
          transcript: { id: transcriptId, versionNumber: 1, wasReplayed: true },
        },
      ],
    ])("removes the stored object when %s", async (_name, result) => {
      mocks.submitRoleTranscriptForExtraction.mockResolvedValue(result);

      await submit(uploadForm(file()));

      expect(mocks.removeTranscriptObject).toHaveBeenCalledWith(
        expect.objectContaining({ bucket: "intake-transcripts" }),
      );
    });

    it("removes the stored object when the command throws", async () => {
      mocks.submitRoleTranscriptForExtraction.mockRejectedValue(
        new Error("down"),
      );

      await expect(submit(uploadForm(file()))).resolves.toMatchObject({
        code: "unavailable",
      });
      expect(mocks.removeTranscriptObject).toHaveBeenCalled();
    });

    it("refuses an upload form with the paste field as well", async () => {
      const formData = uploadForm(file());
      formData.set("transcriptText", text);

      await expect(submit(formData)).resolves.toMatchObject({
        code: "invalid_input",
      });
      expect(mocks.uploadTranscriptObject).not.toHaveBeenCalled();
    });
  });
});
