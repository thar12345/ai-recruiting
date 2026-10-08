import { describe, expect, it, vi } from "vitest";
import { candidatePipelineStates } from "@provena/domain";

import {
  createCandidateReviewRepository,
  type CandidateReviewQueryExecutor,
} from "../src/candidate-review-repository.js";

const ids = {
  actorAuthUserId: "11111111-1111-4111-8111-111111111111",
  actorMemberId: "22222222-2222-4222-8222-222222222222",
  roleId: "33333333-3333-4333-8333-333333333333",
  runId: "44444444-4444-4444-8444-444444444444",
  resultId: "55555555-5555-4555-8555-555555555555",
  strategyVersionId: "66666666-6666-4666-8666-666666666666",
  profileSnapshotId: "77777777-7777-4777-8777-777777777777",
  candidacyId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  evaluationId: "88888888-8888-4888-8888-888888888888",
  criterionId: "99999999-9999-4999-8999-999999999999",
};
const command = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  roleId: ids.roleId,
  runId: ids.runId,
  resultId: ids.resultId,
};
const safeError = "The candidate review is unavailable.";
function repository(rows: unknown) {
  const execute = vi.fn<CandidateReviewQueryExecutor>().mockResolvedValue(rows);
  return {
    execute,
    port: createCandidateReviewRepository(execute, () => new Error(safeError)),
  };
}
function queue(overrides: Record<string, unknown> = {}) {
  return {
    runId: ids.runId,
    runNumber: 2,
    runStatus: "completed",
    strategyVersionId: ids.strategyVersionId,
    storedCount: 60,
    pendingCount: 55,
    approvedCount: 2,
    rejectedCount: 1,
    skippedCount: 1,
    unavailableCount: 1,
    readyCount: 2,
    pass: "pending",
    afterResultId: null,
    recoveryAfterResultId: null,
    selectedResultId: ids.resultId,
    selectedReviewable: true,
    selectedPosition: 55,
    previousResultId: ids.criterionId,
    nextResultId: null,
    ...overrides,
  };
}
function detail(overrides: Record<string, unknown> = {}) {
  return {
    resultId: ids.resultId,
    runId: ids.runId,
    runNumber: 2,
    strategyVersionId: ids.strategyVersionId,
    strategyVersionNumber: 3,
    profileSnapshotId: ids.profileSnapshotId,
    candidacyId: ids.candidacyId,
    pipelineState: "surfaced",
    candidacyLockVersion: "0",
    reviewDisposition: "pending",
    approvalAvailability: { available: true, reason: null },
    rejectionReasons: {
      standardCatalogVersion: 1,
      standards: [
        "too_senior",
        "too_junior",
        "wrong_industry",
        "tenure_too_long",
        "already_done_exact_role",
      ],
      brainVersionId: null,
      brain: [],
    },
    decision: null,
    latestSkip: null,
    profileSchemaVersion: 2,
    profile: {
      fullName: "Synthetic Candidate",
      headline: "Stored profile headline",
      linkedinUrl: "https://www.linkedin.com/in/synthetic-candidate",
      currentEmployment: [],
      pastEmployment: [],
      schools: [],
    },
    observedAt: "2026-09-20T12:34:56.000Z",
    matchScore: "72.5",
    signalScores: {
      schemaVersion: 1,
      criteria: [],
      judgementPending: 0,
      facts: {
        tenure: { averageMonths: 24, currentMonths: 12, employers: 3 },
        trajectory: { label: "steady", promotions: 1, spanMonths: 60 },
      },
    },
    evaluation: {
      id: ids.evaluationId,
      evaluationKind: "judgement",
      score: "80.5",
      tier: 1,
      rankingReason: "Saved model assessment.",
      criteria: [criterion()],
    },
    ...overrides,
  };
}
function criterion(overrides: Record<string, unknown> = {}) {
  return {
    criterionId: ids.criterionId,
    label: "Relevant experience",
    outcome: "matched",
    scoreContribution: "10",
    explanation: "The saved profile supports this criterion.",
    evidence: { employment: ["Synthetic Company"] },
    ...overrides,
  };
}

describe("candidate review queue database boundary", () => {
  it("retains whole-run counts and the final candidate without inventing a next candidate", async () => {
    const value = queue();
    const { port, execute } = repository([
      { outcome: "loaded", queueJson: value },
    ]);
    await expect(port.loadCandidateReviewQueue(command)).resolves.toEqual({
      outcome: "loaded",
      queue: value,
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      command.actorMemberId,
      command.actorAuthUserId,
      command.roleId,
      command.runId,
      command.resultId,
      "pending",
      null,
    ]);
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "result_not_found",
  ])("preserves %s without exposing an unrelated queue", async (outcome) => {
    const { port } = repository([{ outcome, queueJson: null }]);
    await expect(port.loadCandidateReviewQueue(command)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    "empty_run",
    "no_reviewable_candidates",
    "no_pending_candidates",
    "selected_not_reviewable",
    "run_not_finished",
  ])("keeps %s distinct", async (outcome) => {
    const value = queue({ selectedReviewable: false });
    const { port } = repository([{ outcome, queueJson: value }]);
    await expect(port.loadCandidateReviewQueue(command)).resolves.toEqual({
      outcome,
      queue: value,
    });
  });

  it("refuses malformed input before issuing a query", async () => {
    const { port, execute } = repository([]);
    await expect(
      port.loadCandidateReviewQueue({ ...command, runId: "not-a-uuid" }),
    ).resolves.toEqual({ outcome: "run_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(["empty_run", "no_reviewable_candidates", "no_pending_candidates"])(
    "allows %s without a selected target or ordinal",
    async (outcome) => {
      const value = queue({
        pendingCount: 0,
        selectedResultId: null,
        selectedReviewable: false,
        selectedPosition: null,
        previousResultId: null,
        nextResultId: null,
      });
      const { port } = repository([{ outcome, queueJson: value }]);
      await expect(
        port.loadCandidateReviewQueue({ ...command, resultId: null }),
      ).resolves.toEqual({ outcome, queue: value });
    },
  );

  it("preserves an unfinished run without pretending a candidate has been selected", async () => {
    const value = queue({
      runStatus: "evaluating",
      selectedResultId: null,
      selectedReviewable: false,
      selectedPosition: null,
      previousResultId: null,
      nextResultId: null,
    });
    const { port } = repository([
      { outcome: "run_not_finished", queueJson: value },
    ]);
    await expect(port.loadCandidateReviewQueue(command)).resolves.toEqual({
      outcome: "run_not_finished",
      queue: value,
    });
  });

  it.each([
    ["another run", { runId: ids.roleId }],
    ["another explicit candidate", { selectedResultId: ids.criterionId }],
    ["negative count", { pendingCount: -1 }],
    ["fractional count", { storedCount: 1.5 }],
    ["unknown run state", { runStatus: "imaginary" }],
    ["malformed next candidate", { nextResultId: "not-a-uuid" }],
    ["negative position", { selectedPosition: -1 }],
  ])("rejects %s", async (_label, overrides) => {
    const { port } = repository([
      { outcome: "loaded", queueJson: queue(overrides) },
    ]);
    await expect(port.loadCandidateReviewQueue(command)).rejects.toThrow(
      safeError,
    );
  });

  it.each([
    [],
    [{ outcome: "loaded", queueJson: null }],
    [{ outcome: "invented", queueJson: queue() }],
    [{ outcome: "actor_forbidden", queueJson: queue() }],
    [
      { outcome: "loaded", queueJson: queue() },
      { outcome: "loaded", queueJson: queue() },
    ],
  ])("rejects malformed result envelope %#", async (...rows) => {
    const { port } = repository(rows);
    await expect(port.loadCandidateReviewQueue(command)).rejects.toThrow(
      safeError,
    );
  });
});

describe("candidate review detail database boundary", () => {
  it("decodes the exact result's profile, observation time and separate assessment", async () => {
    const value = detail();
    const { port } = repository([{ outcome: "loaded", detailJson: value }]);
    const result = await port.loadCandidateReviewDetail(command);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.detail).toMatchObject({
      resultId: ids.resultId,
      runId: ids.runId,
      profileSnapshotId: ids.profileSnapshotId,
      strategyVersionNumber: 3,
      observedAt: new Date("2026-09-20T12:34:56.000Z"),
      matchScore: 72.5,
      evaluation: {
        score: 80.5,
        tier: 1,
        criteria: [{ scoreContribution: 10 }],
      },
      profile: {
        fullName: "Synthetic Candidate",
        headline: "Stored profile headline",
      },
    });
  });

  it("preserves incomplete scoring and never invents a tier", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({ matchScore: null, evaluation: null }),
      },
    ]);
    const result = await port.loadCandidateReviewDetail(command);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.detail.matchScore).toBeNull();
    expect(result.detail.evaluation).toBeNull();
  });

  it("reads complete not-ranked evidence without inventing a score, tier or AI judgement", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({
          matchScore: null,
          evaluation: {
            id: ids.evaluationId,
            evaluationKind: "not_ranked",
            score: null,
            tier: null,
            rankingReason: "no_scorable_ranking_criteria",
            criteria: [],
          },
        }),
      },
    ]);
    const result = await port.loadCandidateReviewDetail(command);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.detail.evaluation).toMatchObject({
      evaluationKind: "not_ranked",
      score: null,
      tier: null,
      criteria: [],
    });
  });

  it.each([null, "72.5"])(
    "reads checklist evidence with score %s and its saved tier",
    async (score) => {
      const { port } = repository([
        {
          outcome: "loaded",
          detailJson: detail({
            matchScore: score,
            evaluation: {
              id: ids.evaluationId,
              evaluationKind: "checklist",
              score,
              tier: 1,
              rankingReason: "checklist_match",
              criteria: [],
            },
          }),
        },
      ]);
      await expect(
        port.loadCandidateReviewDetail(command),
      ).resolves.toMatchObject({
        outcome: "loaded",
        detail: {
          matchScore: score === null ? null : Number(score),
          evaluation: {
            evaluationKind: "checklist",
            score: score === null ? null : Number(score),
            tier: 1,
          },
        },
      });
    },
  );

  it.each([
    ["a third tier", null, 3],
    ["a score above 100", "101", 1],
  ])("rejects a checklist with %s", async (_label, score, tier) => {
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({
          matchScore: null,
          evaluation: {
            id: ids.evaluationId,
            evaluationKind: "checklist",
            score,
            tier,
            rankingReason: "checklist_match",
            criteria: [],
          },
        }),
      },
    ]);
    await expect(port.loadCandidateReviewDetail(command)).rejects.toThrow(
      safeError,
    );
  });

  it("can still render supported legacy profiles", async () => {
    const { port } = repository([
      { outcome: "loaded", detailJson: detail({ profileSchemaVersion: 1 }) },
    ]);
    await expect(
      port.loadCandidateReviewDetail(command),
    ).resolves.toMatchObject({
      outcome: "loaded",
      detail: { profileSchemaVersion: 1 },
    });
  });

  it("decodes v3 education evidence returned by the protected detail function", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({
          profileSchemaVersion: 3,
          profile: {
            schemaVersion: 3,
            fullName: "Synthetic Candidate",
            currentEmployment: [],
            pastEmployment: [],
            schools: [
              {
                degree: "Bachelor of Science",
                degreeTruncated: false,
                description: "Robotics lab",
                descriptionTruncated: false,
                location: "Toronto, Canada",
                locationTruncated: false,
                name: "Example University",
              },
            ],
            collectionEvidence: {
              currentEmployment: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 0,
              },
              pastEmployment: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 0,
              },
              schools: {
                invalidWithinLimitCount: 0,
                omittedByLimitCount: 0,
                receivedCount: 1,
              },
            },
          },
        }),
      },
    ]);
    await expect(
      port.loadCandidateReviewDetail(command),
    ).resolves.toMatchObject({
      outcome: "loaded",
      detail: {
        profileSchemaVersion: 3,
        profile: {
          schools: [
            {
              degree: "Bachelor of Science",
              description: "Robotics lab",
              location: "Toronto, Canada",
            },
          ],
        },
      },
    });
  });

  it("returns an explicit unsupported profile state", async () => {
    const { port } = repository([
      { outcome: "loaded", detailJson: detail({ profileSchemaVersion: 99 }) },
    ]);
    await expect(port.loadCandidateReviewDetail(command)).resolves.toEqual({
      outcome: "unsupported_profile",
    });
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "not_found",
    "inconsistent_evidence",
  ])("preserves %s", async (outcome) => {
    const { port } = repository([{ outcome, detailJson: null }]);
    await expect(port.loadCandidateReviewDetail(command)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    ["another result", { resultId: ids.criterionId }],
    ["another run", { runId: ids.roleId }],
    ["malformed snapshot", { profileSnapshotId: "broken" }],
    ["invalid observation time", { observedAt: "yesterday" }],
    ["score out of bounds", { matchScore: 101 }],
    [
      "untyped signal facts",
      { signalScores: { criteria: [], judgementPending: 0, facts: {} } },
    ],
    [
      "unknown signal schema",
      { signalScores: { ...detail().signalScores, schemaVersion: 9 } },
    ],
    [
      "negative signal pending count",
      { signalScores: { ...detail().signalScores, judgementPending: -1 } },
    ],
    [
      "invalid signal criterion",
      { signalScores: { ...detail().signalScores, criteria: [{}] } },
    ],
  ])("rejects %s", async (_label, overrides) => {
    const { port } = repository([
      { outcome: "loaded", detailJson: detail(overrides) },
    ]);
    await expect(port.loadCandidateReviewDetail(command)).rejects.toThrow(
      safeError,
    );
  });

  it.each([
    { outcome: "invented" },
    { criterionId: null },
    { label: null },
    { explanation: null },
    { scoreContribution: null },
    { scoreContribution: 101 },
  ])("rejects malformed judgement criterion %#", async (overrides) => {
    const evaluation = {
      ...detail().evaluation,
      criteria: [criterion(overrides)],
    };
    const { port } = repository([
      { outcome: "loaded", detailJson: detail({ evaluation }) },
    ]);
    await expect(port.loadCandidateReviewDetail(command)).rejects.toThrow(
      safeError,
    );
  });

  it("does not leak raw database errors", async () => {
    const execute = vi
      .fn<CandidateReviewQueryExecutor>()
      .mockRejectedValue(new Error("sensitive upstream payload"));
    const port = createCandidateReviewRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(port.loadCandidateReviewDetail(command)).rejects.toThrow(
      /^The candidate review is unavailable\.$/u,
    );
  });

  it.each(candidatePipelineStates)(
    "keeps a saved profile readable in pipeline state %s",
    async (pipelineState) => {
      const { port } = repository([
        {
          outcome: "loaded",
          detailJson: detail({
            pipelineState,
            reviewDisposition: "approved",
            candidacyLockVersion: "9007199254740993",
            approvalAvailability: {
              available: false,
              reason: "already_decided",
            },
          }),
        },
      ]);
      await expect(
        port.loadCandidateReviewDetail(command),
      ).resolves.toMatchObject({
        outcome: "loaded",
        detail: { pipelineState, candidacyLockVersion: "9007199254740993" },
      });
    },
  );

  it("keeps an unlinked saved profile readable with approval unavailable", async () => {
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({
          candidacyId: null,
          pipelineState: null,
          candidacyLockVersion: null,
          approvalAvailability: {
            available: false,
            reason: "candidate_changed",
          },
        }),
      },
    ]);
    await expect(
      port.loadCandidateReviewDetail(command),
    ).resolves.toMatchObject({
      outcome: "loaded",
      detail: { candidacyId: null, approvalAvailability: { available: false } },
    });
  });

  it("decodes exact persisted rejection source identity and text", async () => {
    const feedbackId = "abababab-abab-4aba-8aba-abababababab";
    const { port } = repository([
      {
        outcome: "loaded",
        detailJson: detail({
          decision: {
            id: ids.evaluationId,
            action: "reject",
            actorMemberId: ids.actorMemberId,
            occurredAt: "2026-09-21T00:00:00Z",
            feedback: {
              id: feedbackId,
              sourceKind: "brain",
              sourceCode: "role_brain_anti_pattern",
              sourceCatalogVersion: null,
              sourceItemId: ids.criterionId,
              sourceVersionId: ids.strategyVersionId,
              sourceStableKey: "moves_too_often",
              sourceText: "Moves too often for this team",
              note: "Observed repeated short stays",
            },
          },
        }),
      },
    ]);
    await expect(
      port.loadCandidateReviewDetail(command),
    ).resolves.toMatchObject({
      outcome: "loaded",
      detail: {
        decision: {
          action: "reject",
          feedback: {
            id: feedbackId,
            sourceText: "Moves too often for this team",
            note: "Observed repeated short stays",
          },
        },
      },
    });
  });

  it.each([
    ["unknown pipeline state", { pipelineState: "contacted" }],
    ["numeric version", { candidacyLockVersion: 1 }],
    ["version beyond bigint", { candidacyLockVersion: "9223372036854775808" }],
    ["unknown disposition", { reviewDisposition: "accepted" }],
    ["malformed candidacy", { candidacyId: "not-a-uuid" }],
    ["unlinked approval", { candidacyId: null }],
    ["missing approval lock", { candidacyLockVersion: null }],
    [
      "unknown reason",
      { approvalAvailability: { available: false, reason: "imaginary" } },
    ],
    [
      "available with refusal",
      { approvalAvailability: { available: true, reason: "suppressed" } },
    ],
    [
      "unavailable without reason",
      { approvalAvailability: { available: false, reason: null } },
    ],
    [
      "unknown decision",
      {
        decision: {
          id: ids.evaluationId,
          action: "accept",
          actorMemberId: ids.actorMemberId,
          occurredAt: "2026-09-21T00:00:00Z",
          feedback: null,
        },
      },
    ],
    [
      "invalid decision time",
      {
        decision: {
          id: ids.evaluationId,
          action: "approve",
          actorMemberId: ids.actorMemberId,
          occurredAt: "invalid",
          feedback: null,
        },
      },
    ],
    [
      "non-date decision time",
      {
        decision: {
          id: ids.evaluationId,
          action: "approve",
          actorMemberId: ids.actorMemberId,
          occurredAt: 0,
          feedback: null,
        },
      },
    ],
    [
      "rejection without feedback",
      {
        decision: {
          id: ids.evaluationId,
          action: "reject",
          actorMemberId: ids.actorMemberId,
          occurredAt: "2026-09-21T00:00:00Z",
          feedback: null,
        },
      },
    ],
    [
      "approval with rejection feedback",
      {
        decision: {
          id: ids.evaluationId,
          action: "approve",
          actorMemberId: ids.actorMemberId,
          occurredAt: "2026-09-21T00:00:00Z",
          feedback: {
            id: ids.criterionId,
            sourceKind: "custom",
            sourceCode: "custom",
            sourceCatalogVersion: null,
            sourceItemId: null,
            sourceVersionId: null,
            sourceStableKey: null,
            sourceText: "Wrong problem space",
            note: null,
          },
        },
      },
    ],
  ])("rejects %s in approval facts", async (_label, overrides) => {
    const { port } = repository([
      { outcome: "loaded", detailJson: detail(overrides) },
    ]);
    await expect(port.loadCandidateReviewDetail(command)).rejects.toThrow(
      safeError,
    );
  });
});

const approvalCommand = {
  ...command,
  candidacyId: ids.candidacyId,
  profileSnapshotId: ids.profileSnapshotId,
  strategyVersionId: ids.strategyVersionId,
  expectedLockVersion: "9007199254740993",
  expectedReviewDisposition: "pending" as const,
  idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  correlationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
};
function receipt(overrides: Record<string, unknown> = {}) {
  return {
    roleId: ids.roleId,
    runId: ids.runId,
    resultId: ids.resultId,
    candidacyId: ids.candidacyId,
    profileSnapshotId: ids.profileSnapshotId,
    strategyVersionId: ids.strategyVersionId,
    reviewActionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    stateEventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    auditEventId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    actorMemberId: ids.actorMemberId,
    occurredAt: "2026-09-21T12:34:56.123Z",
    resultingLockVersion: "9007199254740994",
    ...overrides,
  };
}

describe("candidate approval database boundary", () => {
  it.each(["approved", "replayed"])(
    "returns the exact %s receipt from one protected call without losing bigint precision",
    async (outcome) => {
      const { port, execute } = repository([
        { outcome, receiptJson: receipt() },
      ]);
      await expect(
        port.approveReviewedCandidate(approvalCommand),
      ).resolves.toEqual({
        outcome,
        receipt: {
          ...receipt(),
          occurredAt: new Date("2026-09-21T12:34:56.123Z"),
        },
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        "private.approve_reviewed_candidate(",
      );
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        approvalCommand.actorMemberId,
        approvalCommand.actorAuthUserId,
        approvalCommand.roleId,
        approvalCommand.runId,
        approvalCommand.resultId,
        approvalCommand.candidacyId,
        approvalCommand.profileSnapshotId,
        approvalCommand.strategyVersionId,
        approvalCommand.expectedLockVersion,
        approvalCommand.expectedReviewDisposition,
        approvalCommand.idempotencyKey,
        approvalCommand.correlationId,
      ]);
    },
  );

  it.each([
    { actorMemberId: "invalid" },
    { actorAuthUserId: "invalid" },
    { roleId: "invalid" },
    { runId: "invalid" },
    { resultId: "invalid" },
    { candidacyId: "invalid" },
    { profileSnapshotId: "invalid" },
    { strategyVersionId: "invalid" },
    { idempotencyKey: "invalid" },
    { correlationId: "invalid" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "01" },
    { expectedLockVersion: "1.5" },
    { expectedLockVersion: "9223372036854775808" },
  ])(
    "refuses malformed request %# without a database call",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.approveReviewedCandidate({ ...approvalCommand, ...overrides }),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    "invalid_request",
    "actor_forbidden",
    "not_found",
    "idempotency_conflict",
    "role_inactive",
    "role_brain_not_approved",
    "run_not_finished",
    "evidence_conflict",
    "state_conflict",
    "ineligible",
    "suppressed",
  ])("keeps %s separate from a saved approval", async (outcome) => {
    const { port } = repository([{ outcome, receiptJson: null }]);
    await expect(
      port.approveReviewedCandidate(approvalCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    "roleId",
    "runId",
    "resultId",
    "candidacyId",
    "profileSnapshotId",
    "strategyVersionId",
    "actorMemberId",
  ])("refuses a receipt for another %s", async (field) => {
    const { port } = repository([
      {
        outcome: "approved",
        receiptJson: receipt({ [field]: ids.criterionId }),
      },
    ]);
    await expect(
      port.approveReviewedCandidate(approvalCommand),
    ).rejects.toThrow(safeError);
  });

  it.each([
    { reviewActionId: null },
    { stateEventId: "invalid" },
    { auditEventId: "invalid" },
    { occurredAt: "invalid" },
    { occurredAt: 0 },
    { resultingLockVersion: 9007199254740994 },
    { resultingLockVersion: "-1" },
    { resultingLockVersion: "9223372036854775808" },
  ])("rejects malformed approval evidence %#", async (overrides) => {
    const { port } = repository([
      { outcome: "approved", receiptJson: receipt(overrides) },
    ]);
    await expect(
      port.approveReviewedCandidate(approvalCommand),
    ).rejects.toThrow(safeError);
  });

  it.each([
    [],
    [{ outcome: "approved", receiptJson: null }],
    [{ outcome: "invented", receiptJson: receipt() }],
    [{ outcome: "state_conflict", receiptJson: receipt() }],
    [
      { outcome: "approved", receiptJson: receipt() },
      { outcome: "replayed", receiptJson: receipt() },
    ],
  ])("rejects an ambiguous result envelope %#", async (...rows) => {
    const { port } = repository(rows);
    await expect(
      port.approveReviewedCandidate(approvalCommand),
    ).rejects.toThrow(safeError);
  });

  it("strips unknown receipt fields and sanitizes unavailable errors", async () => {
    const { port, execute } = repository([
      {
        outcome: "approved",
        receiptJson: receipt({ privateContext: "internal details" }),
      },
    ]);
    const result = await port.approveReviewedCandidate(approvalCommand);
    expect(result.outcome).toBe("approved");
    if (result.outcome !== "approved")
      throw new Error("Expected approval receipt.");
    expect(result.receipt).not.toHaveProperty("privateContext");
    execute.mockRejectedValueOnce(new Error("sensitive database detail"));
    await expect(
      port.approveReviewedCandidate(approvalCommand),
    ).rejects.toThrow(/^The candidate review is unavailable\.$/u);
  });
});

const rejectionCommand = {
  ...approvalCommand,
  reason: {
    kind: "standard" as const,
    code: "too_senior" as const,
    catalogVersion: 1 as const,
    note: "Leadership scope mismatch",
  },
};
const feedbackEventId = "12121212-1212-4121-8121-121212121212";

describe("candidate rejection database boundary", () => {
  it.each(["rejected", "replayed"])(
    "returns the exact %s receipt and passes the versioned reason snapshot",
    async (outcome) => {
      const { port, execute } = repository([
        {
          outcome,
          receiptJson: receipt({ feedbackEventId }),
        },
      ]);
      await expect(
        port.rejectReviewedCandidate(rejectionCommand),
      ).resolves.toEqual({
        outcome,
        receipt: {
          ...receipt({ feedbackEventId }),
          occurredAt: new Date("2026-09-21T12:34:56.123Z"),
        },
      });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        "private.reject_reviewed_candidate(",
      );
      expect(execute.mock.calls[0]?.slice(-6)).toEqual([
        "standard",
        "too_senior",
        1,
        null,
        null,
        "Leadership scope mismatch",
      ]);
    },
  );

  it.each([
    { reason: { kind: "custom", text: "\u00a0\u2003" } },
    {
      reason: {
        kind: "standard",
        code: "invented",
        catalogVersion: 1,
        note: null,
      },
    },
    {
      reason: {
        kind: "brain",
        itemId: "invalid",
        versionId: ids.strategyVersionId,
        note: null,
      },
    },
  ])("refuses malformed rejection reason %# before SQL", async (overrides) => {
    const { port, execute } = repository([]);
    await expect(
      port.rejectReviewedCandidate({
        ...rejectionCommand,
        ...overrides,
      } as typeof rejectionCommand),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    "invalid_request",
    "actor_forbidden",
    "not_found",
    "idempotency_conflict",
    "role_inactive",
    "role_brain_not_approved",
    "run_not_finished",
    "evidence_conflict",
    "state_conflict",
    "ineligible",
    "suppressed",
    "reason_required",
    "reason_invalid",
    "reason_too_long",
    "reason_stale",
  ])("keeps %s separate from a saved rejection", async (outcome) => {
    const { port } = repository([{ outcome, receiptJson: null }]);
    await expect(
      port.rejectReviewedCandidate(rejectionCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    { feedbackEventId: null },
    { feedbackEventId: "invalid" },
    { feedbackEventId, resultingLockVersion: 9007199254740994 },
  ])("rejects malformed rejection evidence %#", async (overrides) => {
    const { port } = repository([
      {
        outcome: "rejected",
        receiptJson: receipt(overrides),
      },
    ]);
    await expect(
      port.rejectReviewedCandidate(rejectionCommand),
    ).rejects.toThrow(safeError);
  });

  it("passes Brain identity and custom text through distinct SQL slots", async () => {
    const brainItemId = "13131313-1313-4131-8131-131313131313";
    const brainVersionId = "14141414-1414-4141-8141-141414141414";
    const brain = repository([
      {
        outcome: "rejected",
        receiptJson: receipt({ feedbackEventId }),
      },
    ]);
    await brain.port.rejectReviewedCandidate({
      ...rejectionCommand,
      reason: {
        kind: "brain",
        itemId: brainItemId,
        versionId: brainVersionId,
        note: null,
      },
    });
    expect(brain.execute.mock.calls[0]?.slice(-6)).toEqual([
      "brain",
      null,
      null,
      brainItemId,
      brainVersionId,
      null,
    ]);

    const custom = repository([
      {
        outcome: "rejected",
        receiptJson: receipt({ feedbackEventId }),
      },
    ]);
    await custom.port.rejectReviewedCandidate({
      ...rejectionCommand,
      reason: { kind: "custom", text: "Wrong problem space" },
    });
    expect(custom.execute.mock.calls[0]?.slice(-6)).toEqual([
      "custom",
      null,
      null,
      null,
      null,
      "Wrong problem space",
    ]);
  });
});

describe("candidate Skip and resumable run database boundaries", () => {
  it("loads a skipped pass with its monotonic cursor and recovery bound", async () => {
    const afterResultId = ids.criterionId;
    const value = queue({
      pass: "skipped",
      afterResultId,
      recoveryAfterResultId: ids.resultId,
      pendingCount: 0,
      skippedCount: 3,
    });
    const { port, execute } = repository([
      { outcome: "loaded", queueJson: value },
    ]);
    await expect(
      port.loadCandidateReviewQueue({
        ...command,
        pass: "skipped",
        afterResultId,
      }),
    ).resolves.toEqual({ outcome: "loaded", queue: value });
    expect(execute.mock.calls[0]?.slice(-2)).toEqual([
      "skipped",
      afterResultId,
    ]);
  });

  it.each(["skipped", "replayed"])(
    "returns the exact %s Skip receipt without invented terminal evidence",
    async (outcome) => {
      const { stateEventId, ...value } = receipt({
        resultingLockVersion: approvalCommand.expectedLockVersion,
      });
      void stateEventId;
      const { port } = repository([{ outcome, receiptJson: value }]);
      await expect(
        port.skipReviewedCandidate(approvalCommand),
      ).resolves.toEqual({
        outcome,
        receipt: { ...value, occurredAt: new Date(value.occurredAt) },
      });
    },
  );

  it("rejects a Skip receipt that changes the candidacy lock", async () => {
    const { stateEventId, ...value } = receipt();
    void stateEventId;
    const { port } = repository([{ outcome: "skipped", receiptJson: value }]);
    await expect(port.skipReviewedCandidate(approvalCommand)).rejects.toThrow(
      safeError,
    );
  });

  it("decodes a bounded page of unfinished runs and its more flag", async () => {
    const completedAt = "2026-09-21T12:34:56.123Z";
    const { port } = repository([
      {
        outcome: "loaded",
        hasMore: true,
        rowJson: {
          runId: ids.runId,
          runNumber: 2,
          completedAt,
          storedCount: 60,
          pendingCount: 55,
          skippedCount: 1,
          approvedCount: 2,
          rejectedCount: 1,
          unavailableCount: 1,
          entryPass: "pending",
          entryResultId: ids.resultId,
          strategyId: ids.runId,
          threadTitle: "Fintech SDRs",
          threadNumber: 1,
        },
      },
    ]);
    await expect(
      port.loadUnfinishedCandidateReviewRuns({
        actorMemberId: ids.actorMemberId,
        actorAuthUserId: ids.actorAuthUserId,
        roleId: ids.roleId,
        beforeRunNumber: null,
        limit: 10,
      }),
    ).resolves.toMatchObject({
      outcome: "loaded",
      hasMore: true,
      runs: [
        {
          runNumber: 2,
          completedAt: new Date(completedAt),
          strategyId: ids.runId,
          threadTitle: "Fintech SDRs",
          threadNumber: 1,
        },
      ],
    });
  });
});
