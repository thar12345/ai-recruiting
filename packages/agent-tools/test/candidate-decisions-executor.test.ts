import { describe, expect, it, vi } from "vitest";

import type {
  AgentProposalCardPort,
  AgentProposedActionState,
  ApproveReviewedCandidateCommand,
  ApproveReviewedCandidateOutcome,
  CandidateApprovalReceipt,
  CandidateReviewDecisionRefusal,
  RejectReviewedCandidateCommand,
  RejectReviewedCandidateOutcome,
} from "@provena/application";
import type {
  AgentProposalConfirmationPort,
  BeginAgentProposedActionResult,
  SettleAgentProposedActionCommand,
} from "@provena/application/agent-proposal-confirmation";
import {
  candidateDecisionBatchResultSchema,
  candidateDecisionContextSchema,
} from "@provena/contracts";

import {
  executeProposedAction,
  proposalExecutors,
  type ProposalExecutorContext,
  type ProposalExecutorPorts,
} from "../src/confirmation/index.ts";
import { ids, recordingAuditContext } from "./support.ts";

const executor = proposalExecutors.sourcing_propose_decisions;

const proposalId = "00000000-0000-4000-8000-0000000d0001";
const conversationId = "00000000-0000-4000-8000-0000000d0002";
const turnId = "00000000-0000-4000-8000-0000000d0003";
const toolCallId = "00000000-0000-4000-8000-0000000d0004";
const runId = "00000000-0000-4000-8000-0000000d0005";
const versionId = "00000000-0000-4000-8000-0000000d0006";
const sha = "b".repeat(64);
const confirmedAt = new Date("2026-11-14T10:00:00.000Z");

const uuidWith = (prefix: string, index: number) =>
  `00000000-0000-4000-8000-${prefix}${String(index).padStart(4, "0")}`;
const itemOf = (index: number) => ({
  band: index % 2 === 0 ? ("near_miss" as const) : ("match" as const),
  candidacyId: uuidWith("0000000c", index),
  expectedLockVersion: String(index + 2),
  expectedReviewDisposition:
    index === 2 ? ("skipped" as const) : ("pending" as const),
  key: uuidWith("0000000a", index),
  ordinal: index,
  profileSnapshotId: uuidWith("0000000b", index),
  resultId: uuidWith("0000000e", index),
  strategyVersionId: versionId,
});
const items = [1, 2, 3, 4].map(itemOf);

const rejectPayload = {
  conversationId,
  decision: "reject",
  itemCount: 4,
  items,
  reason: { catalogVersion: 1, code: "wrong_industry", kind: "standard" },
  roleId: ids.roleA,
  runId,
  toolCallId,
  turnId,
} as const;
const approvePayload = {
  ...rejectPayload,
  decision: "approve",
  reason: {
    catalogVersion: 2,
    codes: ["strong_trajectory", "exact_skill_match"],
    kind: "approval",
  },
} as const;

const receipt: CandidateApprovalReceipt = {
  auditEventId: "a",
  actorMemberId: ids.memberId,
  candidacyId: "c",
  criterionCorrectionCount: 0,
  feedbackEventId: "f",
  occurredAt: confirmedAt,
  profileSnapshotId: "p",
  resultId: "r",
  resultingLockVersion: "9",
  reviewActionId: "ra",
  roleId: ids.roleA,
  runId,
  stateEventId: "s",
  strategyVersionId: versionId,
};

type Answer =
  | "approved"
  | "rejected"
  | "replayed"
  | CandidateReviewDecisionRefusal
  | "reason_stale";

/** A decision door that remembers each key, as the database's idempotency record does. */
function door(
  answers: Readonly<Record<string, Answer>> = {},
  throwOn: Set<string> = new Set(),
) {
  const decided = new Map<string, string>();
  const calls: (
    ApproveReviewedCandidateCommand | RejectReviewedCandidateCommand
  )[] = [];
  const answer = (
    command: ApproveReviewedCandidateCommand | RejectReviewedCandidateCommand,
    done: "approved" | "rejected",
  ) => {
    calls.push(command);
    if (throwOn.has(command.idempotencyKey)) {
      throwOn.delete(command.idempotencyKey);
      return Promise.reject(new Error("connection lost"));
    }
    const given = answers[command.idempotencyKey];
    if (decided.has(command.idempotencyKey)) {
      return Promise.resolve({ outcome: "replayed" as const, receipt });
    }
    if (given === undefined || given === "approved" || given === "rejected") {
      decided.set(command.idempotencyKey, done);
      return Promise.resolve({ outcome: done, receipt });
    }
    if (given === "replayed") {
      return Promise.resolve({ outcome: "replayed" as const, receipt });
    }
    return Promise.resolve({ outcome: given } as never);
  };
  const approveReviewedCandidate = vi.fn(
    (command: ApproveReviewedCandidateCommand) =>
      answer(command, "approved") as Promise<ApproveReviewedCandidateOutcome>,
  );
  const rejectReviewedCandidate = vi.fn(
    (command: RejectReviewedCandidateCommand) =>
      answer(command, "rejected") as Promise<RejectReviewedCandidateOutcome>,
  );
  const ports = {
    approveReviewedCandidate,
    rejectReviewedCandidate,
  } as unknown as ProposalExecutorPorts;
  return {
    approveReviewedCandidate,
    calls,
    decided,
    ports,
    rejectReviewedCandidate,
  };
}

function contextOf(
  ports: ProposalExecutorPorts,
  overrides: Partial<ProposalExecutorContext> = {},
): ProposalExecutorContext {
  return {
    actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
    clock: { now: () => confirmedAt },
    correlationId: "00000000-0000-4000-8000-0000000d0007",
    idempotencyKey: proposalId,
    ports,
    proposal: { conversationId, toolCallId, turnId },
    ...overrides,
  };
}

const run = (payload: unknown, answers: Parameters<typeof door>[0] = {}) => {
  const world = door(answers);
  return {
    ...world,
    outcome: executor.execute(contextOf(world.ports), payload),
  };
};

describe("the candidate decisions executor", () => {
  it("is the executor of sourcing_propose_decisions at version 1, behind no gate", () => {
    expect(executor).toMatchObject({
      gates: [],
      name: "sourcing_propose_decisions",
      version: 1,
    });
  });

  it("rejects each person in order through the reject door, under their key, fenced to what the card showed", async () => {
    const {
      calls,
      outcome,
      approveReviewedCandidate,
      rejectReviewedCandidate,
    } = run(rejectPayload);

    const result = await outcome;

    expect(approveReviewedCandidate).not.toHaveBeenCalled();
    expect(rejectReviewedCandidate).toHaveBeenCalledTimes(4);
    expect(calls.map((call) => call.idempotencyKey)).toEqual(
      items.map((item) => item.key),
    );
    expect(calls[1]).toMatchObject({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      candidacyId: items[1]?.candidacyId,
      correlationId: "00000000-0000-4000-8000-0000000d0007",
      criterionCorrections: [],
      expectedLockVersion: "4",
      expectedReviewDisposition: "skipped",
      profileSnapshotId: items[1]?.profileSnapshotId,
      reason: {
        kind: "picked",
        note: null,
        reasons: [
          { catalogVersion: 1, code: "wrong_industry", kind: "standard" },
        ],
      },
      resultId: items[1]?.resultId,
      roleId: ids.roleA,
      runId,
      strategyVersionId: versionId,
    });
    expect(result).toEqual({
      outboxEventId: null,
      outcomeCode: "candidate_decisions_executed",
      result: {
        counts: {
          blocked: 0,
          changed: 0,
          decided: 4,
          failed: 0,
          suppressed: 0,
          superseded: 0,
        },
        decision: "reject",
        items: items.map((item) => ({ key: item.key, outcome: "decided" })),
      },
      status: "executed",
    });
  });

  it("approves through the approve door with the catalogue tags and no note", async () => {
    const {
      calls,
      outcome,
      approveReviewedCandidate,
      rejectReviewedCandidate,
    } = run(approvePayload);

    expect(await outcome).toMatchObject({ status: "executed" });
    expect(rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(approveReviewedCandidate).toHaveBeenCalledTimes(4);
    expect(calls[0]).toMatchObject({
      reason: {
        catalogVersion: 2,
        codes: ["strong_trajectory", "exact_skill_match"],
        note: null,
      },
    });
  });

  it("records each decision with a version 5 agent batch context built only from the payload", async () => {
    const { calls, outcome } = run(rejectPayload);
    await outcome;

    for (const [index, call] of calls.entries()) {
      expect(call.context).toEqual({
        band: items[index]?.band,
        cardOrdinal: index + 1,
        cardsShown: 4,
        conversationId,
        dialogOpenMs: null,
        dwellMs: null,
        firstReasonCode: "wrong_industry",
        promptVersionId: versionId,
        proposedActionId: proposalId,
        schemaVersion: 5,
        source: "agent_proposal",
        toolCallId,
        turnId,
        view: "agent_batch",
      });
      expect(
        candidateDecisionContextSchema.safeParse(call.context).success,
      ).toBe(true);
    }
  });

  it("names the first approval tag as the first reason of an approval", async () => {
    const { calls, outcome } = run(approvePayload);
    await outcome;

    expect(calls[0]?.context).toMatchObject({
      firstReasonCode: "strong_trajectory",
    });
  });

  it("keeps each person's place in the card and the card's size when the Member removed some", async () => {
    const kept = [items[0]!, items[3]!];
    const { calls, outcome } = run({ ...rejectPayload, items: kept });

    const result = await outcome;

    expect(calls.map((call) => call.context)).toMatchObject([
      { cardOrdinal: 1, cardsShown: 4 },
      { cardOrdinal: 4, cardsShown: 4 },
    ]);
    expect(result).toMatchObject({
      result: {
        items: kept.map((item) => ({ key: item.key, outcome: "decided" })),
      },
      status: "executed",
    });
  });

  describe("what the door says of a person", () => {
    const outcomes: readonly [Answer, string][] = [
      ["state_conflict", "changed"],
      ["evidence_conflict", "changed"],
      ["ineligible", "changed"],
      ["reason_stale", "changed"],
      ["suppressed", "suppressed"],
      ["run_superseded", "superseded"],
      ["role_inactive", "blocked"],
      ["role_brain_not_approved", "blocked"],
      ["run_not_finished", "blocked"],
      ["actor_forbidden", "failed"],
      ["not_found", "failed"],
      ["idempotency_conflict", "failed"],
      ["invalid_request", "failed"],
      ["reason_invalid", "failed"],
      ["reason_required", "failed"],
      ["reason_too_long", "failed"],
      ["replayed", "decided"],
    ];

    it.each(outcomes)("maps %s to %s", async (answer, expected) => {
      const { outcome } = run(
        { ...rejectPayload, items: [items[0]!] },
        { [items[0]!.key]: answer },
      );

      const result = await outcome;

      expect(result).toMatchObject({
        result: { items: [{ key: items[0]!.key, outcome: expected }] },
      });
    });
  });

  describe("how the batch settles", () => {
    const answered = (...given: Answer[]) =>
      Object.fromEntries(
        given.map((answer, index) => [items[index]!.key, answer]),
      );

    it("is partly done when some were decided and some were not, with an outcome for each", async () => {
      const { outcome } = run(
        rejectPayload,
        answered("rejected", "state_conflict", "suppressed", "rejected"),
      );

      const result = await outcome;

      expect(result).toMatchObject({
        outcomeCode: "candidate_decisions_partially_executed",
        status: "partially_executed",
      });
      if (!("result" in result) || result.result === null)
        throw new Error("no result");
      const parsed = candidateDecisionBatchResultSchema.parse(result.result);
      expect(parsed.counts).toEqual({
        blocked: 0,
        changed: 1,
        decided: 2,
        failed: 0,
        suppressed: 1,
        superseded: 0,
      });
      expect(parsed.items.map((item) => item.outcome)).toEqual([
        "decided",
        "changed",
        "suppressed",
        "decided",
      ]);
    });

    it("is stale when nobody was decided because everyone moved on, was superseded or is suppressed", async () => {
      const { outcome } = run(
        rejectPayload,
        answered(
          "state_conflict",
          "run_superseded",
          "suppressed",
          "evidence_conflict",
        ),
      );

      expect(await outcome).toMatchObject({
        outcomeCode: "candidate_decisions_stale",
        status: "stale",
      });
    });

    it("is failed when nobody was decided and something other than a change was the cause", async () => {
      const { outcome } = run(
        rejectPayload,
        answered(
          "role_inactive",
          "state_conflict",
          "state_conflict",
          "not_found",
        ),
      );

      expect(await outcome).toMatchObject({
        outcomeCode: "candidate_decisions_failed",
        status: "failed",
      });
    });

    it("has no outbox event to wake: it started no job", async () => {
      const { outcome } = run(
        rejectPayload,
        answered("rejected", "state_conflict"),
      );

      expect(await outcome).toMatchObject({ outboxEventId: null });
    });
  });

  describe("refusing a payload that is not the tool's", () => {
    const nothingDecided = async (payload: unknown) => {
      const { approveReviewedCandidate, outcome, rejectReviewedCandidate } =
        run(payload);
      expect(await outcome).toEqual({
        outcomeCode: "payload_invalid",
        result: null,
        status: "failed",
      });
      expect(approveReviewedCandidate).not.toHaveBeenCalled();
      expect(rejectReviewedCandidate).not.toHaveBeenCalled();
    };

    it.each([
      ["a stray key", { ...rejectPayload, runId2: runId }],
      ["no items", { ...rejectPayload, items: [] }],
      [
        "51 items",
        {
          ...rejectPayload,
          items: Array.from({ length: 51 }, (_, i) => itemOf(i + 1)),
        },
      ],
      [
        "an item with a key that is not a uuid",
        { ...rejectPayload, items: [{ ...items[0], key: "ada" }] },
      ],
      ["an unknown decision", { ...rejectPayload, decision: "skip" }],
      [
        "a lock version that is not a number",
        {
          ...rejectPayload,
          items: [{ ...items[0], expectedLockVersion: "x" }],
        },
      ],
      [
        "a disposition that cannot be decided from",
        {
          ...rejectPayload,
          items: [{ ...items[0], expectedReviewDisposition: "approved" }],
        },
      ],
      ["a run that is not an id", { ...rejectPayload, runId: "pack" }],
      ["nothing", null],
    ])("refuses %s", async (_label, payload) => {
      await nothingDecided(payload);
    });

    it.each([
      [
        "a rejection with an approval reason",
        { ...rejectPayload, reason: approvePayload.reason },
      ],
      [
        "an approval with a standard reason",
        { ...approvePayload, reason: rejectPayload.reason },
      ],
      [
        "a rejection with a code outside the catalogue",
        {
          ...rejectPayload,
          reason: { ...rejectPayload.reason, code: "too_old" },
        },
      ],
      [
        "an approval with other, which needs a note a batch has none for",
        {
          ...approvePayload,
          reason: { ...approvePayload.reason, codes: ["other"] },
        },
      ],
      [
        "an approval repeating a tag",
        {
          ...approvePayload,
          reason: {
            ...approvePayload.reason,
            codes: ["strong_trajectory", "strong_trajectory"],
          },
        },
      ],
    ])("refuses %s", async (_label, payload) => {
      await nothingDecided(payload);
    });

    const other = "00000000-0000-4000-8000-0000000d00ff";
    it.each([
      ["another chat", { conversationId: other }],
      ["another turn", { turnId: other }],
      ["another tool call", { toolCallId: other }],
    ])(
      "refuses a payload that names %s than the proposal row's own, and decides nobody",
      async (_label, row) => {
        const world = door();
        const result = await executor.execute(
          contextOf(world.ports, {
            proposal: { conversationId, toolCallId, turnId, ...row },
          }),
          rejectPayload,
        );

        expect(result).toEqual({
          outcomeCode: "payload_invalid",
          result: null,
          status: "failed",
        });
        expect(world.rejectReviewedCandidate).not.toHaveBeenCalled();
        expect(world.approveReviewedCandidate).not.toHaveBeenCalled();
      },
    );

    it("decides when the payload names exactly the chat, turn and tool call of the row", async () => {
      const world = door();

      const result = await executor.execute(
        contextOf(world.ports, {
          proposal: { conversationId, toolCallId, turnId },
        }),
        rejectPayload,
      );

      expect(result).toMatchObject({ status: "executed" });
      expect(world.rejectReviewedCandidate).toHaveBeenCalledTimes(4);
    });
  });

  it("settles nothing when a door throws, so the proposal stays held", async () => {
    const world = door({}, new Set([items[2]!.key]));

    const result = await executor.execute(
      contextOf(world.ports),
      rejectPayload,
    );

    expect(result).toEqual({ status: "unavailable" });
    expect(world.rejectReviewedCandidate).toHaveBeenCalledTimes(3);
  });
});

describe("a takeover of a batch whose first click crashed", () => {
  const state: AgentProposedActionState = {
    canConfirm: true,
    conversationId,
    excludedItemKeys: [],
    expiresAt: new Date("2026-11-14T10:30:00.000Z"),
    items: items.map((item) => ({ key: item.key })),
    lockVersion: "0",
    outcomeCode: null,
    payloadSha256: sha,
    proposalId,
    result: null,
    serverNow: confirmedAt,
    status: "pending",
    tier: "candidate_decision",
    toolName: "sourcing_propose_decisions",
    toolVersion: 1,
  };
  const loadAgentProposedActionOrigin = async () =>
    ({
      origin: { conversationId, toolCallId, turnId },
      outcome: "loaded",
    }) as const;
  const begun: BeginAgentProposedActionResult = {
    confirmedAt,
    outcome: "begun",
    payload: rejectPayload,
    toolName: "sourcing_propose_decisions",
    toolVersion: 1,
  };

  it("replays the people the first click decided, decides the rest, and decides nobody twice", async () => {
    const world = door({}, new Set([items[2]!.key]));
    const settles: SettleAgentProposedActionCommand[] = [];
    const audit = recordingAuditContext();
    const dependencies = {
      auditContext: audit.port,
      card: {
        loadAgentProposedAction: async () =>
          ({ outcome: "loaded", proposal: state }) as const,
      } as Pick<AgentProposalCardPort, "loadAgentProposedAction">,
      confirmation: {
        beginAgentProposedAction: async () => begun,
        loadAgentProposedActionOrigin,
        settleAgentProposedAction: async (settle) => {
          settles.push(settle);
          return { outcome: "settled", status: settle.status } as const;
        },
      } satisfies AgentProposalConfirmationPort,
      ports: world.ports,
    };
    const click = (confirmKey: string) =>
      executeProposedAction(dependencies, {
        actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
        confirmKey,
        correlationId: "00000000-0000-4000-8000-0000000d0008",
        excludedItemKeys: [],
        expectedPayloadSha256: sha,
        openGates: [],
        proposalId,
      });

    expect(await click("00000000-0000-4000-8000-0000000d0011")).toEqual({
      outcome: "unavailable",
    });
    expect(settles).toEqual([]);
    expect(world.decided.size).toBe(2);

    const second = await click("00000000-0000-4000-8000-0000000d0012");

    expect(second).toMatchObject({
      outcome: "executed",
      outcomeCode: "candidate_decisions_executed",
    });
    expect(world.decided.size).toBe(4);
    // Items 1 and 2 ran again as replays, item 3 failed once and ran again.
    expect(world.rejectReviewedCandidate).toHaveBeenCalledTimes(3 + 4);
    expect(settles).toHaveLength(1);
    expect(settles[0]).toMatchObject({
      outcomeCode: "candidate_decisions_executed",
      status: "executed",
    });
    // Both attempts ran inside the proposal's audit context.
    expect(audit.opened).toHaveLength(2);
    expect(audit.opened.every((context) => context.kind === "proposal")).toBe(
      true,
    );
  });

  it("hands the executor the conversation the proposal was read to belong to", async () => {
    const world = door();
    const seen: unknown[] = [];
    const dependencies = {
      auditContext: recordingAuditContext().port,
      card: {
        loadAgentProposedAction: async () =>
          ({ outcome: "loaded", proposal: state }) as const,
      } as Pick<AgentProposalCardPort, "loadAgentProposedAction">,
      confirmation: {
        beginAgentProposedAction: async () => ({
          ...begun,
          payload: {
            ...rejectPayload,
            conversationId: "00000000-0000-4000-8000-0000000d00ee",
          },
        }),
        loadAgentProposedActionOrigin,
        settleAgentProposedAction: async (settle) => {
          seen.push(settle.outcomeCode);
          return { outcome: "settled", status: settle.status } as const;
        },
      } satisfies AgentProposalConfirmationPort,
      ports: world.ports,
    };

    const result = await executeProposedAction(dependencies, {
      actor: { actorAuthUserId: ids.authUserId, actorMemberId: ids.memberId },
      confirmKey: "00000000-0000-4000-8000-0000000d0013",
      correlationId: "00000000-0000-4000-8000-0000000d0008",
      excludedItemKeys: [],
      expectedPayloadSha256: sha,
      openGates: [],
      proposalId,
    });

    expect(result).toMatchObject({
      outcome: "failed",
      outcomeCode: "payload_invalid",
    });
    expect(world.rejectReviewedCandidate).not.toHaveBeenCalled();
    expect(seen).toEqual(["payload_invalid"]);
  });
});
