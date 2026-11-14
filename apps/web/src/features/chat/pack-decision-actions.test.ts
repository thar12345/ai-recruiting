// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  approveReviewedCandidate: vi.fn(),
  assertChatPilot: vi.fn(),
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadAgentConversationHead: vi.fn(),
  loadSourcingRunReviewFacets: vi.fn(),
  loadWebServerConfig: vi.fn(),
  refresh: vi.fn(),
  rejectReviewedCandidate: vi.fn(),
  requireActiveMember: vi.fn(),
  revalidatePath: vi.fn(),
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
vi.mock("@/features/chat/chat-pilot.server", () => ({
  assertChatPilot: mocks.assertChatPilot,
}));

import {
  approveCandidateFromPackAction,
  rejectCandidateFromPackAction,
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
    reasonCatalogVersion: "1",
    reasonCode: "too_senior",
    reasonKind: "standard",
    reasonText: "",
    ...overrides,
  });
}

const receipt = {
  actorMemberId: actor.id,
  occurredAt: new Date("2026-11-14T12:00:01.000Z"),
};

function ownOpenChat() {
  mocks.loadAgentConversationHead.mockResolvedValue({
    head: { archivedAt: null, id: conversationId },
    outcome: "loaded",
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  mocks.requireActiveMember.mockResolvedValue(actor);
  mocks.assertChatPilot.mockResolvedValue(undefined);
  mocks.loadWebServerConfig.mockReturnValue({
    databaseUrl: "postgresql://synthetic-only",
  });
  mocks.createDatabase.mockReturnValue({
    approveReviewedCandidate: mocks.approveReviewedCandidate,
    close: mocks.close,
    loadAgentConversationHead: mocks.loadAgentConversationHead,
    loadSourcingRunReviewFacets: mocks.loadSourcingRunReviewFacets,
    rejectReviewedCandidate: mocks.rejectReviewedCandidate,
  });
  mocks.close.mockResolvedValue(undefined);
  ownOpenChat();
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

  it("checks the Member, then the pilot, then that the chat is the Member's own, before any decision", async () => {
    const order: string[] = [];
    mocks.requireActiveMember.mockImplementation(async () => {
      order.push("member");
      return actor;
    });
    mocks.assertChatPilot.mockImplementation(async () => {
      order.push("pilot");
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
    expect(order.slice(0, 4)).toEqual(["member", "pilot", "chat", "member"]);
    expect(order.at(-1)).toBe("decision");
    expect(mocks.loadAgentConversationHead).toHaveBeenCalledExactlyOnceWith({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      conversationId,
    });
  });

  it("leaves a Member outside the pilot with not found, and reads and writes nothing", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(
      approveCandidateFromPackAction(idle, approvalForm()),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.createDatabase).not.toHaveBeenCalled();
    expect(mocks.approveReviewedCandidate).not.toHaveBeenCalled();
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

  it("leaves a Member outside the pilot with not found", async () => {
    mocks.assertChatPilot.mockRejectedValue(new Error("NEXT_NOT_FOUND"));
    await expect(
      rejectCandidateFromPackAction(idle, rejectionForm()),
    ).rejects.toThrow("NEXT_NOT_FOUND");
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
