import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  submitRoleTranscriptForExtraction,
  type RoleTranscriptExtractionPort,
  type SubmitRoleTranscriptForExtractionCommand,
} from "../src/index.js";

const ids = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
  aiRunId: "00000000-0000-4000-8000-000000000901",
  changeSetId: "00000000-0000-4000-8000-000000000a01",
  companyId: "00000000-0000-4000-8000-000000000401",
  correlationId: "00000000-0000-4000-8000-000000000801",
  extractionKey: "00000000-0000-4000-8000-000000000803",
  idempotencyKey: "00000000-0000-4000-8000-000000000802",
  jobId: "00000000-0000-4000-8000-000000000804",
  outboxEventId: "00000000-0000-4000-8000-000000000805",
  roleBrainId: "00000000-0000-4000-8000-000000000501",
  roleId: "00000000-0000-4000-8000-000000000301",
  transcriptId: "00000000-0000-4000-8000-000000000601",
  versionId: "00000000-0000-4000-8000-000000000902",
} as const;

const checksum = "a".repeat(64);

const command: SubmitRoleTranscriptForExtractionCommand = Object.freeze({
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  artifact: null,
  callOccurredAt: null,
  capturedAt: new Date("2026-11-16T12:00:00.000Z"),
  contentChecksum: checksum,
  correlationId: ids.correlationId,
  extractionIdempotencyKey: ids.extractionKey,
  idempotencyKey: ids.idempotencyKey,
  lines: Object.freeze([
    Object.freeze({
      contentChecksum: checksum,
      lineNumber: 1,
      speakerLabel: "Manager",
      startedOffsetMs: null,
      text: "TypeScript is required.",
    }),
  ]),
  rawText: "Manager: TypeScript is required.",
  roleId: ids.roleId,
  sourceKind: "granola_paste",
});

function workspace(currentVersionId: string | null, lockVersion = 4) {
  return {
    outcome: "loaded" as const,
    workspace: {
      companyId: ids.companyId,
      currentVersion: null,
      currentVersionId,
      generation: null,
      latestApprovedVersionId: null,
      lockVersion,
      roleBrainId: ids.roleBrainId,
      roleId: ids.roleId,
      transcripts: [],
    },
  };
}

describe("submitRoleTranscriptForExtraction", () => {
  let port: {
    [K in keyof RoleTranscriptExtractionPort]: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    port = {
      applyRoleBrainDiff: vi.fn(),
      claimRoleBrainDiff: vi.fn(),
      claimRoleBrainGeneration: vi.fn(),
      completeRoleBrainDiff: vi.fn(),
      completeRoleBrainGeneration: vi.fn(),
      deadLetterRoleBrainDiff: vi.fn(),
      deadLetterRoleBrainGeneration: vi.fn(),
      decideRoleBrainDiff: vi.fn(),
      failRoleBrainDiff: vi.fn(),
      failRoleBrainGeneration: vi.fn(),
      loadRoleBrainDiffWorkspace: vi.fn(),
      loadRoleBrainWorkspace: vi.fn().mockResolvedValue(workspace(null)),
      recordRoleTranscript: vi.fn().mockResolvedValue({
        companyId: ids.companyId,
        outcome: "created",
        roleBrainId: ids.roleBrainId,
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
        versionNumber: 2,
        wasReplayed: false,
      }),
      requestRoleBrainDiff: vi.fn().mockResolvedValue({
        aiRunId: ids.aiRunId,
        changeSetId: ids.changeSetId,
        companyId: ids.companyId,
        jobId: ids.jobId,
        outboxEventId: ids.outboxEventId,
        outcome: "created",
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
        wasReplayed: false,
      }),
      requestRoleBrainGeneration: vi.fn().mockResolvedValue({
        aiRunId: ids.aiRunId,
        companyId: ids.companyId,
        jobId: ids.jobId,
        outboxEventId: ids.outboxEventId,
        outcome: "created",
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
        wasReplayed: false,
      }),
      retryRoleBrainDiff: vi.fn(),
    };
  });

  const submit = () =>
    submitRoleTranscriptForExtraction(
      port as unknown as RoleTranscriptExtractionPort,
      command,
    );

  const transcript = {
    id: ids.transcriptId,
    versionNumber: 2,
    wasReplayed: false,
  };

  it("records the transcript, then queues the first Role Brain when the Role has none", async () => {
    await expect(submit()).resolves.toEqual({
      extraction: {
        jobId: ids.jobId,
        kind: "generation",
        outboxEventId: ids.outboxEventId,
      },
      ok: true,
      transcript,
    });

    expect(port.recordRoleTranscript).toHaveBeenCalledOnce();
    expect(port.recordRoleTranscript.mock.calls[0]?.[0]).not.toHaveProperty(
      "extractionIdempotencyKey",
    );
    expect(port.recordRoleTranscript.mock.invocationCallOrder[0]).toBeLessThan(
      port.loadRoleBrainWorkspace.mock.invocationCallOrder[0]!,
    );
    expect(port.requestRoleBrainGeneration).toHaveBeenCalledWith({
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      correlationId: ids.correlationId,
      idempotencyKey: ids.extractionKey,
      roleId: ids.roleId,
      transcriptId: ids.transcriptId,
    });
    expect(port.requestRoleBrainDiff).not.toHaveBeenCalled();
  });

  it("requests a refinement against the current version and lock when a Role Brain exists", async () => {
    port.loadRoleBrainWorkspace.mockResolvedValue(workspace(ids.versionId, 7));

    await expect(submit()).resolves.toEqual({
      extraction: {
        changeSetId: ids.changeSetId,
        jobId: ids.jobId,
        kind: "refinement",
        outboxEventId: ids.outboxEventId,
      },
      ok: true,
      transcript,
    });

    expect(port.requestRoleBrainDiff).toHaveBeenCalledWith({
      actorAuthUserId: ids.actorAuthUserId,
      actorMemberId: ids.actorMemberId,
      correlationId: ids.correlationId,
      expectedCurrentVersionId: ids.versionId,
      expectedLockVersion: 7,
      idempotencyKey: ids.extractionKey,
      roleId: ids.roleId,
      transcriptId: ids.transcriptId,
    });
    expect(port.requestRoleBrainGeneration).not.toHaveBeenCalled();
  });

  it("reports a replayed transcript and a replayed job", async () => {
    port.recordRoleTranscript.mockResolvedValue({
      companyId: ids.companyId,
      outcome: "replayed",
      roleBrainId: ids.roleBrainId,
      roleId: ids.roleId,
      transcriptId: ids.transcriptId,
      versionNumber: 2,
      wasReplayed: true,
    });
    port.requestRoleBrainGeneration.mockResolvedValue({
      aiRunId: ids.aiRunId,
      companyId: ids.companyId,
      jobId: ids.jobId,
      outboxEventId: ids.outboxEventId,
      outcome: "replayed",
      roleId: ids.roleId,
      transcriptId: ids.transcriptId,
      wasReplayed: true,
    });

    await expect(submit()).resolves.toMatchObject({
      extraction: { jobId: ids.jobId, kind: "generation" },
      ok: true,
      transcript: { versionNumber: 2, wasReplayed: true },
    });
  });

  it.each([
    ["role_brain_forbidden", "forbidden", "actor_forbidden"],
    ["role_brain_role_not_found", "not_found", "role_not_found"],
    ["role_brain_idempotency_conflict", "conflict", "idempotency_conflict"],
    ["role_brain_invalid_request", "validation", "invalid_request"],
  ] as const)(
    "returns %s and requests nothing when the transcript is refused",
    async (code, kind, outcome) => {
      port.recordRoleTranscript.mockResolvedValue({ outcome });

      await expect(submit()).resolves.toEqual({
        error: { code, kind },
        ok: false,
      });
      expect(port.loadRoleBrainWorkspace).not.toHaveBeenCalled();
      expect(port.requestRoleBrainGeneration).not.toHaveBeenCalled();
      expect(port.requestRoleBrainDiff).not.toHaveBeenCalled();
    },
  );

  it("refuses an invalid transcript before any port is called", async () => {
    const result = await submitRoleTranscriptForExtraction(
      port as unknown as RoleTranscriptExtractionPort,
      { ...command, lines: [] },
    );

    expect(result).toEqual({
      error: { code: "role_brain_invalid_request", kind: "validation" },
      ok: false,
    });
    expect(port.recordRoleTranscript).not.toHaveBeenCalled();
  });

  it.each([
    ["prompt_unavailable", "unavailable"],
    ["idempotency_conflict", "conflict"],
    ["role_not_found", "not_found"],
    ["actor_forbidden", "forbidden"],
    ["transcript_not_found", "not_found"],
  ] as const)(
    "keeps the recorded transcript and reports not_requested when generation answers %s",
    async (outcome, code) => {
      port.requestRoleBrainGeneration.mockResolvedValue({ outcome });

      await expect(submit()).resolves.toEqual({
        extraction: { code, kind: "not_requested" },
        ok: true,
        transcript,
      });
    },
  );

  it.each([
    ["prompt_unavailable", "unavailable"],
    ["brain_empty", "unavailable"],
    ["stale", "conflict"],
    ["transcript_not_newer", "conflict"],
    ["idempotency_conflict", "conflict"],
    ["role_not_found", "not_found"],
    ["actor_forbidden", "forbidden"],
    ["transcript_not_found", "not_found"],
  ] as const)(
    "keeps the recorded transcript and reports not_requested when the diff answers %s",
    async (outcome, code) => {
      port.loadRoleBrainWorkspace.mockResolvedValue(workspace(ids.versionId));
      port.requestRoleBrainDiff.mockResolvedValue({ outcome });

      await expect(submit()).resolves.toEqual({
        extraction: { code, kind: "not_requested" },
        ok: true,
        transcript,
      });
    },
  );

  it.each([
    ["actor_forbidden", "forbidden"],
    ["role_not_found", "not_found"],
  ] as const)(
    "reports not_requested when the workspace read answers %s after the record",
    async (outcome, code) => {
      port.loadRoleBrainWorkspace.mockResolvedValue({ outcome });

      await expect(submit()).resolves.toEqual({
        extraction: { code, kind: "not_requested" },
        ok: true,
        transcript,
      });
      expect(port.requestRoleBrainGeneration).not.toHaveBeenCalled();
    },
  );

  it("reports not_requested when the request port throws, never an error that hides the record", async () => {
    port.requestRoleBrainGeneration.mockRejectedValue(new Error("boom"));

    await expect(submit()).resolves.toEqual({
      extraction: { code: "unavailable", kind: "not_requested" },
      ok: true,
      transcript,
    });
  });

  it("reports not_requested when the workspace read throws", async () => {
    port.loadRoleBrainWorkspace.mockRejectedValue(new Error("boom"));

    await expect(submit()).resolves.toMatchObject({
      extraction: { code: "unavailable", kind: "not_requested" },
      ok: true,
    });
  });

  it("does not request extraction with a malformed extraction key", async () => {
    const result = await submitRoleTranscriptForExtraction(
      port as unknown as RoleTranscriptExtractionPort,
      { ...command, extractionIdempotencyKey: "not-a-uuid" },
    );

    expect(result).toMatchObject({
      extraction: { code: "conflict", kind: "not_requested" },
      ok: true,
    });
    expect(port.requestRoleBrainGeneration).not.toHaveBeenCalled();
  });

  it("lets a record port that throws reach the caller, which replays under the same key", async () => {
    port.recordRoleTranscript.mockRejectedValue(new Error("down"));

    await expect(submit()).rejects.toThrow("down");
    expect(port.requestRoleBrainGeneration).not.toHaveBeenCalled();
  });
});
