import { describe, expect, it, vi } from "vitest";

import {
  createCandidateDecisionSwitchRepository,
  type CandidateDecisionSwitchQueryExecutor,
} from "../src/candidate-decision-switch-repository.js";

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
  supersededActionId: "88888888-8888-4888-8888-888888888888",
  otherResultId: "abababab-abab-4bab-8bab-abababababab",
};
const safeError = "The candidate decision switch is unavailable.";
function repository(rows: unknown) {
  const execute = vi
    .fn<CandidateDecisionSwitchQueryExecutor>()
    .mockResolvedValue(rows);
  return {
    execute,
    port: createCandidateDecisionSwitchRepository(
      execute,
      () => new Error(safeError),
    ),
  };
}

const packPanelContext = {
  schemaVersion: 5 as const,
  view: "pack_panel" as const,
  conversationId: "10101010-1010-4010-8010-101010101010",
  turnId: "20202020-2020-4020-8020-202020202020",
  toolCallId: "30303030-3030-4030-8030-303030303030",
  promptVersionId: "40404040-4040-4040-8040-404040404040",
  cardOrdinal: 1,
  cardsShown: 3,
  band: "match" as const,
  dwellMs: 1200,
  dialogOpenMs: 800,
  firstReasonCode: "strong_trajectory",
  source: "member" as const,
  proposedActionId: null,
};
const approvalReason = {
  codes: ["strong_trajectory", "other"] as ["strong_trajectory", "other"],
  catalogVersion: 2 as const,
  note: "Led the migration we need",
};
const correction = {
  criterionEvaluationId: ids.criterionId,
  humanVerdict: "partly" as const,
  note: "Only adjacent work.",
};
const baseCommand = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  roleId: ids.roleId,
  runId: ids.runId,
  resultId: ids.resultId,
  candidacyId: ids.candidacyId,
  profileSnapshotId: ids.profileSnapshotId,
  strategyVersionId: ids.strategyVersionId,
  expectedLockVersion: "9007199254740993",
  expectedReviewActionId: ids.supersededActionId,
  idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  correlationId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  context: packPanelContext,
  criterionCorrections: [correction],
};
const approveCommand = { ...baseCommand, reason: approvalReason };
const rejectCommand = {
  ...baseCommand,
  reason: {
    kind: "picked" as const,
    reasons: [
      {
        kind: "standard" as const,
        code: "too_senior" as const,
        catalogVersion: 1 as const,
      },
    ] as const,
    note: "Too senior for the band",
  },
};
const standardPick = (code: string) => ({
  kind: "standard",
  code,
  catalogVersion: 1,
  itemId: null,
  versionId: null,
});
function receipt(overrides: Record<string, unknown> = {}) {
  return {
    roleId: ids.roleId,
    runId: ids.runId,
    resultId: ids.resultId,
    candidacyId: ids.candidacyId,
    profileSnapshotId: ids.profileSnapshotId,
    strategyVersionId: ids.strategyVersionId,
    reviewActionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
    supersededReviewActionId: ids.supersededActionId,
    stateEventId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
    auditEventId: "ffffffff-ffff-4fff-8fff-ffffffffffff",
    actorMemberId: ids.actorMemberId,
    occurredAt: "2026-11-18T12:34:56.123Z",
    resultingLockVersion: "9007199254740994",
    feedbackEventId: "12121212-1212-4121-8121-121212121212",
    criterionCorrectionCount: 1,
    ...overrides,
  };
}
const expectedReceipt = () => ({
  ...receipt(),
  occurredAt: new Date("2026-11-18T12:34:56.123Z"),
});

const malformed = [
  { actorMemberId: "invalid" },
  { actorAuthUserId: "invalid" },
  { roleId: "invalid" },
  { runId: "invalid" },
  { resultId: "invalid" },
  { candidacyId: "invalid" },
  { profileSnapshotId: "invalid" },
  { strategyVersionId: "invalid" },
  { expectedReviewActionId: "invalid" },
  { expectedReviewActionId: undefined },
  { idempotencyKey: "invalid" },
  { correlationId: "invalid" },
  { expectedLockVersion: "-1" },
  { expectedLockVersion: "01" },
  { expectedLockVersion: "9223372036854775808" },
  { context: null },
  { context: [] },
  { context: undefined },
  { context: { ...packPanelContext, schemaVersion: 4 } },
  { context: { ...packPanelContext, schemaVersion: 6 } },
  {
    context: {
      ...packPanelContext,
      view: "agent_batch",
      source: "agent_proposal",
      proposedActionId: "50505050-5050-4050-8050-505050505050",
    },
  },
  { context: { ...packPanelContext, source: "agent_proposal" } },
  { criterionCorrections: null },
  { criterionCorrections: [correction, correction] },
  { criterionCorrections: [{ ...correction, humanVerdict: "maybe" }] },
  { criterionCorrections: [{ ...correction, note: "  " }] },
];

describe("switch to approved database boundary", () => {
  it.each(["approved", "replayed"])(
    "returns the exact %s receipt, with the action it superseded, from one protected call",
    async (outcome) => {
      const { port, execute } = repository([
        { outcome, receiptJson: receipt() },
      ]);
      await expect(
        port.switchReviewedCandidateToApproved(approveCommand),
      ).resolves.toEqual({ outcome, receipt: expectedReceipt() });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        "private.switch_reviewed_candidate_to_approved(",
      );
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        approveCommand.actorMemberId,
        approveCommand.actorAuthUserId,
        approveCommand.roleId,
        approveCommand.runId,
        approveCommand.resultId,
        approveCommand.candidacyId,
        approveCommand.profileSnapshotId,
        approveCommand.strategyVersionId,
        approveCommand.expectedLockVersion,
        approveCommand.expectedReviewActionId,
        approveCommand.idempotencyKey,
        approveCommand.correlationId,
        JSON.stringify(packPanelContext),
        ["strong_trajectory", "other"],
        2,
        "Led the migration we need",
        JSON.stringify([correction]),
      ]);
    },
  );

  it.each([
    ...malformed,
    { reason: { ...approvalReason, codes: [] } },
    { reason: { ...approvalReason, codes: ["invented"] } },
    { reason: { ...approvalReason, catalogVersion: 1 } },
    { reason: { ...approvalReason, note: null } },
  ])(
    "refuses malformed request %# without a database call",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.switchReviewedCandidateToApproved({
          ...approveCommand,
          ...overrides,
        } as typeof approveCommand),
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
    "run_superseded",
    "evidence_conflict",
    "state_conflict",
    "ineligible",
    "suppressed",
    "reason_required",
    "reason_invalid",
    "reason_too_long",
  ])("keeps the refusal %s apart from a saved switch", async (outcome) => {
    const { port } = repository([{ outcome, receiptJson: null }]);
    await expect(
      port.switchReviewedCandidateToApproved(approveCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each(["candidate_published", "reason_stale", "rejected", "invented"])(
    "does not accept %s from a switch to approved",
    async (outcome) => {
      const { port } = repository([{ outcome, receiptJson: null }]);
      await expect(
        port.switchReviewedCandidateToApproved(approveCommand),
      ).rejects.toThrow(safeError);
    },
  );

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
      port.switchReviewedCandidateToApproved(approveCommand),
    ).rejects.toThrow(safeError);
  });

  it.each([
    { supersededReviewActionId: undefined },
    { supersededReviewActionId: null },
    { supersededReviewActionId: "invalid" },
    { supersededReviewActionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
    { reviewActionId: null },
    { stateEventId: "invalid" },
    { auditEventId: "invalid" },
    { occurredAt: "invalid" },
    { resultingLockVersion: 9007199254740994 },
    { resultingLockVersion: "9223372036854775808" },
    { feedbackEventId: null },
    { criterionCorrectionCount: undefined },
    { criterionCorrectionCount: -1 },
  ])("rejects malformed switch evidence %#", async (overrides) => {
    const { port } = repository([
      { outcome: "approved", receiptJson: receipt(overrides) },
    ]);
    await expect(
      port.switchReviewedCandidateToApproved(approveCommand),
    ).rejects.toThrow(safeError);
  });

  it.each([
    [],
    [{ outcome: "approved", receiptJson: null }],
    [{ outcome: "state_conflict", receiptJson: receipt() }],
    [
      { outcome: "approved", receiptJson: receipt() },
      { outcome: "replayed", receiptJson: receipt() },
    ],
  ])("rejects an ambiguous result envelope %#", async (...rows) => {
    const { port } = repository(rows);
    await expect(
      port.switchReviewedCandidateToApproved(approveCommand),
    ).rejects.toThrow(safeError);
  });

  it("hides a database failure behind the safe error", async () => {
    const execute = vi
      .fn<CandidateDecisionSwitchQueryExecutor>()
      .mockRejectedValue(new Error("password=secret"));
    const port = createCandidateDecisionSwitchRepository(
      execute,
      () => new Error(safeError),
    );
    await expect(
      port.switchReviewedCandidateToApproved(approveCommand),
    ).rejects.toThrow(safeError);
  });
});

describe("switch to rejected database boundary", () => {
  it.each(["rejected", "replayed"])(
    "returns the exact %s receipt from one protected call",
    async (outcome) => {
      const { port, execute } = repository([
        { outcome, receiptJson: receipt() },
      ]);
      await expect(
        port.switchReviewedCandidateToRejected(rejectCommand),
      ).resolves.toEqual({ outcome, receipt: expectedReceipt() });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].join("?")).toContain(
        "private.switch_reviewed_candidate_to_rejected(",
      );
      expect(execute.mock.calls[0]?.slice(1)).toEqual([
        rejectCommand.actorMemberId,
        rejectCommand.actorAuthUserId,
        rejectCommand.roleId,
        rejectCommand.runId,
        rejectCommand.resultId,
        rejectCommand.candidacyId,
        rejectCommand.profileSnapshotId,
        rejectCommand.strategyVersionId,
        rejectCommand.expectedLockVersion,
        rejectCommand.expectedReviewActionId,
        rejectCommand.idempotencyKey,
        rejectCommand.correlationId,
        JSON.stringify([standardPick("too_senior")]),
        "Too senior for the band",
        JSON.stringify(packPanelContext),
        JSON.stringify([correction]),
      ]);
    },
  );

  it("sends several picks in pick order across standards and Role Brain reasons", async () => {
    const several = repository([
      { outcome: "rejected", receiptJson: receipt() },
    ]);
    await several.port.switchReviewedCandidateToRejected({
      ...rejectCommand,
      reason: {
        kind: "picked",
        reasons: [
          {
            kind: "brain",
            itemId: ids.criterionId,
            versionId: ids.otherResultId,
          },
          { kind: "standard", code: "too_junior", catalogVersion: 1 },
        ],
        note: null,
      },
    });
    expect(several.execute.mock.calls[0]?.slice(13, 17)).toEqual([
      JSON.stringify([
        {
          kind: "brain",
          code: null,
          catalogVersion: null,
          itemId: ids.criterionId,
          versionId: ids.otherResultId,
        },
        standardPick("too_junior"),
      ]),
      null,
      JSON.stringify(packPanelContext),
      JSON.stringify([correction]),
    ]);
  });

  it("sends custom wording as the empty list and the text", async () => {
    const custom = repository([
      { outcome: "rejected", receiptJson: receipt() },
    ]);
    await custom.port.switchReviewedCandidateToRejected({
      ...rejectCommand,
      reason: { kind: "custom", text: "Left the area" },
    });
    expect(custom.execute.mock.calls[0]?.slice(13, 17)).toEqual([
      "[]",
      "Left the area",
      JSON.stringify(packPanelContext),
      JSON.stringify([correction]),
    ]);
  });

  it.each([
    ...malformed,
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
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
        ],
        note: null,
      },
    },
    { reason: { kind: "picked", reasons: [], note: "Only a note" } },
    { reason: { kind: "custom", text: " " } },
    { reason: { kind: "unknown" } },
  ])(
    "refuses malformed request %# without a database call",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.switchReviewedCandidateToRejected({
          ...rejectCommand,
          ...overrides,
        } as typeof rejectCommand),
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
    "run_superseded",
    "evidence_conflict",
    "state_conflict",
    "ineligible",
    "suppressed",
    "reason_required",
    "reason_invalid",
    "reason_too_long",
    "reason_stale",
    "candidate_published",
  ])("keeps the refusal %s apart from a saved switch", async (outcome) => {
    const { port } = repository([{ outcome, receiptJson: null }]);
    await expect(
      port.switchReviewedCandidateToRejected(rejectCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each(["approved", "invented"])(
    "does not accept %s from a switch to rejected",
    async (outcome) => {
      const { port } = repository([{ outcome, receiptJson: null }]);
      await expect(
        port.switchReviewedCandidateToRejected(rejectCommand),
      ).rejects.toThrow(safeError);
    },
  );

  it("refuses a receipt that names no superseded action", async () => {
    const { port } = repository([
      {
        outcome: "rejected",
        receiptJson: receipt({ supersededReviewActionId: undefined }),
      },
    ]);
    await expect(
      port.switchReviewedCandidateToRejected(rejectCommand),
    ).rejects.toThrow(safeError);
  });
});

const loadCommand = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
  roleId: ids.roleId,
  runId: ids.runId,
  resultIds: [ids.resultId, ids.otherResultId],
};
const marker = { outcome: "loaded", rowJson: null };
function switchRow(overrides: Record<string, unknown> = {}) {
  return {
    action: "approve",
    candidacyLockVersion: "9007199254740993",
    resultId: ids.resultId,
    reviewActionId: ids.supersededActionId,
    switchable: true,
    unavailableReason: null,
    ...overrides,
  };
}
const loaded = (...rows: unknown[]) => [
  marker,
  ...rows.map((rowJson) => ({ outcome: "loaded", rowJson })),
];

describe("candidate decision switches read boundary", () => {
  it("reads the marker and each decided row with every key checked", async () => {
    const { port, execute } = repository(
      loaded(
        switchRow(),
        switchRow({
          action: "reject",
          resultId: ids.otherResultId,
          reviewActionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          switchable: false,
          unavailableReason: "candidate_published",
        }),
      ),
    );
    await expect(
      port.loadCandidateDecisionSwitches(loadCommand),
    ).resolves.toEqual({
      outcome: "loaded",
      rows: [
        switchRow(),
        switchRow({
          action: "reject",
          resultId: ids.otherResultId,
          reviewActionId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          switchable: false,
          unavailableReason: "candidate_published",
        }),
      ],
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_candidate_decision_switches(",
    );
    expect(execute.mock.calls[0]?.slice(1)).toEqual([
      ids.actorMemberId,
      ids.actorAuthUserId,
      ids.roleId,
      ids.runId,
      loadCommand.resultIds,
    ]);
  });

  it("reads an empty list as loaded with no rows", async () => {
    const { port } = repository([marker]);
    await expect(
      port.loadCandidateDecisionSwitches({ ...loadCommand, resultIds: [] }),
    ).resolves.toEqual({ outcome: "loaded", rows: [] });
  });

  it.each([
    "actor_forbidden",
    "role_not_found",
    "run_not_found",
    "invalid_request",
  ])("returns the refusal %s", async (outcome) => {
    const { port } = repository([{ outcome, rowJson: null }]);
    await expect(
      port.loadCandidateDecisionSwitches(loadCommand),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    { actorMemberId: "invalid" },
    { actorAuthUserId: "invalid" },
    { roleId: "invalid" },
    { runId: "invalid" },
    { resultIds: null },
    { resultIds: ["invalid"] },
    {
      resultIds: Array.from(
        { length: 101 },
        (_value, index) =>
          `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      ),
    },
  ])(
    "refuses malformed request %# without a database call",
    async (overrides) => {
      const { port, execute } = repository([]);
      await expect(
        port.loadCandidateDecisionSwitches({
          ...loadCommand,
          ...overrides,
        } as typeof loadCommand),
      ).resolves.toEqual({ outcome: "invalid_request" });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    [],
    [{ outcome: "loaded", rowJson: switchRow() }],
    [{ outcome: "loaded" }],
    [{ outcome: "loaded", rowJson: null, extra: true }],
    [{ outcome: "invented", rowJson: null }],
    [{ outcome: "actor_forbidden", rowJson: switchRow() }],
    [marker, { outcome: "actor_forbidden", rowJson: null }],
    [marker, marker],
    [{ outcome: "actor_forbidden", rowJson: null }, marker],
    ...[
      { action: "skip" },
      { action: null },
      { candidacyLockVersion: "01" },
      { candidacyLockVersion: 1 },
      { candidacyLockVersion: "9223372036854775808" },
      { resultId: "invalid" },
      { resultId: "99999999-9999-4999-8999-999999999999" },
      { reviewActionId: "invalid" },
      { reviewActionId: null },
      { switchable: "true" },
      { switchable: true, unavailableReason: "suppressed" },
      { switchable: false, unavailableReason: null },
      { switchable: false, unavailableReason: "already_decided" },
      { extra: true },
    ].map((overrides) => loaded(switchRow(overrides))),
    loaded(switchRow(), switchRow()),
    loaded({ ...switchRow(), unavailableReason: undefined }),
  ])("rejects an inconsistent result %#", async (...rows) => {
    const { port } = repository(rows);
    await expect(
      port.loadCandidateDecisionSwitches(loadCommand),
    ).rejects.toThrow(safeError);
  });

  it.each([
    "candidate_published",
    "run_superseded",
    "role_inactive",
    "role_brain_not_approved",
    "ineligible",
    "candidate_changed",
    "suppressed",
  ])("accepts the unavailable reason %s", async (reason) => {
    const { port } = repository(
      loaded(switchRow({ switchable: false, unavailableReason: reason })),
    );
    await expect(
      port.loadCandidateDecisionSwitches(loadCommand),
    ).resolves.toMatchObject({
      outcome: "loaded",
      rows: [{ switchable: false, unavailableReason: reason }],
    });
  });
});
