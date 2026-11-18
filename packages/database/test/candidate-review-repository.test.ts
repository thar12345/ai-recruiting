import { describe, expect, it, vi } from "vitest";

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
const decisionContext = {
  schemaVersion: 2 as const,
  band: "match" as const,
  review: "all" as const,
  tier: "all" as const,
  score: "all" as const,
  company: null,
  view: "table" as const,
  page: 2,
  pageSize: 25 as const,
  ordinalOnPage: 1,
  dwellMs: 5321,
  firstReasonCode: "strong_trajectory",
  dialogOpenMs: 4210,
};
const approvalReason = {
  codes: ["strong_trajectory", "other"] as ["strong_trajectory", "other"],
  catalogVersion: 2 as const,
  note: "Led the migration we need",
};
const feedbackEventId = "12121212-1212-4121-8121-121212121212";
const correction = {
  criterionEvaluationId: ids.criterionId,
  humanVerdict: "partly" as const,
  note: "Only adjacent work.",
};
const approvalCommand = {
  ...command,
  candidacyId: ids.candidacyId,
  profileSnapshotId: ids.profileSnapshotId,
  strategyVersionId: ids.strategyVersionId,
  expectedLockVersion: "9007199254740993",
  expectedReviewDisposition: "pending" as const,
  idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  correlationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  context: decisionContext,
  reason: approvalReason,
  criterionCorrections: [correction],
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
    feedbackEventId,
    criterionCorrectionCount: 1,
    ...overrides,
  };
}
const manyCorrections = (count: number) =>
  Array.from({ length: count }, (_value, index) => ({
    ...correction,
    criterionEvaluationId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  }));
const malformedCorrections = [
  { criterionCorrections: null },
  { criterionCorrections: undefined },
  { criterionCorrections: {} },
  { criterionCorrections: manyCorrections(13) },
  { criterionCorrections: [correction, correction] },
  {
    criterionCorrections: [
      correction,
      { ...correction, criterionEvaluationId: ids.criterionId.toUpperCase() },
    ],
  },
  { criterionCorrections: [{ ...correction, criterionEvaluationId: "x" }] },
  { criterionCorrections: [{ ...correction, humanVerdict: "maybe" }] },
  { criterionCorrections: [{ ...correction, humanVerdict: undefined }] },
  { criterionCorrections: [{ ...correction, note: "  " }] },
  { criterionCorrections: [{ ...correction, note: undefined }] },
  { criterionCorrections: [{ ...correction, note: "x".repeat(2001) }] },
  { criterionCorrections: [null] },
];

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
        JSON.stringify(decisionContext),
        ["strong_trajectory", "other"],
        2,
        "Led the migration we need",
        JSON.stringify([correction]),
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
    { context: null },
    { context: [] },
    { context: { ...decisionContext, schemaVersion: 6 } },
    { context: undefined },
    { reason: { ...approvalReason, codes: [] } },
    { reason: { ...approvalReason, codes: ["invented"] } },
    { reason: { ...approvalReason, codes: ["other", "other"] } },
    {
      reason: {
        ...approvalReason,
        codes: [
          "strong_trajectory",
          "target_company_match",
          "exact_skill_match",
          "brain_must_have_met",
        ],
      },
    },
    { reason: { ...approvalReason, catalogVersion: 1 } },
    { reason: { ...approvalReason, note: null } },
    { reason: { ...approvalReason, note: "\u00a0\u2003" } },
    { reason: { ...approvalReason, note: "x".repeat(2001) } },
    ...malformedCorrections,
  ])(
    "refuses malformed request %# without a database call",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.approveReviewedCandidate({
          ...approvalCommand,
          ...overrides,
        } as typeof approvalCommand),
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
    "reason_required",
    "reason_invalid",
    "reason_too_long",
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
    { feedbackEventId: null },
    { feedbackEventId: undefined },
    { feedbackEventId: "invalid" },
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

  it("sends no correction as an empty array and only the three keys of each", async () => {
    const { port, execute } = repository([
      {
        outcome: "approved",
        receiptJson: receipt({ criterionCorrectionCount: 0 }),
      },
    ]);
    await port.approveReviewedCandidate({
      ...approvalCommand,
      criterionCorrections: [],
    });
    expect(execute.mock.calls[0]?.slice(-1)).toEqual(["[]"]);
    const correctionWithExtraKey = { ...correction, note: null, agrees: false };
    await port.approveReviewedCandidate({
      ...approvalCommand,
      criterionCorrections: [correctionWithExtraKey],
    });
    expect(execute.mock.calls[1]?.slice(-1)).toEqual([
      JSON.stringify([
        {
          criterionEvaluationId: ids.criterionId,
          humanVerdict: "partly",
          note: null,
        },
      ]),
    ]);
  });

  it("reads how many corrections a decision stored, and none from an older receipt", async () => {
    const stored = repository([
      { outcome: "approved", receiptJson: receipt() },
    ]);
    await expect(
      stored.port.approveReviewedCandidate(approvalCommand),
    ).resolves.toMatchObject({ receipt: { criterionCorrectionCount: 1 } });
    const older: Record<string, unknown> = receipt();
    delete older.criterionCorrectionCount;
    const replayed = repository([{ outcome: "replayed", receiptJson: older }]);
    await expect(
      replayed.port.approveReviewedCandidate(approvalCommand),
    ).resolves.toMatchObject({ receipt: { criterionCorrectionCount: 0 } });
  });

  it.each([-1, 1.5, 13, "1", null])(
    "rejects a receipt with the correction count %j",
    async (criterionCorrectionCount) => {
      const { port } = repository([
        {
          outcome: "approved",
          receiptJson: receipt({ criterionCorrectionCount }),
        },
      ]);
      await expect(
        port.approveReviewedCandidate(approvalCommand),
      ).rejects.toThrow(safeError);
    },
  );

  it("passes a stored skipped disposition through to the command (D4)", async () => {
    const { port, execute } = repository([
      { outcome: "approved", receiptJson: receipt() },
    ]);
    await expect(
      port.approveReviewedCandidate({
        ...approvalCommand,
        expectedReviewDisposition: "skipped",
      }),
    ).resolves.toMatchObject({ outcome: "approved" });
    expect(execute.mock.calls[0]?.slice(1)[9]).toBe("skipped");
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
    kind: "picked" as const,
    reasons: [
      {
        kind: "standard" as const,
        code: "too_senior" as const,
        catalogVersion: 1 as const,
      },
    ] as const,
    note: "Leadership scope mismatch",
  },
};

const standardPick = (code: string) => ({
  kind: "standard",
  code,
  catalogVersion: 1,
  itemId: null,
  versionId: null,
});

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
      expect(execute.mock.calls[0]?.slice(-4)).toEqual([
        JSON.stringify([standardPick("too_senior")]),
        "Leadership scope mismatch",
        JSON.stringify(decisionContext),
        JSON.stringify([correction]),
      ]);
    },
  );

  const brainPick = {
    kind: "brain",
    itemId: "13131313-1313-4131-8131-131313131313",
    versionId: "14141414-1414-4141-8141-141414141414",
  };
  it.each([
    { reason: { kind: "custom", text: "\u00a0\u2003" } },
    { reason: { kind: "picked", reasons: [], note: "Only a note" } },
    {
      reason: {
        kind: "picked",
        reasons: [{ kind: "standard", code: "invented", catalogVersion: 1 }],
        note: null,
      },
    },
    {
      reason: {
        kind: "picked",
        reasons: [
          {
            kind: "brain",
            itemId: "invalid",
            versionId: ids.strategyVersionId,
          },
        ],
        note: null,
      },
    },
    {
      reason: {
        kind: "picked",
        reasons: [
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
        ],
        note: null,
      },
    },
    {
      reason: {
        kind: "picked",
        reasons: [{ kind: "standard", code: "too_senior", catalogVersion: 1 }],
        note: "x".repeat(2001),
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

  it.each(malformedCorrections)(
    "refuses a rejection with malformed corrections %# before SQL",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.rejectReviewedCandidate({
          ...rejectionCommand,
          ...overrides,
        } as unknown as typeof rejectionCommand),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([{ context: null }, { context: { schemaVersion: 6 } }])(
    "refuses a rejection without a version 1 to 5 decision context %# before SQL",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.rejectReviewedCandidate({
          ...rejectionCommand,
          ...overrides,
        } as unknown as typeof rejectionCommand),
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

  it("passes a stored skipped disposition through to the command (D4)", async () => {
    const { port, execute } = repository([
      { outcome: "rejected", receiptJson: receipt({ feedbackEventId }) },
    ]);
    await expect(
      port.rejectReviewedCandidate({
        ...rejectionCommand,
        expectedReviewDisposition: "skipped",
      }),
    ).resolves.toMatchObject({ outcome: "rejected" });
    expect(execute.mock.calls[0]?.slice(1)[9]).toBe("skipped");
  });

  it("passes several picks in pick order across standards and Role Brain items", async () => {
    const { port, execute } = repository([
      { outcome: "rejected", receiptJson: receipt({ feedbackEventId }) },
    ]);
    await port.rejectReviewedCandidate({
      ...rejectionCommand,
      reason: {
        kind: "picked",
        reasons: [
          { ...brainPick, kind: "brain" },
          { kind: "standard", code: "wrong_industry", catalogVersion: 1 },
          { kind: "standard", code: "too_junior", catalogVersion: 1 },
        ],
        note: "Short stints",
      },
    });
    expect(execute.mock.calls[0]?.slice(-4)).toEqual([
      JSON.stringify([
        {
          kind: "brain",
          code: null,
          catalogVersion: null,
          itemId: brainPick.itemId,
          versionId: brainPick.versionId,
        },
        standardPick("wrong_industry"),
        standardPick("too_junior"),
      ]),
      "Short stints",
      JSON.stringify(decisionContext),
      JSON.stringify([correction]),
    ]);
  });

  it("passes a custom reason as the empty list and its text", async () => {
    const custom = repository([
      { outcome: "rejected", receiptJson: receipt({ feedbackEventId }) },
    ]);
    await custom.port.rejectReviewedCandidate({
      ...rejectionCommand,
      reason: { kind: "custom", text: "Wrong problem space" },
    });
    expect(custom.execute.mock.calls[0]?.slice(-4)).toEqual([
      "[]",
      "Wrong problem space",
      JSON.stringify(decisionContext),
      JSON.stringify([correction]),
    ]);
  });

  it("passes picks with no note as a null note", async () => {
    const { port, execute } = repository([
      { outcome: "rejected", receiptJson: receipt({ feedbackEventId }) },
    ]);
    await port.rejectReviewedCandidate({
      ...rejectionCommand,
      reason: { ...rejectionCommand.reason, note: null },
    });
    expect(execute.mock.calls[0]?.slice(-3, -2)).toEqual([null]);
  });
});

describe("unfinished candidate review runs database boundary", () => {
  const unfinishedRow = {
    runId: ids.runId,
    runNumber: 2,
    completedAt: "2026-09-21T12:34:56.123Z",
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
  };
  const command = {
    actorMemberId: ids.actorMemberId,
    actorAuthUserId: ids.actorAuthUserId,
    roleId: ids.roleId,
    beforeRunNumber: null,
    limit: 10,
  };
  /** The unfinished-runs door, then the run sources read that names each
   * run's source. */
  function unfinished(
    rows: unknown,
    sources: unknown = [{ outcome: "loaded", sourcesJson: [] }],
  ) {
    const harness = repository(rows);
    harness.execute.mockResolvedValueOnce(rows).mockResolvedValueOnce(sources);
    return harness;
  }

  it("decodes a bounded page of unfinished runs and its more flag", async () => {
    const completedAt = "2026-09-21T12:34:56.123Z";
    const { port, execute } = unfinished(
      [{ outcome: "loaded", hasMore: true, rowJson: unfinishedRow }],
      [
        {
          outcome: "loaded",
          sourcesJson: [
            {
              requestedByName: "Synthetic Operator",
              runId: ids.runId,
              source: "linkedin_url_import",
            },
          ],
        },
      ],
    );
    await expect(
      port.loadUnfinishedCandidateReviewRuns(command),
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
          source: "linkedin_url_import",
        },
      ],
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1]?.[0].join("?")).toContain(
      "private.load_sourcing_run_sources(",
    );
    expect(execute.mock.calls[1]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      [ids.runId],
    ]);
  });

  it("reads a run the sources read does not name as a search run", async () => {
    const { port } = unfinished([
      { outcome: "loaded", hasMore: false, rowJson: unfinishedRow },
    ]);
    await expect(
      port.loadUnfinishedCandidateReviewRuns(command),
    ).resolves.toMatchObject({ runs: [{ source: "crust_search" }] });
  });

  it("asks no sources question when there is no unfinished run", async () => {
    const { port, execute } = unfinished([
      { outcome: "loaded", hasMore: false, rowJson: null },
    ]);
    await expect(
      port.loadUnfinishedCandidateReviewRuns(command),
    ).resolves.toMatchObject({ outcome: "loaded", runs: [] });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("ignores a key the unfinished-runs door does not define", async () => {
    const { port } = unfinished([
      {
        outcome: "loaded",
        hasMore: false,
        rowJson: { ...unfinishedRow, source: "linkedin_url_import" },
      },
    ]);
    await expect(
      port.loadUnfinishedCandidateReviewRuns(command),
    ).resolves.toMatchObject({ runs: [{ source: "crust_search" }] });
  });

  it.each([
    ["a refusal", [{ outcome: "role_not_found", sourcesJson: null }]],
    [
      "an unknown source",
      [
        {
          outcome: "loaded",
          sourcesJson: [
            { requestedByName: null, runId: ids.runId, source: "csv_upload" },
          ],
        },
      ],
    ],
  ])(
    "refuses the page when the sources read answers %s",
    async (_name, answer) => {
      const { port } = unfinished(
        [{ outcome: "loaded", hasMore: false, rowJson: unfinishedRow }],
        answer,
      );
      await expect(
        port.loadUnfinishedCandidateReviewRuns(command),
      ).rejects.toThrow();
    },
  );
});

describe("candidate approval with a version 1 context", () => {
  it("still passes a version 1 context through", async () => {
    const { port, execute } = repository([
      { outcome: "approved", receiptJson: receipt() },
    ]);
    const v1 = {
      schemaVersion: 1 as const,
      band: decisionContext.band,
      review: decisionContext.review,
      tier: decisionContext.tier,
      score: decisionContext.score,
      company: decisionContext.company,
      view: decisionContext.view,
      page: decisionContext.page,
      pageSize: decisionContext.pageSize,
      ordinalOnPage: decisionContext.ordinalOnPage,
      dwellMs: decisionContext.dwellMs,
    };
    await port.approveReviewedCandidate({ ...approvalCommand, context: v1 });
    expect(execute.mock.calls[0]?.slice(13, 14)).toEqual([JSON.stringify(v1)]);
  });
});

describe("decisions with a version 3 context", () => {
  const v3 = {
    schemaVersion: 3 as const,
    view: "chat" as const,
    turnId: "00000000-0000-4000-8000-000000000501",
    cardOrdinal: 3,
    cardsShown: 6,
    band: "match" as const,
    promptVersionId: "00000000-0000-4000-8000-000000000502",
    dwellMs: 4_000,
    dialogOpenMs: 1_500,
    firstReasonCode: "strong_trajectory",
  };

  it("passes a chat card's context through to the approve door", async () => {
    const { port, execute } = repository([
      { outcome: "approved", receiptJson: receipt() },
    ]);
    await port.approveReviewedCandidate({ ...approvalCommand, context: v3 });
    expect(execute.mock.calls[0]?.slice(13, 14)).toEqual([JSON.stringify(v3)]);
  });

  it("passes a chat card's context through to the reject door", async () => {
    const { port, execute } = repository([
      { outcome: "rejected", receiptJson: receipt() },
    ]);
    await port.rejectReviewedCandidate({ ...rejectionCommand, context: v3 });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toContain(JSON.stringify(v3));
  });
});

describe("decisions with a version 4 or 5 context", () => {
  const v4 = {
    schemaVersion: 4 as const,
    view: "chat" as const,
    turnId: "00000000-0000-4000-8000-000000000501",
    cardOrdinal: 3,
    cardsShown: 6,
    band: "match" as const,
    promptVersionId: "00000000-0000-4000-8000-000000000502",
    dwellMs: 4_000,
    dialogOpenMs: 1_500,
    firstReasonCode: "strong_trajectory",
    source: "member" as const,
    proposedActionId: null,
  };
  const v5 = {
    ...v4,
    schemaVersion: 5 as const,
    view: "pack_panel" as const,
    conversationId: "00000000-0000-4000-8000-000000000503",
    toolCallId: "00000000-0000-4000-8000-000000000504",
  };

  it.each([
    ["version 4", v4],
    ["version 5", v5],
  ])(
    "passes a %s context through to the approve door",
    async (_label, context) => {
      const { port, execute } = repository([
        { outcome: "approved", receiptJson: receipt() },
      ]);
      await port.approveReviewedCandidate({
        ...approvalCommand,
        context: context as unknown as typeof approvalCommand.context,
      });
      expect(execute.mock.calls[0]?.slice(13, 14)).toEqual([
        JSON.stringify(context),
      ]);
    },
  );

  it("passes a version 5 context through to the reject door", async () => {
    const { port, execute } = repository([
      { outcome: "rejected", receiptJson: receipt() },
    ]);
    await port.rejectReviewedCandidate({
      ...rejectionCommand,
      context: v5 as unknown as typeof rejectionCommand.context,
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.slice(1)).toContain(JSON.stringify(v5));
  });
});
