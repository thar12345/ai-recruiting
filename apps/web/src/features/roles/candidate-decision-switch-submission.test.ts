// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadWebServerConfig: vi.fn(),
  rejectReviewedCandidate: vi.fn(),
  requireActiveMember: vi.fn(),
  switchReviewedCandidateToApproved: vi.fn(),
  switchReviewedCandidateToRejected: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  submitCandidateSwitchToApproved,
  submitCandidateSwitchToRejected,
} from "./candidate-decision-switch-submission";
import type { CandidateDecisionSubmissionOptions } from "./candidate-decision-submission";

// The pack panel, the one caller, allows version 5 only; another version is a
// form of another surface.
const options: CandidateDecisionSubmissionOptions = Object.freeze({
  allowedVersions: Object.freeze(["5"]),
});

const actor = {
  id: "00000000-0000-4000-8000-000000000101",
  authUserId: "00000000-0000-4000-8000-000000000102",
  displayName: "Synthetic Operator",
};
const fields = {
  roleId: "00000000-0000-4000-8000-000000000201",
  runId: "00000000-0000-4000-8000-000000000202",
  resultId: "00000000-0000-4000-8000-000000000203",
  candidacyId: "00000000-0000-4000-8000-000000000204",
  profileSnapshotId: "00000000-0000-4000-8000-000000000205",
  strategyVersionId: "00000000-0000-4000-8000-000000000206",
  expectedLockVersion: "9007199254740993",
  expectedReviewActionId: "00000000-0000-4000-8000-000000000208",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
};
const now = Date.parse("2026-11-18T12:00:00.000Z");
const conversationId = "00000000-0000-4000-8000-000000000501";
const toolCallId = "00000000-0000-4000-8000-000000000502";
const turnId = "00000000-0000-4000-8000-000000000401";
const contextFields = {
  contextSchemaVersion: "5",
  contextConversationId: conversationId,
  contextToolCallId: toolCallId,
  contextTurnId: turnId,
  contextCardOrdinal: "2",
  contextCardsShown: "5",
  contextPromptVersionId: fields.strategyVersionId,
  contextBand: "match",
  contextReview: "",
  contextTier: "",
  contextScore: "",
  contextCompany: "",
  contextView: "pack_panel",
  contextPage: "",
  contextPageSize: "",
  contextOrdinalOnPage: "",
  contextShownAt: String(now - 5_000),
  contextFirstReasonCode: "",
  contextDialogOpenedAt: String(now - 2_500),
};
const context = {
  schemaVersion: 5,
  view: "pack_panel",
  conversationId,
  turnId,
  toolCallId,
  cardOrdinal: 2,
  cardsShown: 5,
  band: "match",
  promptVersionId: fields.strategyVersionId,
  dwellMs: 5_000,
  dialogOpenMs: 2_500,
  firstReasonCode: null,
  source: "member",
  proposedActionId: null,
};
const receipt = {
  roleId: fields.roleId,
  runId: fields.runId,
  resultId: fields.resultId,
  candidacyId: fields.candidacyId,
  profileSnapshotId: fields.profileSnapshotId,
  strategyVersionId: fields.strategyVersionId,
  reviewActionId: "00000000-0000-4000-8000-000000000301",
  supersededReviewActionId: fields.expectedReviewActionId,
  stateEventId: "00000000-0000-4000-8000-000000000302",
  auditEventId: "00000000-0000-4000-8000-000000000303",
  actorMemberId: actor.id,
  occurredAt: new Date("2026-11-18T12:00:01Z"),
  resultingLockVersion: "9007199254740994",
  feedbackEventId: "00000000-0000-4000-8000-000000000304",
  criterionCorrectionCount: 0,
};
const correction = {
  criterionEvaluationId: "00000000-0000-4000-8000-000000000601",
  humanVerdict: "partly",
  note: "Only adjacent work.",
};

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    ...fields,
    ...contextFields,
    criterionCorrections: "[]",
    ...overrides,
  }))
    submitted.set(key, value);
  return submitted;
}
const approvalForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({
    contextFirstReasonCode: "strong_trajectory",
    reasonCatalogVersion: "2",
    reasonCodes: "strong_trajectory,exact_skill_match",
    reasonText: "",
    ...overrides,
  });
const standardPick = (code: string) => ({
  catalogVersion: 1,
  code,
  kind: "standard",
});
const brainPick = {
  itemId: "00000000-0000-4000-8000-000000000701",
  kind: "brain",
  versionId: "00000000-0000-4000-8000-000000000702",
};
const rejectionForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({
    contextFirstReasonCode: "too_senior",
    rejectionReasons: JSON.stringify([standardPick("too_senior")]),
    reasonText: "",
    ...overrides,
  });
const brainForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({
    contextFirstReasonCode: "",
    rejectionReasons: JSON.stringify([brainPick]),
    reasonText: "Seen twice",
    ...overrides,
  });
const customForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({
    contextFirstReasonCode: "",
    rejectionReasons: "[]",
    reasonText: "Left the area",
    ...overrides,
  });

function setup() {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    approveReviewedCandidate: mocks.approveReviewedCandidate,
    close: mocks.close,
    loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
    rejectReviewedCandidate: mocks.rejectReviewedCandidate,
    switchReviewedCandidateToApproved: mocks.switchReviewedCandidateToApproved,
    switchReviewedCandidateToRejected: mocks.switchReviewedCandidateToRejected,
  });
  mocks.close.mockResolvedValue(undefined);
}

const correlationId = expect.stringMatching(
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
);

beforeEach(() => {
  setup();
  vi.spyOn(Date, "now").mockReturnValue(now);
  mocks.switchReviewedCandidateToApproved.mockResolvedValue({
    outcome: "approved",
    receipt,
  });
  mocks.switchReviewedCandidateToRejected.mockResolvedValue({
    outcome: "rejected",
    receipt,
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("submitCandidateSwitchToApproved", () => {
  it("sends the fence to the decision the Member saw, the version 5 context and the approval reason through the switch door, and never a decide door", async () => {
    await expect(
      submitCandidateSwitchToApproved(approvalForm(), options),
    ).resolves.toEqual({
      status: "success",
      decision: {
        action: "approve",
        actorDisplayName: actor.displayName,
        actorMemberId: actor.id,
        note: null,
        occurredAt: "2026-11-18T12:00:01.000Z",
        reasonText: "Strong trajectory, Exact skill match",
      },
    });
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(
      mocks.switchReviewedCandidateToApproved,
    ).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      context: { ...context, firstReasonCode: "strong_trajectory" },
      correlationId,
      criterionCorrections: [],
      reason: {
        catalogVersion: 2,
        codes: ["strong_trajectory", "exact_skill_match"],
        note: null,
      },
    });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("sends the Member's verdict corrections and a note", async () => {
    await submitCandidateSwitchToApproved(
      approvalForm({
        criterionCorrections: JSON.stringify([correction]),
        reasonText: "Worth a second look",
      }),
      options,
    );
    expect(
      mocks.switchReviewedCandidateToApproved,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        criterionCorrections: [correction],
        reason: expect.objectContaining({ note: "Worth a second look" }),
      }),
    );
  });

  it("reads a replayed switch as a saved one", async () => {
    mocks.switchReviewedCandidateToApproved.mockResolvedValue({
      outcome: "replayed",
      receipt,
    });
    await expect(
      submitCandidateSwitchToApproved(approvalForm(), options),
    ).resolves.toMatchObject({ status: "success" });
  });

  it.each([
    [
      "a form that still names a disposition",
      { expectedReviewDisposition: "pending" },
    ],
    ["a repeated key", null],
    ["another surface's context version", { contextSchemaVersion: "2" }],
    ["a version 3 context", { contextSchemaVersion: "3" }],
    [
      "a prompt version that is not the fenced one",
      { contextPromptVersionId: fields.roleId },
    ],
    ["a lock version that is not a decimal", { expectedLockVersion: "-1" }],
    ["a decision that is not a uuid", { expectedReviewActionId: "x" }],
    ["an unknown first reason", { contextFirstReasonCode: "invented" }],
  ])(
    "refuses %s without reading or writing anything",
    async (_label, extra) => {
      const submitted = approvalForm(extra ?? {});
      if (extra === null) submitted.append("resultId", fields.resultId);
      await expect(
        submitCandidateSwitchToApproved(submitted, options),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("refuses a form with no expected review action", async () => {
    const submitted = approvalForm();
    submitted.delete("expectedReviewActionId");
    await expect(
      submitCandidateSwitchToApproved(submitted, options),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
  });

  it.each([
    ["no tags", { reasonCodes: "" }],
    ["a tag outside the catalogue", { reasonCodes: "invented" }],
    ["a catalogue version of 1", { reasonCatalogVersion: "1" }],
    [
      "Other without a note",
      { reasonCodes: "other", contextFirstReasonCode: "other" },
    ],
    ["a note over 2000 characters", { reasonText: "x".repeat(2001) }],
  ])(
    "answers a reason problem for %s before reaching the database",
    async (_label, extra) => {
      await expect(
        submitCandidateSwitchToApproved(approvalForm(extra), options),
      ).resolves.toEqual({ status: "error", code: "reason" });
      expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["not JSON", "[nope"],
    ["an object", "{}"],
    ["a repeated criterion", JSON.stringify([correction, correction])],
    [
      "a verdict outside the vocabulary",
      JSON.stringify([{ ...correction, humanVerdict: "maybe" }]),
    ],
  ])(
    "refuses corrections that are %s",
    async (_label, criterionCorrections) => {
      await expect(
        submitCandidateSwitchToApproved(
          approvalForm({ criterionCorrections }),
          options,
        ),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["actor_forbidden", "forbidden"],
    ["run_superseded", "superseded"],
    ["suppressed", "suppressed"],
    ["reason_required", "reason"],
    ["reason_invalid", "reason"],
    ["reason_too_long", "reason"],
    ["invalid_request", "invalid"],
    ["not_found", "refused"],
    ["role_inactive", "refused"],
    ["role_brain_not_approved", "refused"],
    ["run_not_finished", "refused"],
    ["ineligible", "refused"],
  ])("tells the Member %s as %s", async (outcome, code) => {
    mocks.switchReviewedCandidateToApproved.mockResolvedValue({ outcome });
    await expect(
      submitCandidateSwitchToApproved(approvalForm(), options),
    ).resolves.toEqual({ status: "error", code });
    expect(mocks.loadSourcingRunReviewFacets).not.toHaveBeenCalled();
  });

  it.each(["idempotency_conflict", "state_conflict", "evidence_conflict"])(
    "reads where the candidate stands after %s",
    async (outcome) => {
      mocks.switchReviewedCandidateToApproved.mockResolvedValue({ outcome });
      mocks.loadSourcingRunReviewFacets.mockResolvedValue({
        outcome: "loaded",
        rows: [
          {
            resultId: fields.resultId,
            decision: {
              action: "reject",
              feedback: { note: "later", sourceText: "Too senior" },
            },
          },
        ],
      });
      await expect(
        submitCandidateSwitchToApproved(approvalForm(), options),
      ).resolves.toEqual({
        status: "error",
        code: "conflict",
        existingDecision: { action: "reject", reason: "Too senior — later" },
      });
    },
  );

  it("still says conflict when the stored decision cannot be read", async () => {
    mocks.switchReviewedCandidateToApproved.mockResolvedValue({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockRejectedValue(new Error("down"));
    await expect(
      submitCandidateSwitchToApproved(approvalForm(), options),
    ).resolves.toEqual({ status: "error", code: "conflict" });
  });

  it("reports an uncertain outcome when the database fails, and closes it", async () => {
    mocks.switchReviewedCandidateToApproved.mockRejectedValue(
      new Error("down"),
    );
    await expect(
      submitCandidateSwitchToApproved(approvalForm(), options),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});

describe("submitCandidateSwitchToRejected", () => {
  it("sends a standard reason through the switch door with the fence to the decision the Member saw", async () => {
    await expect(
      submitCandidateSwitchToRejected(rejectionForm(), options),
    ).resolves.toEqual({
      status: "success",
      decision: {
        action: "reject",
        actorDisplayName: actor.displayName,
        actorMemberId: actor.id,
        note: null,
        occurredAt: "2026-11-18T12:00:01.000Z",
        reasonText: "Too senior",
      },
    });
    expect(
      mocks.switchReviewedCandidateToRejected,
    ).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      context: { ...context, firstReasonCode: "too_senior" },
      correlationId,
      criterionCorrections: [],
      reason: {
        kind: "picked",
        note: null,
        reasons: [{ catalogVersion: 1, code: "too_senior", kind: "standard" }],
      },
    });
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("sends a Role Brain reason with its note, and custom wording as the reason itself", async () => {
    await submitCandidateSwitchToRejected(brainForm(), options);
    expect(mocks.switchReviewedCandidateToRejected).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: {
          kind: "picked",
          note: "Seen twice",
          reasons: [
            {
              itemId: "00000000-0000-4000-8000-000000000701",
              kind: "brain",
              versionId: "00000000-0000-4000-8000-000000000702",
            },
          ],
        },
      }),
    );
    await expect(
      submitCandidateSwitchToRejected(customForm(), options),
    ).resolves.toMatchObject({
      decision: { note: null, reasonText: "Left the area" },
      status: "success",
    });
    expect(mocks.switchReviewedCandidateToRejected).toHaveBeenLastCalledWith(
      expect.objectContaining({
        reason: { kind: "custom", text: "Left the area" },
      }),
    );
  });

  it("sends several reasons mixed across standards and Role Brain items in pick order, with a note", async () => {
    await expect(
      submitCandidateSwitchToRejected(
        rejectionForm({
          contextFirstReasonCode: "wrong_industry",
          reasonText: " Context ",
          rejectionReasons: JSON.stringify([
            standardPick("wrong_industry"),
            brainPick,
            standardPick("too_senior"),
          ]),
        }),
        options,
      ),
    ).resolves.toMatchObject({
      decision: { note: "Context", reasonText: null },
      status: "success",
    });
    expect(mocks.switchReviewedCandidateToRejected).toHaveBeenLastCalledWith(
      expect.objectContaining({
        context: { ...context, firstReasonCode: "wrong_industry" },
        reason: {
          kind: "picked",
          note: "Context",
          reasons: [
            { catalogVersion: 1, code: "wrong_industry", kind: "standard" },
            brainPick,
            { catalogVersion: 1, code: "too_senior", kind: "standard" },
          ],
        },
      }),
    );
    await expect(
      submitCandidateSwitchToRejected(
        rejectionForm({
          contextFirstReasonCode: "too_junior",
          rejectionReasons: JSON.stringify([
            standardPick("too_junior"),
            standardPick("too_senior"),
          ]),
        }),
        options,
      ),
    ).resolves.toMatchObject({
      decision: { note: null, reasonText: "Too junior; Too senior" },
      status: "success",
    });
  });

  it.each([
    ["no reason list", { rejectionReasons: "" }],
    [
      "the single-reason fields of an earlier build",
      { reasonKind: "standard", reasonCode: "too_senior" },
    ],
    [
      "a form that still names a disposition",
      { expectedReviewDisposition: "pending" },
    ],
    ["another surface's context version", { contextSchemaVersion: "2" }],
    [
      "a first reason that is not a standard's code",
      { contextFirstReasonCode: "strong_trajectory" },
    ],
    ["a missing fence", { expectedReviewActionId: "" }],
  ])(
    "refuses %s without reading or writing anything",
    async (_label, extra) => {
      await expect(
        submitCandidateSwitchToRejected(rejectionForm(extra), options),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.switchReviewedCandidateToRejected).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "a standard code outside the catalogue",
      {
        contextFirstReasonCode: "invented",
        rejectionReasons: JSON.stringify([standardPick("invented")]),
      },
    ],
    [
      "a standards version of 2",
      {
        rejectionReasons: JSON.stringify([
          { catalogVersion: 2, code: "too_senior", kind: "standard" },
        ]),
      },
    ],
    [
      "a repeated reason",
      {
        rejectionReasons: JSON.stringify([
          standardPick("too_senior"),
          standardPick("too_senior"),
        ]),
      },
    ],
    ["a note with no reason", { rejectionReasons: "[]", reasonText: "" }],
    ["a note over 2,000 characters", { reasonText: "x".repeat(2_001) }],
    ["custom wording that is blank", null],
  ])("answers a reason problem for %s", async (_label, extra) => {
    const submitted =
      extra === null ? customForm({ reasonText: "   " }) : rejectionForm(extra);
    await expect(
      submitCandidateSwitchToRejected(submitted, options),
    ).resolves.toEqual({ status: "error", code: "reason" });
    expect(mocks.switchReviewedCandidateToRejected).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["run_superseded", "superseded"],
    ["suppressed", "suppressed"],
    ["candidate_published", "published"],
    ["reason_stale", "stale_reason"],
    ["reason_required", "reason"],
    ["reason_invalid", "reason"],
    ["reason_too_long", "reason"],
    ["invalid_request", "invalid"],
    ["not_found", "refused"],
    ["role_inactive", "refused"],
    ["role_brain_not_approved", "refused"],
    ["run_not_finished", "refused"],
    ["ineligible", "refused"],
  ])("tells the Member %s as %s", async (outcome, code) => {
    mocks.switchReviewedCandidateToRejected.mockResolvedValue({ outcome });
    await expect(
      submitCandidateSwitchToRejected(rejectionForm(), options),
    ).resolves.toEqual({ status: "error", code });
  });

  it("reads where the candidate stands after a conflict, and says what was already decided", async () => {
    mocks.switchReviewedCandidateToRejected.mockResolvedValue({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          resultId: fields.resultId,
          decision: { action: "approve", feedback: null },
        },
      ],
    });
    await expect(
      submitCandidateSwitchToRejected(rejectionForm(), options),
    ).resolves.toEqual({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
  });

  it("reports an uncertain outcome when the database fails", async () => {
    mocks.switchReviewedCandidateToRejected.mockRejectedValue(
      new Error("down"),
    );
    await expect(
      submitCandidateSwitchToRejected(rejectionForm(), options),
    ).resolves.toEqual({ status: "error", code: "unavailable" });
    expect(mocks.close).toHaveBeenCalledOnce();
  });
});
