// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAgentConversation: vi.fn(),
  loadAgentConversationHead: vi.fn(),
  loadAgentJobWatches: vi.fn(),
  loadSourcingDuplicateDecisionRows: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadWebServerConfig: vi.fn(),
  refresh: vi.fn(),
  rejectReviewedCandidate: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
  switchReviewedCandidateToApproved: vi.fn(),
  switchReviewedCandidateToRejected: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/cache", () => ({
  refresh: mocks.refresh,
  revalidatePath: mocks.revalidatePath,
}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));

import {
  approveCandidateFromPackAction,
  rejectCandidateFromPackAction,
  switchCandidateToApprovedFromPackAction,
  switchCandidateToRejectedFromPackAction,
} from "./pack-decision-actions";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = {
  authUserId: id(102),
  displayName: "Synthetic Operator",
  id: id(101),
};
const now = Date.parse("2026-11-14T12:00:00.000Z");
const conversationId = id(501);
const toolCallId = id(502);
const turnId = id(401);
const strategyVersionId = id(206);
const idle = { status: "idle" } as const;

const rowFields = {
  candidacyId: id(204),
  criterionCorrections: "[]",
  expectedLockVersion: "9",
  expectedReviewDisposition: "pending",
  idempotencyKey: id(207),
  profileSnapshotId: id(205),
  resultId: id(203),
  roleId: id(201),
  runId: id(202),
  strategyVersionId,
};
const packContext = {
  contextBand: "match",
  contextCardOrdinal: "2",
  contextCardsShown: "5",
  contextCompany: "",
  contextConversationId: conversationId,
  contextDialogOpenedAt: String(now - 2_500),
  contextFirstReasonCode: "strong_trajectory",
  contextOrdinalOnPage: "",
  contextPage: "",
  contextPageSize: "",
  contextPromptVersionId: strategyVersionId,
  contextReview: "",
  contextSchemaVersion: "5",
  contextScore: "",
  contextShownAt: String(now - 5_000),
  contextTier: "",
  contextToolCallId: toolCallId,
  contextTurnId: turnId,
  contextView: "pack_panel",
};
const approvalReason = {
  reasonCatalogVersion: "2",
  reasonCodes: "strong_trajectory,exact_skill_match",
  reasonText: "",
};

function form(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    ...rowFields,
    ...packContext,
    ...overrides,
  }))
    submitted.set(key, value);
  return submitted;
}
const approvalForm = (overrides: Readonly<Record<string, string>> = {}) =>
  form({ ...approvalReason, ...overrides });
function rejectionForm(overrides: Readonly<Record<string, string>> = {}) {
  return form({
    contextFirstReasonCode: "too_senior",
    rejectionReasons: JSON.stringify([
      { kind: "standard", code: "too_senior", catalogVersion: 1 },
    ]),
    reasonText: "",
    ...overrides,
  });
}

const receipt = {
  actorMemberId: actor.id,
  occurredAt: new Date("2026-11-14T12:00:01.000Z"),
};

const packResult = (packId: string, roleId: string) => ({
  data: {
    createdAt: "2026-11-14T10:00:00.000Z",
    matchCandidates: [],
    matches: 0,
    nearMissCandidates: [],
    nearMisses: 0,
    packId,
    requirements: [],
    roleId,
    runNumber: 1,
    status: "completed",
    threadId: id(60),
    threadNumber: 1,
  },
  replayed: false,
  status: "ok",
});

/** The chat's page, holding one tool call. By default it is the
 * `sourcing_get_pack` call that read the pack the forms below decide in. */
function chatHolding(call: Record<string, unknown> = {}) {
  mocks.loadAgentConversation.mockResolvedValue({
    outcome: "loaded",
    page: {
      hasMore: false,
      items: [
        {
          id: toolCallId,
          kind: "tool_call",
          redactedAt: null,
          result: packResult(id(202), id(201)),
          status: "ok",
          toolName: "sourcing_get_pack",
          turnId,
          ...call,
        },
      ],
      turns: [],
    },
  });
  mocks.loadAgentJobWatches.mockResolvedValue({
    outcome: "loaded",
    watches: [],
  });
}

function ownOpenChat() {
  mocks.loadAgentConversationHead.mockResolvedValue({
    head: { archivedAt: null, id: conversationId },
    outcome: "loaded",
  });
  chatHolding();
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    approveReviewedCandidate: mocks.approveReviewedCandidate,
    close: mocks.close,
    loadAgentConversation: mocks.loadAgentConversation,
    loadAgentConversationHead: mocks.loadAgentConversationHead,
    loadAgentJobWatches: mocks.loadAgentJobWatches,
    loadSourcingDuplicateDecisionRows: mocks.loadSourcingDuplicateDecisionRows,
    loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
    rejectReviewedCandidate: mocks.rejectReviewedCandidate,
    switchReviewedCandidateToApproved: mocks.switchReviewedCandidateToApproved,
    switchReviewedCandidateToRejected: mocks.switchReviewedCandidateToRejected,
  });
  mocks.close.mockResolvedValue(undefined);
  ownOpenChat();
  mocks.switchReviewedCandidateToApproved.mockResolvedValue({
    outcome: "approved",
    receipt: { ...receipt, supersededReviewActionId: id(208) },
  });
  mocks.switchReviewedCandidateToRejected.mockResolvedValue({
    outcome: "rejected",
    receipt: { ...receipt, supersededReviewActionId: id(208) },
  });
  mocks.approveReviewedCandidate.mockResolvedValue({
    outcome: "approved",
    receipt,
  });
  mocks.rejectReviewedCandidate.mockResolvedValue({
    outcome: "rejected",
    receipt,
  });
});

const expectedContext = {
  band: "match",
  cardOrdinal: 2,
  cardsShown: 5,
  conversationId,
  dialogOpenMs: 2_500,
  dwellMs: 5_000,
  firstReasonCode: "strong_trajectory",
  promptVersionId: strategyVersionId,
  proposedActionId: null,
  schemaVersion: 5,
  source: "member",
  toolCallId,
  turnId,
  view: "pack_panel",
};

describe("deciding a previously seen candidate", () => {
  const earlierRunId = id(310);
  const earlierResultId = id(311);
  const fields = {
    contextPackId: rowFields.runId,
    contextPackResultId: rowFields.resultId,
    resultId: earlierResultId,
    runId: earlierRunId,
  };

  it.each(["approve", "reject"] as const)(
    "can %s from the earlier run's review row",
    async (action) => {
      mocks.loadSourcingDuplicateDecisionRows.mockResolvedValue({
        outcome: "loaded",
        rows: [
          {
            resultId: rowFields.resultId,
            decisionResultId: earlierResultId,
            decisionRunId: earlierRunId,
          },
        ],
      });
      const submit =
        action === "approve"
          ? approveCandidateFromPackAction(idle, approvalForm(fields))
          : rejectCandidateFromPackAction(idle, rejectionForm(fields));
      await expect(submit).resolves.toMatchObject({ status: "success" });
      expect(mocks.loadSourcingDuplicateDecisionRows).toHaveBeenCalledWith(
        expect.objectContaining({
          resultIds: [rowFields.resultId],
          roleId: rowFields.roleId,
          runId: rowFields.runId,
        }),
      );
      expect(
        action === "approve"
          ? mocks.approveReviewedCandidate
          : mocks.rejectReviewedCandidate,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          resultId: earlierResultId,
          runId: earlierRunId,
        }),
      );
    },
  );

  it("refuses an unrelated review target even when the pack is bound to the chat", async () => {
    mocks.loadSourcingDuplicateDecisionRows.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          resultId: rowFields.resultId,
          decisionResultId: id(999),
          decisionRunId: earlierRunId,
        },
      ],
    });
    await expect(
      approveCandidateFromPackAction(idle, approvalForm(fields)),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });
});

describe("approveCandidateFromPackAction", () => {
  it("stores the Member's own decision with a version 5 context naming the chat, the turn and the tool call, and refreshes nothing", async () => {
    const result = await approveCandidateFromPackAction(idle, approvalForm());

    expect(result).toMatchObject({
      decision: { action: "approve", actorMemberId: actor.id },
      status: "success",
    });
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        context: expectedContext,
        resultId: id(203),
        roleId: id(201),
        runId: id(202),
      }),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("checks the Member, then that the chat is the Member's own, before any decision", async () => {
    const order: string[] = [];
    mocks.requireActiveMember.mockImplementation(async () => {
      order.push("member");
      return actor;
    });
    mocks.loadAgentConversationHead.mockImplementation(async () => {
      order.push("chat");
      return { head: { archivedAt: null }, outcome: "loaded" };
    });
    mocks.approveReviewedCandidate.mockImplementation(async () => {
      order.push("decision");
      return { outcome: "approved", receipt };
    });
    await approveCandidateFromPackAction(idle, approvalForm());
    expect(order.slice(0, 3)).toEqual(["member", "chat", "member"]);
    expect(order.at(-1)).toBe("decision");
    expect(mocks.loadAgentConversationHead).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    });
  });

  it("preserves the authentication redirect before any database access", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["a chat that is not the Member's own", { outcome: "not_found" }],
    ["a chat the Member may not read", { outcome: "actor_forbidden" }],
    [
      "an archived chat",
      {
        head: { archivedAt: new Date("2026-11-01T00:00:00Z") },
        outcome: "loaded",
      },
    ],
  ])("refuses %s and writes nothing", async (_label, head) => {
    mocks.loadAgentConversationHead.mockResolvedValue(head);
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it("is unavailable, and writes nothing, when the chat cannot be read", async () => {
    mocks.loadAgentConversationHead.mockRejectedValue(new Error("db down"));
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledOnce();
  });

  it.each([
    ["a version 2 context", { contextSchemaVersion: "2" }],
    ["a version 3 context", { contextSchemaVersion: "3", contextView: "chat" }],
    ["a version 4 context", { contextSchemaVersion: "4" }],
    ["no version", { contextSchemaVersion: "" }],
  ])(
    "refuses %s, which is not the panel's, before any database use",
    async (_label, override) => {
      await expect(
        approveCandidateFromPackAction(idle, approvalForm(override)),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
      expect(mocks.createDatabase).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["a conversation that is not an id", { contextConversationId: "chat" }],
    ["no conversation", { contextConversationId: "" }],
  ])("refuses %s before the Member is even read", async (_label, override) => {
    await expect(
      approveCandidateFromPackAction(idle, approvalForm(override)),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
  });

  it("refuses a conversation named twice", async () => {
    const submitted = approvalForm();
    submitted.append("contextConversationId", id(999));
    await expect(
      approveCandidateFromPackAction(idle, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.requireActiveMember).not.toHaveBeenCalled();
  });

  it("refuses a field the form does not define", async () => {
    const submitted = approvalForm();
    submitted.set("source", "agent_proposal");
    await expect(
      approveCandidateFromPackAction(idle, submitted),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("refuses a panel row whose prompt version is not the version the form fences", async () => {
    await expect(
      approveCandidateFromPackAction(
        idle,
        approvalForm({ contextPromptVersionId: id(999) }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("refuses an approval with no reason before the database", async () => {
    await expect(
      approveCandidateFromPackAction(idle, approvalForm({ reasonCodes: "" })),
    ).resolves.toEqual({ code: "reason", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it.each([
    ["suppressed", "suppressed"],
    ["run_superseded", "superseded"],
    ["actor_forbidden", "forbidden"],
  ] as const)(
    "maps the door's %s refusal to %s, and refreshes nothing",
    async (outcome, code) => {
      mocks.approveReviewedCandidate.mockResolvedValue({ outcome });
      await expect(
        approveCandidateFromPackAction(idle, approvalForm()),
      ).resolves.toEqual({ code, status: "error" });
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it("answers a conflict with the stored decision and refreshes nothing", async () => {
    mocks.approveReviewedCandidate.mockResolvedValue({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          decision: {
            action: "reject",
            feedback: { note: null, sourceText: "Too senior" },
          },
          resultId: id(203),
        },
      ],
    });
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).resolves.toEqual({
      code: "conflict",
      existingDecision: { action: "reject", reason: "Too senior" },
      status: "error",
    });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("sends the verdict corrections with the approval", async () => {
    const corrections = JSON.stringify([
      {
        criterionEvaluationId: id(601),
        humanVerdict: "not",
        note: "Only adjacent work.",
      },
    ]);
    await approveCandidateFromPackAction(
      idle,
      approvalForm({ criterionCorrections: corrections }),
    );
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        criterionCorrections: [
          {
            criterionEvaluationId: id(601),
            humanVerdict: "not",
            note: "Only adjacent work.",
          },
        ],
      }),
    );
  });
});

describe("where the decision claims to come from", () => {
  const proposal = {
    result: { status: "proposed" },
    status: "proposed",
    toolName: "sourcing_propose_search",
  };
  const watch = {
    roleId: id(201),
    runId: id(202),
    state: "done",
    toolCallId,
  };

  it("reads the chat's page and job watches as the Member before it decides", async () => {
    await approveCandidateFromPackAction(idle, approvalForm());
    expect(mocks.loadAgentConversation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        conversationId,
      }),
    );
  });

  it.each([
    [
      "a pack the tool call's result does not name",
      { runId: id(299) },
      () => chatHolding(),
    ],
    [
      "a Role the tool call's result does not name",
      { roleId: id(299) },
      () => chatHolding(),
    ],
    [
      "a tool call from another conversation",
      {},
      () => chatHolding({ id: id(598) }),
    ],
    [
      "a turn that is not the tool call's turn",
      { contextTurnId: id(499) },
      () => chatHolding(),
    ],
    [
      "a proposal whose job watch is another run",
      {},
      () => {
        chatHolding(proposal);
        mocks.loadAgentJobWatches.mockResolvedValue({
          outcome: "loaded",
          watches: [{ ...watch, runId: id(299) }],
        });
      },
    ],
    [
      "a proposal whose job has not finished",
      {},
      () => {
        chatHolding(proposal);
        mocks.loadAgentJobWatches.mockResolvedValue({
          outcome: "loaded",
          watches: [{ ...watch, state: "searching" }],
        });
      },
    ],
  ])("refuses %s, and writes nothing", async (_label, override, arrange) => {
    arrange();
    await expect(
      approveCandidateFromPackAction(idle, approvalForm(override)),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    await expect(
      rejectCandidateFromPackAction(idle, rejectionForm(override)),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.close).toHaveBeenCalledTimes(2);
  });

  it("admits the proposal whose finished job watch is that run", async () => {
    chatHolding(proposal);
    mocks.loadAgentJobWatches.mockResolvedValue({
      outcome: "loaded",
      watches: [watch],
    });
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.approveReviewedCandidate).toHaveBeenCalledOnce();
  });

  it("is unavailable, and writes nothing, when the chat's record cannot be read", async () => {
    mocks.loadAgentConversation.mockRejectedValue(new Error("db down"));
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).resolves.toEqual({ code: "unavailable", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it.each([
    ["a tool call", { contextToolCallId: "call" }],
    ["no tool call", { contextToolCallId: "" }],
    ["a turn", { contextTurnId: "turn" }],
    ["a run", { runId: "run" }],
    ["a Role", { roleId: "role" }],
  ])(
    "refuses %s that is not an id before the Member is read",
    async (_label, override) => {
      await expect(
        approveCandidateFromPackAction(idle, approvalForm(override)),
      ).resolves.toEqual({ code: "invalid", status: "error" });
      expect(mocks.requireActiveMember).not.toHaveBeenCalled();
    },
  );
});

describe("rejectCandidateFromPackAction", () => {
  it("stores the Member's own rejection with a version 5 context and refreshes nothing", async () => {
    const result = await rejectCandidateFromPackAction(idle, rejectionForm());

    expect(result).toMatchObject({
      decision: { action: "reject", reasonText: "Too senior" },
      status: "success",
    });
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...expectedContext, firstReasonCode: "too_senior" },
        resultId: id(203),
      }),
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("stores several reasons with a note in pick order", async () => {
    const result = await rejectCandidateFromPackAction(
      idle,
      rejectionForm({
        reasonText: "Context",
        rejectionReasons: JSON.stringify([
          { kind: "standard", code: "too_junior", catalogVersion: 1 },
          { kind: "standard", code: "too_senior", catalogVersion: 1 },
        ]),
      }),
    );

    expect(result).toMatchObject({
      decision: {
        action: "reject",
        note: "Context",
        reasonText: "Too junior; Too senior",
      },
      status: "success",
    });
    expect(mocks.rejectReviewedCandidate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reason: {
          kind: "picked",
          note: "Context",
          reasons: [
            { kind: "standard", code: "too_junior", catalogVersion: 1 },
            { kind: "standard", code: "too_senior", catalogVersion: 1 },
          ],
        },
      }),
    );
  });

  it.each([
    ["a chat that is not the Member's own", { outcome: "not_found" }],
    [
      "an archived chat",
      {
        head: { archivedAt: new Date("2026-11-01T00:00:00Z") },
        outcome: "loaded",
      },
    ],
  ])("refuses %s and writes nothing", async (_label, head) => {
    mocks.loadAgentConversationHead.mockResolvedValue(head);
    await expect(
      rejectCandidateFromPackAction(idle, rejectionForm()),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
  });

  it("refuses a version 3 context before any database use", async () => {
    await expect(
      rejectCandidateFromPackAction(
        idle,
        rejectionForm({ contextSchemaVersion: "3", contextView: "chat" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it.each([
    ["suppressed", "suppressed"],
    ["run_superseded", "superseded"],
  ] as const)("maps the door's %s refusal to %s", async (outcome, code) => {
    mocks.rejectReviewedCandidate.mockResolvedValue({ outcome });
    await expect(
      rejectCandidateFromPackAction(idle, rejectionForm()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });
});

/** The decision form of a stored decision's switch: fenced to the decision the
 * Member saw, not to a disposition. */
const switchFields = {
  ...Object.fromEntries(
    Object.entries(rowFields).filter(
      ([key]) => key !== "expectedReviewDisposition",
    ),
  ),
  expectedReviewActionId: id(208),
};
function switchForm(overrides: Readonly<Record<string, string>> = {}) {
  const submitted = new FormData();
  for (const [key, value] of Object.entries({
    ...switchFields,
    ...packContext,
    ...overrides,
  }))
    submitted.set(key, value);
  return submitted;
}
const switchApprovalForm = (overrides: Readonly<Record<string, string>> = {}) =>
  switchForm({ ...approvalReason, ...overrides });
const switchRejectionForm = (
  overrides: Readonly<Record<string, string>> = {},
) =>
  switchForm({
    contextFirstReasonCode: "too_senior",
    rejectionReasons: JSON.stringify([
      { kind: "standard", code: "too_senior", catalogVersion: 1 },
    ]),
    reasonText: "",
    ...overrides,
  });

describe("changing a decision from the pack panel", () => {
  it("changes a rejection to an approval through the switch door with the version 5 context, and never a decide door", async () => {
    await expect(
      switchCandidateToApprovedFromPackAction(idle, switchApprovalForm()),
    ).resolves.toMatchObject({
      decision: { action: "approve", actorMemberId: actor.id },
      status: "success",
    });
    expect(
      mocks.switchReviewedCandidateToApproved,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        context: expectedContext,
        expectedLockVersion: rowFields.expectedLockVersion,
        expectedReviewActionId: id(208),
        resultId: id(203),
        roleId: id(201),
        runId: id(202),
      }),
    );
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("changes an approval to a rejection through the switch door", async () => {
    await expect(
      switchCandidateToRejectedFromPackAction(idle, switchRejectionForm()),
    ).resolves.toMatchObject({
      decision: { action: "reject", reasonText: "Too senior" },
      status: "success",
    });
    expect(
      mocks.switchReviewedCandidateToRejected,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        context: { ...expectedContext, firstReasonCode: "too_senior" },
        expectedReviewActionId: id(208),
        resultId: id(203),
      }),
    );
    expect(mocks.rejectReviewedCandidate).not.toHaveBeenCalled();
  });

  it("changes an approval to a rejection with several reasons and a note", async () => {
    await expect(
      switchCandidateToRejectedFromPackAction(
        idle,
        switchRejectionForm({
          reasonText: "Context",
          rejectionReasons: JSON.stringify([
            { kind: "standard", code: "too_junior", catalogVersion: 1 },
            { kind: "standard", code: "too_senior", catalogVersion: 1 },
          ]),
        }),
      ),
    ).resolves.toMatchObject({
      decision: {
        action: "reject",
        note: "Context",
        reasonText: "Too junior; Too senior",
      },
      status: "success",
    });
    expect(
      mocks.switchReviewedCandidateToRejected,
    ).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        reason: {
          kind: "picked",
          note: "Context",
          reasons: [
            { kind: "standard", code: "too_junior", catalogVersion: 1 },
            { kind: "standard", code: "too_senior", catalogVersion: 1 },
          ],
        },
      }),
    );
  });

  it("checks the Member, then the chat, then the chat's record of the pack, before it writes", async () => {
    await switchCandidateToRejectedFromPackAction(idle, switchRejectionForm());
    const first = (mock: { mock: { invocationCallOrder: number[] } }) =>
      mock.mock.invocationCallOrder[0] ?? Number.NaN;
    expect(first(mocks.requireActiveMember)).toBeLessThan(
      first(mocks.loadAgentConversationHead),
    );
    expect(first(mocks.loadAgentConversationHead)).toBeLessThan(
      first(mocks.loadAgentConversation),
    );
    expect(first(mocks.loadAgentConversation)).toBeLessThan(
      first(mocks.switchReviewedCandidateToRejected),
    );
  });

  it.each([
    ["a chat that is not the Member's own", { outcome: "not_found" }],
    [
      "an archived chat",
      {
        head: { archivedAt: new Date("2026-11-01T00:00:00Z") },
        outcome: "loaded",
      },
    ],
  ])("refuses a switch in %s and writes nothing", async (_label, head) => {
    mocks.loadAgentConversationHead.mockResolvedValue(head);
    await expect(
      switchCandidateToApprovedFromPackAction(idle, switchApprovalForm()),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    await expect(
      switchCandidateToRejectedFromPackAction(idle, switchRejectionForm()),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
    expect(mocks.switchReviewedCandidateToRejected).not.toHaveBeenCalled();
  });

  it("refuses a switch whose tool call does not show the pack in that turn", async () => {
    chatHolding({ turnId: id(999) });
    await expect(
      switchCandidateToRejectedFromPackAction(idle, switchRejectionForm()),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.switchReviewedCandidateToRejected).not.toHaveBeenCalled();
  });

  it("refuses a version 3 context before any database use", async () => {
    await expect(
      switchCandidateToApprovedFromPackAction(
        idle,
        switchApprovalForm({ contextSchemaVersion: "3", contextView: "chat" }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.createDatabase).not.toHaveBeenCalled();
  });

  it("refuses a panel row whose prompt version is not the version the form fences", async () => {
    await expect(
      switchCandidateToApprovedFromPackAction(
        idle,
        switchApprovalForm({ contextPromptVersionId: id(999) }),
      ),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
  });

  it("refuses a decide-shaped form, which names a disposition and no decision to change", async () => {
    await expect(
      switchCandidateToApprovedFromPackAction(idle, approvalForm()),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    await expect(
      switchCandidateToRejectedFromPackAction(idle, rejectionForm()),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
    expect(mocks.switchReviewedCandidateToRejected).not.toHaveBeenCalled();
  });

  it("refuses a decision form on a switch action's neighbour: a switch form on a decide action", async () => {
    await expect(
      approveCandidateFromPackAction(idle, switchApprovalForm()),
    ).resolves.toEqual({ code: "invalid", status: "error" });
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
  });

  it("changes a previously seen candidate's decision on the earlier run's review row", async () => {
    const earlierRunId = id(310);
    const earlierResultId = id(311);
    mocks.loadSourcingDuplicateDecisionRows.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          resultId: rowFields.resultId,
          decisionResultId: earlierResultId,
          decisionRunId: earlierRunId,
        },
      ],
    });
    await expect(
      switchCandidateToRejectedFromPackAction(
        idle,
        switchRejectionForm({
          contextPackId: rowFields.runId,
          contextPackResultId: rowFields.resultId,
          resultId: earlierResultId,
          runId: earlierRunId,
        }),
      ),
    ).resolves.toMatchObject({ status: "success" });
    expect(mocks.switchReviewedCandidateToRejected).toHaveBeenCalledWith(
      expect.objectContaining({
        resultId: earlierResultId,
        runId: earlierRunId,
      }),
    );
  });

  it("refuses an unrelated review target for a switch too", async () => {
    mocks.loadSourcingDuplicateDecisionRows.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          resultId: rowFields.resultId,
          decisionResultId: id(999),
          decisionRunId: id(310),
        },
      ],
    });
    await expect(
      switchCandidateToApprovedFromPackAction(
        idle,
        switchApprovalForm({
          contextPackId: rowFields.runId,
          contextPackResultId: rowFields.resultId,
          resultId: id(311),
          runId: id(310),
        }),
      ),
    ).resolves.toEqual({ code: "forbidden", status: "error" });
    expect(mocks.switchReviewedCandidateToApproved).not.toHaveBeenCalled();
  });

  it.each([
    ["candidate_published", "published"],
    ["suppressed", "suppressed"],
    ["run_superseded", "superseded"],
    ["reason_stale", "stale_reason"],
  ] as const)("maps the door's %s refusal to %s", async (outcome, code) => {
    mocks.switchReviewedCandidateToRejected.mockResolvedValue({ outcome });
    await expect(
      switchCandidateToRejectedFromPackAction(idle, switchRejectionForm()),
    ).resolves.toEqual({ code, status: "error" });
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("answers a conflict with the stored decision", async () => {
    mocks.switchReviewedCandidateToApproved.mockResolvedValue({
      outcome: "state_conflict",
    });
    mocks.loadSourcingRunReviewFacets.mockResolvedValue({
      outcome: "loaded",
      rows: [
        {
          decision: { action: "approve", feedback: null },
          resultId: rowFields.resultId,
        },
      ],
    });
    await expect(
      switchCandidateToApprovedFromPackAction(idle, switchApprovalForm()),
    ).resolves.toEqual({
      code: "conflict",
      existingDecision: { action: "approve", reason: null },
      status: "error",
    });
  });
});
