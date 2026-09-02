import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  loadRoleBrainWorkspace,
  recordRoleTranscript,
  type RoleBrainPort,
} from "../src/role-brain.ts";

const actor = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
});
const roleId = "00000000-0000-4000-8000-000000000301";
const companyId = "00000000-0000-4000-8000-000000000401";
const roleBrainId = "00000000-0000-4000-8000-000000000501";
const transcriptId = "00000000-0000-4000-8000-000000000601";
const checksum = "a".repeat(64);

describe("Role Brain application commands", () => {
  let loadPort: ReturnType<
    typeof vi.fn<RoleBrainPort["loadRoleBrainWorkspace"]>
  >;
  let recordPort: ReturnType<
    typeof vi.fn<RoleBrainPort["recordRoleTranscript"]>
  >;
  let port: RoleBrainPort;

  beforeEach(() => {
    loadPort = vi.fn<RoleBrainPort["loadRoleBrainWorkspace"]>();
    recordPort = vi.fn<RoleBrainPort["recordRoleTranscript"]>();
    port = Object.freeze({
      loadRoleBrainWorkspace: loadPort,
      recordRoleTranscript: recordPort,
    });
  });

  function command() {
    return Object.freeze({
      ...actor,
      artifact: null,
      callOccurredAt: null,
      capturedAt: new Date("2026-09-02T12:00:00.000Z"),
      contentChecksum: checksum,
      correlationId: "00000000-0000-4000-8000-000000000701",
      idempotencyKey: "00000000-0000-4000-8000-000000000801",
      lines: Object.freeze([
        Object.freeze({
          contentChecksum: "b".repeat(64),
          lineNumber: 1,
          speakerLabel: "CPL",
          startedOffsetMs: null,
          text: "What matters most?",
        }),
      ]),
      rawText: "CPL: What matters most?",
      roleId,
      sourceKind: "granola_paste" as const,
    });
  }

  it("returns one persisted transcript and preserves replay identity", async () => {
    recordPort.mockResolvedValue({
      companyId,
      outcome: "replayed",
      roleBrainId,
      roleId,
      transcriptId,
      versionNumber: 2,
      wasReplayed: true,
    });

    await expect(recordRoleTranscript(port, command())).resolves.toEqual({
      ok: true,
      transcript: {
        companyId,
        roleBrainId,
        roleId,
        transcriptId,
        versionNumber: 2,
        wasReplayed: true,
      },
    });
    expect(recordPort).toHaveBeenCalledWith(command());
  });

  it("rejects malformed and mixed-source commands before persistence", async () => {
    await expect(
      recordRoleTranscript(port, {
        ...command(),
        artifact: {
          bucket: "intake-transcripts",
          id: "00000000-0000-4000-8000-000000000901",
          mediaType: "text/plain",
          objectPath: `${companyId}/${roleId}/00000000-0000-4000-8000-000000000901/transcript.txt`,
          originalFilename: "intake.txt",
          sha256: checksum,
          sizeBytes: 24,
        },
      }),
    ).resolves.toEqual({
      error: {
        code: "role_brain_invalid_request",
        kind: "validation",
      },
      ok: false,
    });
    expect(recordPort).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "role_brain_forbidden", "forbidden"],
    ["idempotency_conflict", "role_brain_idempotency_conflict", "conflict"],
    ["invalid_request", "role_brain_invalid_request", "validation"],
    ["role_not_found", "role_brain_role_not_found", "not_found"],
  ] as const)(
    "maps %s without leaking adapter detail",
    async (outcome, code, kind) => {
      recordPort.mockResolvedValue({ outcome });
      await expect(recordRoleTranscript(port, command())).resolves.toEqual({
        error: { code, kind },
        ok: false,
      });
    },
  );

  it("loads only the A2 workspace projection", async () => {
    const workspace = Object.freeze({
      companyId,
      currentVersion: null,
      currentVersionId: null,
      generation: null,
      latestApprovedVersionId: null,
      lockVersion: 0,
      roleBrainId,
      roleId,
      transcripts: Object.freeze([]),
    });
    loadPort.mockResolvedValue({ outcome: "loaded", workspace });

    await expect(
      loadRoleBrainWorkspace(port, { ...actor, roleId }),
    ).resolves.toEqual({ ok: true, workspace });
    expect(loadPort).toHaveBeenCalledWith({ ...actor, roleId });
  });

  it("fails a malformed workspace identity before the port", async () => {
    await expect(
      loadRoleBrainWorkspace(port, { ...actor, roleId: "not-a-role" }),
    ).resolves.toEqual({
      error: { code: "role_brain_forbidden", kind: "forbidden" },
      ok: false,
    });
    expect(loadPort).not.toHaveBeenCalled();
  });
});
