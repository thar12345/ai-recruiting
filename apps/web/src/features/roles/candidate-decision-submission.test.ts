// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  rejectReviewedCandidate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadWebServerConfig: vi.fn(),
  requireActiveMember: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
// `next/navigation` is deliberately not mocked: the submission never redirects,
// so the module must load and run without it.

import {
  submitCandidateApproval,
  submitCandidateRejection,
  type CandidateDecisionSubmissionOptions,
} from "./candidate-decision-submission";

// The fence is the caller's: these tests admit the context versions their forms
// post, and the chat's pack panel (version 5 only) is covered with its action.
const options: CandidateDecisionSubmissionOptions = Object.freeze({
  allowedVersions: Object.freeze(["2", "3"]),
});
const submitApproval = (_state: unknown, formData: FormData) =>
  submitCandidateApproval(formData, options);
const submitRejection = (_state: unknown, formData: FormData) =>
  submitCandidateRejection(formData, options);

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
  expectedReviewDisposition: "pending",
  idempotencyKey: "00000000-0000-4000-8000-000000000207",
};
const now = Date.parse("2026-10-11T12:00:00.000Z");
const contextFields = {
  contextSchemaVersion: "2",
  contextConversationId: "",
  contextToolCallId: "",
  contextTurnId: "",
  contextCardOrdinal: "",
  contextCardsShown: "",
  contextPromptVersionId: "",
  contextBand: "match",
  contextReview: "all",
  contextTier: "all",
  contextScore: "all",
  contextCompany: "",
  contextView: "table",
  contextPage: "2",
  contextPageSize: "25",
  contextOrdinalOnPage: "1",
  contextShownAt: String(now - 5_000),
  contextFirstReasonCode: "",
  contextDialogOpenedAt: String(now - 2_500),
};
const context = {
  schemaVersion: 2,
  band: "match",
  review: "all",
  tier: "all",
  score: "all",
  company: null,
  view: "table",
  page: 2,
  pageSize: 25,
  ordinalOnPage: 1,
  dwellMs: 5_000,
  firstReasonCode: null,
  dialogOpenMs: 2_500,
};
const receipt = {
  roleId: fields.roleId,
  runId: fields.runId,
  resultId: fields.resultId,
  candidacyId: fields.candidacyId,
  profileSnapshotId: fields.profileSnapshotId,
  strategyVersionId: fields.strategyVersionId,
  reviewActionId: "00000000-0000-4000-8000-000000000301",
  stateEventId: "00000000-0000-4000-8000-000000000302",
  auditEventId: "00000000-0000-4000-8000-000000000303",
  actorMemberId: actor.id,
  occurredAt: new Date("2026-09-21T00:00:00Z"),
  resultingLockVersion: "9007199254740994",
  feedbackEventId: "00000000-0000-4000-8000-000000000304",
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
const idle = { status: "idle" } as const;

const corrections = [
  {
    criterionEvaluationId: "00000000-0000-4000-8000-000000000501",
    humanVerdict: "partly",
    note: "Only adjacent work.",
  },
  {
    criterionEvaluationId: "00000000-0000-4000-8000-000000000502",
    humanVerdict: "not",
    note: null,
  },
];
const manyCorrections = Array.from({ length: 13 }, (_value, index) => ({
  criterionEvaluationId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  humanVerdict: "not",
  note: null,
}));
const malformedCorrections: readonly (readonly [string, string])[] = [
  ["empty", ""],
  ["not JSON", "[not json"],
  ["an object", "{}"],
  ["null", "null"],
  ["a list of 13", JSON.stringify(manyCorrections)],
  ["a repeated criterion", JSON.stringify([corrections[0], corrections[0]])],
  [
    "a verdict outside the judge's vocabulary",
    JSON.stringify([{ ...corrections[0], humanVerdict: "maybe" }]),
  ],
  [
    "a criterion that is not a uuid",
    JSON.stringify([{ ...corrections[0], criterionEvaluationId: "x" }]),
  ],
  ["a blank note", JSON.stringify([{ ...corrections[0], note: "   " }])],
  [
    "a note over 2000 characters",
    JSON.stringify([{ ...corrections[0], note: "x".repeat(2001) }]),
  ],
  [
    "a correction with an extra key",
    JSON.stringify([{ ...corrections[0], agrees: true }]),
  ],
];

const approvalFields = {
  reasonCodes: "strong_trajectory,exact_skill_match",
  reasonCatalogVersion: "2",
  reasonText: "",
  contextFirstReasonCode: "strong_trajectory",
};
const approvalReason = {
  codes: ["strong_trajectory", "exact_skill_match"],
  catalogVersion: 2,
  note: null,
};
/** An approval submission: the row's fields, its context and the dialog's reason. */
function approvalForm(overrides: Readonly<Record<string, string>> = {}) {
  return form({ ...approvalFields, ...overrides });
}

function database() {
  return {
    approveReviewedCandidate: mocks.approveReviewedCandidate,
    rejectReviewedCandidate: mocks.rejectReviewedCandidate,
    loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
    close: mocks.close,
  };
}

function setup() {
  vi.resetAllMocks();
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue(database());
  mocks.close.mockResolvedValue(undefined);
}

describe("submitCandidateApproval", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    setup();
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.approveReviewedCandidate.mockResolvedValue({
      outcome: "approved",
      receipt,
    });
  });

  it("sends the nine posted fields, the decision context and the reason with the authenticated Member pair and a correlation id", async () => {
    await submitApproval(idle, approvalForm());
    expect(mocks.requireActiveMember).toHaveBeenCalledOnce();
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
      ...fields,
      context: { ...context, firstReasonCode: "strong_trajectory" },
      criterionCorrections: [],
      reason: approvalReason,
      actorMemberId: actor.id,
      actorAuthUserId: actor.authUserId,
      correlationId: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
    });
    expect(mocks.createDatabase).toHaveBeenCalledExactlyOnceWith(
      "postgresql://synthetic-only",
      { runtime: "web" },
    );
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("forwards no raw context field to the command", async () => {
    await submitApproval(idle, approvalForm());
    const command = mocks.approveReviewedCandidate.mock.calls[0]?.[0];
    for (const key of [
      ...Object.keys(contextFields),
      "reasonCodes",
      "reasonCatalogVersion",
      "reasonText",
    ])
      expect(command).not.toHaveProperty(key);
  });

  it.each([
    ["an empty shownAt", { contextShownAt: "" }, null],
    ["a shownAt in the future", { contextShownAt: String(now + 1) }, null],
    [
      "a shownAt more than a day old",
      { contextShownAt: String(now - 86_400_001) },
      null,
    ],
    [
      "a shownAt exactly a day old",
      { contextShownAt: String(now - 86_400_000) },
      86_400_000,
    ],
    ["a shownAt that is not a number", { contextShownAt: "soon" }, null],
    ["a shownAt that is fractional", { contextShownAt: "1.5" }, null],
  ])("records the dwell for %s as %s", async (_label, overrides, dwellMs) => {
    await submitApproval(idle, approvalForm(overrides));
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...context, firstReasonCode: "strong_trajectory", dwellMs },
      }),
    );
  });

  it("carries a company filter and the cards view through to the context", async () => {
    await submitApproval(
      idle,
      approvalForm({
        contextBand: "near_miss",
        contextReview: "undecided",
        contextCompany: "name:Acme Robotics",
        contextView: "cards",
        contextPageSize: "50",
        contextOrdinalOnPage: "50",
      }),
    );
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: {
          ...context,
          firstReasonCode: "strong_trajectory",
          band: "near_miss",
          review: "undecided",
          company: "name:Acme Robotics",
          view: "cards",
          pageSize: 50,
          ordinalOnPage: 50,
        },
      }),
    );
  });

  it("stores a card in a chat turn as a version 3 context", async () => {
    const turnId = "00000000-0000-4000-8000-000000000401";
    // The version the form fences, which the card's context names too.
    const promptVersionId = fields.strategyVersionId;
    await submitApproval(
      idle,
      approvalForm({
        contextSchemaVersion: "3",
        contextTurnId: turnId,
        contextCardOrdinal: "3",
        contextCardsShown: "6",
        contextPromptVersionId: promptVersionId,
        contextBand: "match",
        contextReview: "",
        contextTier: "",
        contextScore: "",
        contextCompany: "",
        contextView: "chat",
        contextPage: "",
        contextPageSize: "",
        contextOrdinalOnPage: "",
      }),
    );
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: {
          schemaVersion: 3,
          view: "chat",
          turnId,
          cardOrdinal: 3,
          cardsShown: 6,
          band: "match",
          promptVersionId,
          dwellMs: 5_000,
          dialogOpenMs: 2_500,
          firstReasonCode: "strong_trajectory",
        },
      }),
    );
  });

  it.each([
    ["approve", submitApproval],
    ["reject", submitRejection],
  ] as const)(
    "refuses a pack-panel version 5 context on a %s the options do not allow it for, before any database use",
    async (kind, action) => {
      const submitted =
        kind === "approve"
          ? approvalForm()
          : rejectionForm({ kind: "custom", text: "Not the right problem" });
      for (const [key, value] of Object.entries({
        contextSchemaVersion: "5",
        contextConversationId: "00000000-0000-4000-8000-000000000501",
        contextToolCallId: "00000000-0000-4000-8000-000000000502",
        contextTurnId: "00000000-0000-4000-8000-000000000401",
        contextCardOrdinal: "1",
        contextCardsShown: "1",
        contextPromptVersionId: fields.strategyVersionId,
        contextView: "pack_panel",
      }))
        submitted.set(key, value);
      await expect(action(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
      expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
    },
  );

  it("refuses a chat card whose prompt version is not the version the form fences, before any database use", async () => {
    await expect(
      submitApproval(
        idle,
        approvalForm({
          contextSchemaVersion: "3",
          contextTurnId: "00000000-0000-4000-8000-000000000401",
          contextCardOrdinal: "1",
          contextCardsShown: "1",
          contextPromptVersionId: "00000000-0000-4000-8000-000000000999",
          contextView: "chat",
        }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("refuses a chat card whose turn is not named before any database use", async () => {
    await expect(
      submitApproval(
        idle,
        approvalForm({
          contextSchemaVersion: "3",
          contextCardOrdinal: "1",
          contextCardsShown: "1",
          contextView: "chat",
        }),
      ),
    ).resolves.toEqual({ status: "error", code: "invalid" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("returns the stored decision from the receipt without redirecting", async () => {
    await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
      status: "success",
      decision: {
        action: "approve",
        actorDisplayName: "Synthetic Operator",
        actorMemberId: actor.id,
        note: null,
        occurredAt: "2026-09-21T00:00:00.000Z",
        reasonText: "Strong trajectory, Exact skill match",
      },
    });
  });

  it("treats a replayed receipt as success", async () => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "replayed",
      receipt,
    });
    await expect(submitApproval(idle, approvalForm())).resolves.toMatchObject({
      status: "success",
    });
  });

  it.each([
    { roleId: "invalid" },
    { runId: "invalid" },
    { resultId: "invalid" },
    { candidacyId: "invalid" },
    { profileSnapshotId: "invalid" },
    { strategyVersionId: "invalid" },
    { idempotencyKey: "invalid" },
    { expectedLockVersion: "-1" },
    { expectedLockVersion: "01" },
    { expectedReviewDisposition: "approved" },
    { contextBand: "hidden" },
    { contextReview: "skipped" },
    { contextTier: "4" },
    { contextScore: "90_plus" },
    { contextCompany: "Acme" },
    { contextView: "list" },
    { contextPage: "0" },
    { contextPage: "1.5" },
    { contextPage: "" },
    { contextPageSize: "30" },
    { contextOrdinalOnPage: "0" },
    { contextOrdinalOnPage: "26" },
    { contextOrdinalOnPage: "-1" },
    { contextFirstReasonCode: "" },
    { contextFirstReasonCode: "too_senior" },
    { contextFirstReasonCode: "Strong" },
  ])(
    "rejects invalid form values %# without opening a database",
    async (overrides) => {
      await expect(
        submitApproval(idle, approvalForm(overrides)),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each([
    "duplicate",
    "missing",
    "missingContext",
    "duplicateContext",
    "missingReason",
    "duplicateReason",
    "missingCorrections",
    "duplicateCorrections",
    "actor",
    "pass",
    "afterResultId",
  ])("rejects a %s field attack", async (kind) => {
    const submitted = approvalForm();
    if (kind === "duplicate") submitted.append("resultId", fields.resultId);
    if (kind === "missing") submitted.delete("profileSnapshotId");
    if (kind === "missingContext") submitted.delete("contextBand");
    if (kind === "duplicateContext") submitted.append("contextPage", "2");
    if (kind === "missingReason") submitted.delete("reasonCodes");
    if (kind === "duplicateReason") submitted.append("reasonText", "");
    if (kind === "missingCorrections") submitted.delete("criterionCorrections");
    if (kind === "duplicateCorrections")
      submitted.append("criterionCorrections", "[]");
    if (kind === "actor") submitted.set("actorMemberId", actor.id);
    // The review screen's navigation context is not part of this contract.
    if (kind === "pass") submitted.set("pass", "pending");
    if (kind === "afterResultId") submitted.set("afterResultId", "");
    await expect(submitApproval(idle, submitted)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("sends the verdict corrections with the approval and nowhere else", async () => {
    await submitApproval(
      idle,
      approvalForm({ criterionCorrections: JSON.stringify(corrections) }),
    );
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ criterionCorrections: corrections }),
    );
    expect(mocks.loadSourcingRunReviewFacets).not.toHaveBeenCalled();
  });

  it.each(malformedCorrections)(
    "refuses corrections that are %s before the database",
    async (_label, value) => {
      await expect(
        submitApproval(idle, approvalForm({ criterionCorrections: value })),
      ).resolves.toEqual({ status: "error", code: "invalid" });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    },
  );

  it("shows the stored decision when a correction names a criterion the evidence does not hold", async () => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "evidence_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
      outcome: "loaded",
      rows: [
        {
          resultId: fields.resultId,
          decision: { action: "approve", feedback: null },
        },
      ],
    });
    await expect(
      submitApproval(
        idle,
        approvalForm({ criterionCorrections: JSON.stringify(corrections) }),
      ),
    ).resolves.toMatchObject({ status: "error", code: "conflict" });
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ includeCriteria: false }),
    );
  });

  it("accepts framework action fields without forwarding them", async () => {
    const submitted = approvalForm();
    submitted.set("$ACTION_REF_synthetic", "synthetic");
    await expect(submitApproval(idle, submitted)).resolves.toMatchObject({
      status: "success",
    });
    expect(
      mocks.approveReviewedCandidate.mock.calls[0]?.[0],
    ).not.toHaveProperty("$ACTION_REF_synthetic");
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValueOnce(new Error("AUTH_REDIRECT"));
    await expect(submitApproval(idle, approvalForm())).rejects.toThrow(
      "AUTH_REDIRECT",
    );
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("saves the note and the reason words for the row", async () => {
    await expect(
      submitApproval(
        idle,
        approvalForm({
          reasonCodes: "other,near_miss_worth_a_look",
          reasonText: "  Referred by a peer  ",
          contextFirstReasonCode: "near_miss_worth_a_look",
        }),
      ),
    ).resolves.toMatchObject({
      status: "success",
      decision: {
        reasonText: "Other, Near miss worth a look",
        note: "Referred by a peer",
      },
    });
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reason: {
          codes: ["other", "near_miss_worth_a_look"],
          catalogVersion: 2,
          note: "Referred by a peer",
        },
        context: expect.objectContaining({
          firstReasonCode: "near_miss_worth_a_look",
        }),
      }),
    );
  });

  it.each([
    ["no tag", { reasonCodes: "" }],
    ["an unknown tag", { reasonCodes: "great_vibes" }],
    ["a repeated tag", { reasonCodes: "other,other", reasonText: "Note" }],
    [
      "four tags",
      {
        reasonCodes:
          "strong_trajectory,target_company_match,exact_skill_match,brain_must_have_met",
      },
    ],
    ["Other without a note", { reasonCodes: "other" }],
    ["Other with a blank note", { reasonCodes: "other", reasonText: "  " }],
    ["the rejection catalogue version", { reasonCatalogVersion: "1" }],
    ["a catalogue version that is not a number", { reasonCatalogVersion: "x" }],
    ["an oversized note", { reasonText: "x".repeat(2_001) }],
    ["a comma-only list", { reasonCodes: "," }],
  ])("refuses %s before the database", async (_label, overrides) => {
    await expect(
      submitApproval(idle, approvalForm(overrides)),
    ).resolves.toEqual({ status: "error", code: "reason" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
  });

  it.each(["reason_required", "reason_invalid", "reason_too_long"])(
    "maps a database %s refusal to reason",
    async (outcome) => {
      mocks.approveReviewedCandidate.mockResolvedValueOnce({ outcome });
      await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
        status: "error",
        code: "reason",
      });
    },
  );

  it.each([
    ["actor_forbidden", "forbidden"],
    ["run_superseded", "superseded"],
    ["role_inactive", "unavailable"],
    ["role_brain_not_approved", "unavailable"],
    ["run_not_finished", "unavailable"],
    ["not_found", "unavailable"],
    ["ineligible", "unavailable"],
    ["suppressed", "suppressed"],
  ])("maps %s to %s", async (outcome, code) => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({ outcome });
    await expect(submitApproval(idle, approvalForm())).resolves.toMatchObject({
      status: "error",
      code,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["idempotency_conflict", "state_conflict", "evidence_conflict"])(
    "maps an approval's %s to conflict",
    async (outcome) => {
      mocks.approveReviewedCandidate.mockResolvedValueOnce({ outcome });
      await expect(submitApproval(idle, approvalForm())).resolves.toMatchObject(
        { status: "error", code: "conflict" },
      );
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("names the stored decision on a conflict", async () => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
      outcome: "loaded",
      run: {},
      rows: [
        {
          resultId: fields.resultId,
          decision: {
            action: "reject",
            actorMemberId: actor.id,
            actorDisplayName: "Other",
            occurredAt: new Date("2026-09-21T00:00:00Z"),
            feedback: {
              sourceKind: "standard",
              sourceText: "Too senior",
              note: "Context",
            },
          },
        },
      ],
    });
    await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
      status: "error",
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior — Context" },
    });
    expect(mocks.loadSourcingRunReviewFacets).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        roleId: fields.roleId,
        runId: fields.runId,
        resultIds: [fields.resultId],
        includeProfiles: false,
      }),
    );
  });

  it("reports a conflict without a decision when the facets read refuses", async () => {
    mocks.approveReviewedCandidate.mockResolvedValueOnce({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
      outcome: "run_not_found",
    });
    await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
      status: "error",
      code: "conflict",
    });
  });

  it("reports an uncertain command exception as unavailable", async () => {
    mocks.approveReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
      status: "error",
      code: "unavailable",
    });
  });

  it("does not report a confirmed write as failed when closing the handle fails", async () => {
    mocks.close.mockRejectedValueOnce(new Error("synthetic close failure"));
    await expect(submitApproval(idle, approvalForm())).resolves.toMatchObject({
      status: "success",
    });
  });

  it.each(["configuration", "connection"])(
    "reports an unavailable %s without throwing raw errors",
    async (failure) => {
      const failing =
        failure === "configuration"
          ? mocks.loadWebServerConfig
          : mocks.createDatabase;
      failing.mockImplementationOnce(() => {
        throw new Error("synthetic private configuration");
      });
      await expect(submitApproval(idle, approvalForm())).resolves.toEqual({
        status: "error",
        code: "unavailable",
      });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    },
  );
});

type RejectionPickFixture =
  | Readonly<{ kind: "standard"; code: string }>
  | Readonly<{ kind: "brain"; itemId: string; versionId: string }>;

function rejectionForm(
  reason:
    | Readonly<{
        kind: "picked";
        picks: readonly RejectionPickFixture[];
        note?: string;
      }>
    | Readonly<{ kind: "standard"; code: string; note?: string }>
    | Readonly<{
        kind: "brain";
        itemId: string;
        versionId: string;
        note?: string;
      }>
    | Readonly<{ kind: "custom"; text: string }>,
) {
  const submitted = form();
  const picks: RejectionPickFixture[] =
    reason.kind === "picked"
      ? [...reason.picks]
      : reason.kind === "custom"
        ? []
        : [reason];
  const first = picks[0];
  submitted.set(
    "rejectionReasons",
    JSON.stringify(
      picks.map((pick) =>
        pick.kind === "standard"
          ? { kind: "standard", code: pick.code, catalogVersion: 1 }
          : { kind: "brain", itemId: pick.itemId, versionId: pick.versionId },
      ),
    ),
  );
  submitted.set(
    "contextFirstReasonCode",
    first?.kind === "standard" ? first.code : "",
  );
  submitted.set(
    "reasonText",
    reason.kind === "custom" ? reason.text : (reason.note ?? ""),
  );
  return submitted;
}

const brainItemId = "00000000-0000-4000-8000-000000000401";
const brainVersionId = "00000000-0000-4000-8000-000000000402";

describe("submitCandidateRejection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  beforeEach(() => {
    setup();
    vi.spyOn(Date, "now").mockReturnValue(now);
    mocks.rejectReviewedCandidate.mockResolvedValue({
      outcome: "rejected",
      receipt: { ...receipt, feedbackEventId: brainItemId },
    });
  });

  it("refuses a chat card whose prompt version is not the version the form fences, before any database use", async () => {
    const submitted = rejectionForm({ kind: "standard", code: "too_senior" });
    submitted.set("contextSchemaVersion", "3");
    submitted.set("contextTurnId", "00000000-0000-4000-8000-000000000401");
    submitted.set("contextCardOrdinal", "1");
    submitted.set("contextCardsShown", "1");
    submitted.set(
      "contextPromptVersionId",
      "00000000-0000-4000-8000-000000000999",
    );
    submitted.set("contextView", "chat");
    await expect(submitRejection(idle, submitted)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
  });

  it.each([
    [
      "standard with a note",
      rejectionForm({
        kind: "standard",
        code: "too_senior",
        note: " Context ",
      }),
      {
        kind: "picked",
        reasons: [{ kind: "standard", code: "too_senior", catalogVersion: 1 }],
        note: "Context",
      },
      { reasonText: "Too senior", note: "Context" },
      "too_senior",
    ],
    [
      "standard without a note",
      rejectionForm({ kind: "standard", code: "wrong_industry" }),
      {
        kind: "picked",
        reasons: [
          { kind: "standard", code: "wrong_industry", catalogVersion: 1 },
        ],
        note: null,
      },
      { reasonText: "Wrong industry", note: null },
      "wrong_industry",
    ],
    [
      "Brain",
      rejectionForm({
        kind: "brain",
        itemId: brainItemId,
        versionId: brainVersionId,
        note: "Because",
      }),
      {
        kind: "picked",
        reasons: [
          { kind: "brain", itemId: brainItemId, versionId: brainVersionId },
        ],
        note: "Because",
      },
      { reasonText: null, note: "Because" },
      null,
    ],
    [
      "custom",
      rejectionForm({ kind: "custom", text: "  Not a fit.  " }),
      { kind: "custom", text: "Not a fit." },
      { reasonText: "Not a fit.", note: null },
      null,
    ],
  ])(
    "saves a %s reason and returns it for the row",
    async (
      _label,
      submitted,
      expectedReason,
      expectedDecision,
      firstReason,
    ) => {
      await expect(submitRejection(idle, submitted)).resolves.toEqual({
        status: "success",
        decision: {
          action: "reject",
          actorDisplayName: "Synthetic Operator",
          actorMemberId: actor.id,
          occurredAt: "2026-09-21T00:00:00.000Z",
          ...expectedDecision,
        },
      });
      expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith({
        ...fields,
        context: { ...context, firstReasonCode: firstReason },
        criterionCorrections: [],
        actorMemberId: actor.id,
        actorAuthUserId: actor.authUserId,
        correlationId: expect.any(String),
        reason: expectedReason,
      });
    },
  );

  it("sends the verdict corrections with the rejection", async () => {
    await submitRejection(
      idle,
      rejectionForm({ kind: "custom", text: "Reason" }),
    );
    expect(mocks.rejectReviewedCandidate).toHaveBeenLastCalledWith(
      expect.objectContaining({ criterionCorrections: [] }),
    );
    const submitted = rejectionForm({ kind: "custom", text: "Reason" });
    submitted.set("criterionCorrections", JSON.stringify(corrections));
    await submitRejection(idle, submitted);
    expect(mocks.rejectReviewedCandidate).toHaveBeenLastCalledWith(
      expect.objectContaining({ criterionCorrections: corrections }),
    );
  });

  it.each(malformedCorrections)(
    "refuses corrections that are %s before the database",
    async (_label, value) => {
      const submitted = rejectionForm({ kind: "custom", text: "Reason" });
      submitted.set("criterionCorrections", value);
      await expect(submitRejection(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "duplicate"])(
    "refuses a %s corrections field",
    async (kind) => {
      const submitted = rejectionForm({ kind: "custom", text: "Reason" });
      if (kind === "missing") submitted.delete("criterionCorrections");
      else submitted.append("criterionCorrections", "[]");
      await expect(submitRejection(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each(["pass", "afterResultId", "extra"])(
    "rejects a stray %s field",
    async (field) => {
      const submitted = rejectionForm({ kind: "custom", text: "Reason" });
      submitted.set(field, field === "pass" ? "pending" : "");
      await expect(submitRejection(idle, submitted)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it("refuses a malformed context before the database", async () => {
    const submitted = rejectionForm({ kind: "custom", text: "Reason" });
    submitted.set("contextBand", "hidden");
    await expect(submitRejection(idle, submitted)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    const missing = rejectionForm({ kind: "custom", text: "Reason" });
    missing.delete("contextShownAt");
    await expect(submitRejection(idle, missing)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("bounds the dwell of a rejection the same way", async () => {
    const submitted = rejectionForm({ kind: "custom", text: "Reason" });
    submitted.set("contextShownAt", String(now - 90_000_000));
    await submitRejection(idle, submitted);
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ context: { ...context, dwellMs: null } }),
    );
  });

  it("accepts a first reason that was picked and later unpicked, and refuses one that is not a standard", async () => {
    const unpicked = rejectionForm({ kind: "standard", code: "too_senior" });
    unpicked.set("contextFirstReasonCode", "too_junior");
    await expect(submitRejection(idle, unpicked)).resolves.toMatchObject({
      status: "success",
    });
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...context, firstReasonCode: "too_junior" },
      }),
    );
    mocks.rejectReviewedCandidate.mockClear();
    for (const first of ["strong_trajectory", "Too Senior"]) {
      const invalid = rejectionForm({ kind: "custom", text: "Reason" });
      invalid.set("contextFirstReasonCode", first);
      await expect(submitRejection(idle, invalid)).resolves.toEqual({
        status: "error",
        code: "invalid",
      });
    }
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
  });

  it("saves several reasons in pick order with a note", async () => {
    await expect(
      submitRejection(
        idle,
        rejectionForm({
          kind: "picked",
          note: " Context ",
          picks: [
            { kind: "standard", code: "wrong_industry" },
            { kind: "standard", code: "too_senior" },
          ],
        }),
      ),
    ).resolves.toEqual({
      status: "success",
      decision: {
        action: "reject",
        actorDisplayName: "Synthetic Operator",
        actorMemberId: actor.id,
        occurredAt: "2026-09-21T00:00:00.000Z",
        note: "Context",
        reasonText: "Wrong industry; Too senior",
      },
    });
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...context, firstReasonCode: "wrong_industry" },
        reason: {
          kind: "picked",
          note: "Context",
          reasons: [
            { kind: "standard", code: "wrong_industry", catalogVersion: 1 },
            { kind: "standard", code: "too_senior", catalogVersion: 1 },
          ],
        },
      }),
    );
  });

  it("leaves the words to the dialog when a reason cites a Role Brain item, and names no first reason for it", async () => {
    await expect(
      submitRejection(
        idle,
        rejectionForm({
          kind: "picked",
          picks: [
            { kind: "brain", itemId: brainItemId, versionId: brainVersionId },
            { kind: "standard", code: "too_senior" },
          ],
        }),
      ),
    ).resolves.toMatchObject({
      status: "success",
      decision: { reasonText: null, note: null },
    });
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...context, firstReasonCode: null },
      }),
    );
  });

  it.each([
    [
      "a repeated standard",
      [
        { kind: "standard", code: "too_senior" },
        { kind: "standard", code: "too_senior" },
      ] as const,
    ],
    [
      "an unknown standard",
      [{ kind: "standard", code: "wrong_location" }] as const,
    ],
    [
      "Role Brain items pinned to different versions",
      [
        { kind: "brain", itemId: brainItemId, versionId: brainVersionId },
        {
          kind: "brain",
          itemId: "00000000-0000-4000-8000-000000000403",
          versionId: "00000000-0000-4000-8000-000000000404",
        },
      ] as const,
    ],
  ])("refuses %s before the database", async (_label, picks) => {
    await expect(
      submitRejection(idle, rejectionForm({ kind: "picked", picks })),
    ).resolves.toEqual({ status: "error", code: "reason" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a note longer than 2,000 characters with picks", async () => {
    await expect(
      submitRejection(
        idle,
        rejectionForm({
          kind: "standard",
          code: "too_senior",
          note: "x".repeat(2_001),
        }),
      ),
    ).resolves.toEqual({ status: "error", code: "reason" });
  });

  it("refuses the single-reason fields of an earlier build", async () => {
    const old = form();
    old.set("reasonKind", "standard");
    old.set("reasonCode", "too_senior");
    old.set("reasonCatalogVersion", "1");
    old.set("reasonText", "");
    await expect(submitRejection(idle, old)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("rejects a missing reason list and a duplicated field", async () => {
    const missing = rejectionForm({ kind: "custom", text: "Reason" });
    missing.delete("rejectionReasons");
    await expect(submitRejection(idle, missing)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    const duplicated = rejectionForm({ kind: "custom", text: "Reason" });
    duplicated.append("resultId", fields.resultId);
    await expect(submitRejection(idle, duplicated)).resolves.toEqual({
      status: "error",
      code: "invalid",
    });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses an empty or oversized custom reason before the database", async () => {
    await expect(
      submitRejection(idle, rejectionForm({ kind: "custom", text: "   " })),
    ).resolves.toEqual({ status: "error", code: "reason" });
    await expect(
      submitRejection(
        idle,
        rejectionForm({ kind: "custom", text: "x".repeat(2_001) }),
      ),
    ).resolves.toEqual({ status: "error", code: "reason" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["actor_forbidden", "forbidden"],
    ["run_superseded", "superseded"],
    ["reason_required", "reason"],
    ["reason_invalid", "reason"],
    ["reason_too_long", "reason"],
    ["role_inactive", "refused"],
    ["role_brain_not_approved", "refused"],
    ["suppressed", "suppressed"],
    ["not_found", "refused"],
  ])("maps %s to %s", async (outcome, code) => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({ outcome });
    await expect(
      submitRejection(idle, rejectionForm({ kind: "custom", text: "Reason" })),
    ).resolves.toMatchObject({ status: "error", code });
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each(["idempotency_conflict", "state_conflict", "evidence_conflict"])(
    "maps a rejection's %s to conflict",
    async (outcome) => {
      mocks.rejectReviewedCandidate.mockResolvedValueOnce({ outcome });
      await expect(
        submitRejection(
          idle,
          rejectionForm({ kind: "custom", text: "Reason" }),
        ),
      ).resolves.toMatchObject({ status: "error", code: "conflict" });
      expect(mocks.close).toHaveBeenCalledOnce();
    },
  );

  it("reports a stale Brain reason", async () => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "reason_stale",
    });
    await expect(
      submitRejection(
        idle,
        rejectionForm({
          kind: "brain",
          itemId: brainItemId,
          versionId: brainVersionId,
        }),
      ),
    ).resolves.toEqual({ status: "error", code: "stale_reason" });
  });

  it("names the stored decision on a conflict", async () => {
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValueOnce({
      outcome: "loaded",
      run: {},
      rows: [
        {
          resultId: fields.resultId,
          decision: {
            action: "approve",
            actorMemberId: actor.id,
            actorDisplayName: "Other",
            occurredAt: new Date("2026-09-21T00:00:00Z"),
            feedback: null,
          },
        },
      ],
    });
    await expect(
      submitRejection(idle, rejectionForm({ kind: "custom", text: "Reason" })),
    ).resolves.toEqual({
      status: "error",
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
    });
  });

  it("reports an uncertain command exception as unavailable and a replay as success", async () => {
    mocks.rejectReviewedCandidate.mockRejectedValueOnce(
      new Error("synthetic lost response"),
    );
    const uncertain = await submitRejection(
      idle,
      rejectionForm({ kind: "custom", text: "Reason" }),
    );
    expect(uncertain).toEqual({ status: "error", code: "unavailable" });
    mocks.rejectReviewedCandidate.mockResolvedValueOnce({
      outcome: "replayed",
      receipt: { ...receipt, feedbackEventId: brainItemId },
    });
    await expect(
      submitRejection(
        uncertain,
        rejectionForm({ kind: "custom", text: "Reason" }),
      ),
    ).resolves.toMatchObject({ status: "success" });
    for (const [submitted] of mocks.rejectReviewedCandidate.mock.calls)
      expect(submitted).toMatchObject(fields);
  });
});
