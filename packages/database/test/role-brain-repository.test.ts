import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createRoleBrainRepository,
  type RoleBrainQueryExecutor,
} from "../src/role-brain-repository.ts";

const actor = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
});
const roleId = "00000000-0000-4000-8000-000000000301";
const companyId = "00000000-0000-4000-8000-000000000401";
const roleBrainId = "00000000-0000-4000-8000-000000000501";
const transcriptId = "00000000-0000-4000-8000-000000000601";
const lineId = "00000000-0000-4000-8000-000000000701";

describe("Role Brain database repository", () => {
  let execute: ReturnType<typeof vi.fn<RoleBrainQueryExecutor>>;

  beforeEach(() => {
    execute = vi.fn<RoleBrainQueryExecutor>();
  });

  it("maps the exact protected transcript command result", async () => {
    execute.mockResolvedValueOnce([
      {
        companyId,
        outcome: "created",
        roleBrainId,
        roleId,
        transcriptId,
        versionNumber: 1,
        wasReplayed: false,
      },
    ]);
    const repository = createRoleBrainRepository(execute);

    await expect(
      repository.recordRoleTranscript({
        ...actor,
        artifact: null,
        callOccurredAt: null,
        capturedAt: new Date("2026-09-02T12:00:00.000Z"),
        contentChecksum: "a".repeat(64),
        correlationId: "00000000-0000-4000-8000-000000000801",
        idempotencyKey: "00000000-0000-4000-8000-000000000901",
        lines: [
          {
            contentChecksum: "b".repeat(64),
            lineNumber: 1,
            speakerLabel: null,
            startedOffsetMs: null,
            text: "Synthetic transcript",
          },
        ],
        rawText: "Synthetic transcript",
        roleId,
        sourceKind: "granola_paste",
      }),
    ).resolves.toEqual({
      companyId,
      outcome: "created",
      roleBrainId,
      roleId,
      transcriptId,
      versionNumber: 1,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      actor.actorMemberId,
      actor.actorAuthUserId,
      roleId,
      "granola_paste",
      "Synthetic transcript",
      null,
      null,
      null,
      null,
      null,
      "a".repeat(64),
      JSON.stringify([
        {
          contentChecksum: "b".repeat(64),
          lineNumber: 1,
          speakerLabel: null,
          startedOffsetMs: null,
          text: "Synthetic transcript",
        },
      ]),
      null,
      new Date("2026-09-02T12:00:00.000Z"),
      "00000000-0000-4000-8000-000000000901",
      "00000000-0000-4000-8000-000000000801",
    ]);
  });

  it("groups ordered transcript lines into the public workspace DTO", async () => {
    const capturedAt = new Date("2026-09-02T12:00:00.000Z");
    const createdAt = new Date("2026-09-02T12:00:01.000Z");
    execute.mockResolvedValueOnce([
      {
        companyId,
        currentVersionId: null,
        latestApprovedVersionId: null,
        lineId,
        lineNumber: 1,
        lineSpeakerLabel: "Manager",
        lineStartedOffsetMs: 1_000,
        lineText: "Remote in Canada",
        outcome: "loaded",
        roleBrainId,
        roleId,
        transcriptCallOccurredAt: null,
        transcriptCapturedAt: capturedAt,
        transcriptCreatedAt: createdAt,
        transcriptId,
        transcriptLineCount: 1,
        transcriptMediaType: "text/vtt",
        transcriptSourceKind: "granola_upload",
        transcriptVersionNumber: 2,
      },
    ]);
    execute.mockResolvedValueOnce([
      {
        companyId,
        currentVersionCreatedAt: null,
        currentVersionId: null,
        currentVersionNumber: null,
        currentVersionSource: null,
        evidenceLineId: null,
        evidenceLineNumber: null,
        evidenceSpeakerLabel: null,
        evidenceText: null,
        generationCreatedAt: null,
        generationErrorCode: null,
        generationJobId: null,
        generationStatus: null,
        generationTranscriptId: null,
        itemCreatedByMemberId: null,
        itemDisplayText: null,
        itemExemptionReason: null,
        itemId: null,
        itemOrdinal: null,
        itemOriginKind: null,
        itemParentId: null,
        itemSection: null,
        itemStableKey: null,
        latestApprovedVersionId: null,
        lockVersion: 0n,
        outcome: "loaded",
        roleBrainId,
        roleId,
        sectionCoverage: null,
      },
    ]);

    await expect(
      createRoleBrainRepository(execute).loadRoleBrainWorkspace({
        ...actor,
        roleId,
      }),
    ).resolves.toEqual({
      outcome: "loaded",
      workspace: {
        companyId,
        currentVersion: null,
        currentVersionId: null,
        generation: null,
        latestApprovedVersionId: null,
        lockVersion: 0,
        roleBrainId,
        roleId,
        transcripts: [
          {
            callOccurredAt: null,
            capturedAt,
            createdAt,
            lineCount: 1,
            lines: [
              {
                id: lineId,
                lineNumber: 1,
                speakerLabel: "Manager",
                startedOffsetMs: 1_000,
                text: "Remote in Canada",
              },
            ],
            mediaType: "text/vtt",
            sourceKind: "granola_upload",
            transcriptId,
            versionNumber: 2,
          },
        ],
      },
    });
  });

  it("rejects extra adapter fields and replaces the underlying failure", async () => {
    execute.mockResolvedValue([
      {
        companyId: null,
        currentVersionId: null,
        extra: "leak",
        latestApprovedVersionId: null,
        lineId: null,
        lineNumber: null,
        lineSpeakerLabel: null,
        lineStartedOffsetMs: null,
        lineText: null,
        outcome: "actor_forbidden",
        roleBrainId: null,
        roleId: null,
        transcriptCallOccurredAt: null,
        transcriptCapturedAt: null,
        transcriptCreatedAt: null,
        transcriptId: null,
        transcriptLineCount: null,
        transcriptMediaType: null,
        transcriptSourceKind: null,
        transcriptVersionNumber: null,
      },
    ]);
    const safeError = new Error("safe database failure");

    await expect(
      createRoleBrainRepository(
        execute,
        () => safeError,
      ).loadRoleBrainWorkspace({ ...actor, roleId }),
    ).rejects.toBe(safeError);
  });
});
