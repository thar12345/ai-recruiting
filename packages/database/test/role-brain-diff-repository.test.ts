import { describe, expect, it, vi } from "vitest";

import {
  createRoleBrainDiffRepository,
  type RoleBrainDiffQueryExecutor,
} from "../src/role-brain-diff-repository.js";

const ids = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000201",
  actorMemberId: "00000000-0000-4000-8000-000000000101",
  aiRunId: "00000000-0000-4000-8000-000000000901",
  baseVersionId: "00000000-0000-4000-8000-000000000701",
  changeSetId: "00000000-0000-4000-8000-000000000902",
  claimToken: "00000000-0000-4000-8000-000000000905",
  companyId: "00000000-0000-4000-8000-000000000401",
  correlationId: "00000000-0000-4000-8000-000000000801",
  evidenceLineId: "00000000-0000-4000-8000-000000000602",
  idempotencyKey: "00000000-0000-4000-8000-000000000802",
  jobId: "00000000-0000-4000-8000-000000000803",
  outboxEventId: "00000000-0000-4000-8000-000000000804",
  promptVersionId: "00000000-0000-4000-8000-000000000903",
  proposalId: "00000000-0000-4000-8000-000000000904",
  roleBrainId: "00000000-0000-4000-8000-000000000501",
  roleId: "00000000-0000-4000-8000-000000000301",
  transcriptId: "00000000-0000-4000-8000-000000000601",
} as const;

const request = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  correlationId: ids.correlationId,
  expectedCurrentVersionId: ids.baseVersionId,
  expectedLockVersion: 2,
  idempotencyKey: ids.idempotencyKey,
  roleId: ids.roleId,
  transcriptId: ids.transcriptId,
} as const;

describe("Role Brain diff repository", () => {
  it("maps a PII-free protected request result", async () => {
    const execute = vi.fn<RoleBrainDiffQueryExecutor>().mockResolvedValue([
      {
        aiRunId: ids.aiRunId,
        changeSetId: ids.changeSetId,
        companyId: ids.companyId,
        jobId: ids.jobId,
        outboxEventId: ids.outboxEventId,
        outcome: "created",
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
        wasReplayed: false,
      },
    ]);

    await expect(
      createRoleBrainDiffRepository(execute).requestRoleBrainDiff(request),
    ).resolves.toEqual({
      aiRunId: ids.aiRunId,
      changeSetId: ids.changeSetId,
      companyId: ids.companyId,
      jobId: ids.jobId,
      outboxEventId: ids.outboxEventId,
      outcome: "created",
      roleId: ids.roleId,
      transcriptId: ids.transcriptId,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("maps the worker claim and preserves content only in the sensitive claim", async () => {
    const execute = vi.fn<RoleBrainDiffQueryExecutor>().mockResolvedValue([
      {
        aiRunId: ids.aiRunId,
        baseItems: [
          {
            displayText: "TypeScript",
            ordinal: 0,
            section: "must_have",
            stableKey: "must_have:1",
          },
        ],
        baseVersionId: ids.baseVersionId,
        baseVersionNumber: 1,
        changeSetId: ids.changeSetId,
        claimToken: ids.claimToken,
        companyId: ids.companyId,
        jobId: ids.jobId,
        model: "gpt-test",
        outcome: "claimed",
        outputSchema: { type: "object" },
        promptTemplate: "Compare the inputs.",
        promptVersionId: ids.promptVersionId,
        roleBrainId: ids.roleBrainId,
        roleId: ids.roleId,
        schemaVersion: 1,
        transcriptId: ids.transcriptId,
        transcriptLines: [
          {
            id: ids.evidenceLineId,
            lineNumber: 1,
            speakerLabel: "Hiring manager",
            text: "Kotlin replaces TypeScript.",
          },
        ],
      },
    ]);

    await expect(
      createRoleBrainDiffRepository(execute).claimRoleBrainDiff(
        ids.jobId,
        ids.claimToken,
      ),
    ).resolves.toMatchObject({
      claim: {
        baseVersion: { id: ids.baseVersionId, versionNumber: 1 },
        changeSetId: ids.changeSetId,
        claimToken: ids.claimToken,
        transcript: { id: ids.transcriptId },
      },
      outcome: "claimed",
    });
  });

  it("groups proposals and evidence in deterministic workspace order", async () => {
    const common = {
      actionState: "retry_exact",
      appliedVersionId: null,
      baseVersionId: ids.baseVersionId,
      brainLockVersion: 2n,
      changeSetCreatedAt: new Date("2026-09-02T18:00:00.000Z"),
      changeSetErrorCode: null,
      changeSetId: ids.changeSetId,
      changeSetLockVersion: 1n,
      changeSetStatus: "reviewable",
      changeSetTranscriptId: ids.transcriptId,
      currentVersionId: ids.baseVersionId,
      currentVersionTranscriptId: "00000000-0000-4000-8000-000000000600",
      latestTranscriptId: ids.transcriptId,
      outcome: "loaded",
      recoveryOutcome: "loaded",
      retryAttemptNumber: 1n,
      retryChangeSetId: ids.changeSetId,
      roleId: ids.roleId,
    } as const;
    const execute = vi.fn<RoleBrainDiffQueryExecutor>().mockResolvedValue([
      {
        ...common,
        beforeDisplayText: "TypeScript",
        evidenceLineId: ids.evidenceLineId,
        evidenceLineNumber: 1,
        evidenceSpeakerLabel: "Hiring manager",
        evidenceText: "Kotlin replaces TypeScript.",
        proposalDecision: "pending",
        proposalId: ids.proposalId,
        proposalOperation: "change",
        proposalOrdinal: 0,
        proposalSection: "must_have",
        proposedDisplayText: "Kotlin",
        targetStableKey: "must_have:1",
      },
    ]);

    await expect(
      createRoleBrainDiffRepository(execute).loadRoleBrainDiffWorkspace({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        roleId: ids.roleId,
      }),
    ).resolves.toMatchObject({
      outcome: "loaded",
      workspace: {
        latestChangeSet: {
          proposals: [
            {
              beforeDisplayText: "TypeScript",
              evidence: [{ lineNumber: 1 }],
              operation: "change",
              proposedDisplayText: "Kotlin",
            },
          ],
          status: "reviewable",
        },
        recovery: {
          action: "retry_exact",
          retryChangeSetId: ids.changeSetId,
        },
      },
    });
  });

  it("maps an exact terminal retry successor", async () => {
    const execute = vi.fn<RoleBrainDiffQueryExecutor>().mockResolvedValue([
      {
        aiRunId: ids.aiRunId,
        changeSetId: ids.changeSetId,
        companyId: ids.companyId,
        jobId: ids.jobId,
        outboxEventId: ids.outboxEventId,
        outcome: "created",
        roleId: ids.roleId,
        transcriptId: ids.transcriptId,
        wasReplayed: false,
      },
    ]);

    await expect(
      createRoleBrainDiffRepository(execute).retryRoleBrainDiff({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        correlationId: ids.correlationId,
        expectedCurrentVersionId: ids.baseVersionId,
        expectedLockVersion: 2,
        idempotencyKey: ids.idempotencyKey,
        predecessorChangeSetId: ids.changeSetId,
        roleId: ids.roleId,
      }),
    ).resolves.toMatchObject({
      outcome: "created",
      transcriptId: ids.transcriptId,
    });
  });

  it("rejects malformed database result shapes through the safe error", async () => {
    const execute = vi
      .fn<RoleBrainDiffQueryExecutor>()
      .mockResolvedValue([
        { outcome: "created", rawTranscript: "must never cross this adapter" },
      ]);
    const unavailable = new Error("safe database error");

    await expect(
      createRoleBrainDiffRepository(
        execute,
        () => unavailable,
      ).requestRoleBrainDiff(request),
    ).rejects.toBe(unavailable);
  });

  it("maps no-version all-rejected application and idempotent decisions", async () => {
    const execute = vi
      .fn<RoleBrainDiffQueryExecutor>()
      .mockResolvedValueOnce([
        {
          decision: "rejected",
          lockVersion: 4n,
          outcome: "replayed",
          proposalId: ids.proposalId,
        },
      ])
      .mockResolvedValueOnce([
        {
          acceptedCount: 0,
          outcome: "applied",
          versionId: null,
          versionNumber: null,
        },
      ]);
    const repository = createRoleBrainDiffRepository(execute);

    await expect(
      repository.decideRoleBrainDiff({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        changeSetId: ids.changeSetId,
        correlationId: ids.correlationId,
        decision: "rejected",
        expectedLockVersion: 4,
        proposalId: ids.proposalId,
        roleId: ids.roleId,
      }),
    ).resolves.toEqual({
      decision: "rejected",
      lockVersion: 4,
      outcome: "replayed",
      proposalId: ids.proposalId,
    });
    await expect(
      repository.applyRoleBrainDiff({
        actorAuthUserId: ids.actorAuthUserId,
        actorMemberId: ids.actorMemberId,
        changeSetId: ids.changeSetId,
        correlationId: ids.correlationId,
        expectedLockVersion: 4,
        roleId: ids.roleId,
      }),
    ).resolves.toEqual({
      acceptedCount: 0,
      outcome: "applied",
      versionId: null,
      versionNumber: null,
    });
  });
});
