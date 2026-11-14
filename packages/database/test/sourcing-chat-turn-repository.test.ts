import { describe, expect, it, vi } from "vitest";

import {
  runSourcingChatTurn,
  unavailableSourcingCompanyLookup,
  unavailableSourcingExploreValues,
  unavailableSourcingFindCompanies,
  unavailableSourcingPeoplePreview,
  unavailableSourcingResolve,
  type RequestSourcingChatTurnCommand,
  type StopSourcingChatTurnCommand,
} from "@provena/application";
import { companyBrainSections } from "@provena/domain";

import {
  createSourcingChatTurnEnvelopeRepository,
  createSourcingChatTurnRepository,
  type SourcingChatTurnEnvelopeCompletion,
  type SourcingChatTurnQueryExecutor,
} from "../src/sourcing-chat-turn-repository.js";

const ids = {
  aiRun: "66666666-6666-4666-8666-666666666666",
  authUser: "11111111-1111-4111-8111-111111111111",
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  correlation: "88888888-8888-4888-8888-888888888888",
  idempotency: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  outbox: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  prompt: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  role: "33333333-3333-4333-8333-333333333333",
  strategy: "44444444-4444-4444-8444-444444444444",
  turn: "99999999-9999-4999-8999-999999999999",
  version: "55555555-5555-4555-8555-555555555555",
} as const;

const safeDatabaseError = "The runtime database is unavailable.";

const command: RequestSourcingChatTurnCommand = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
  correlationId: ids.correlation,
  idempotencyKey: ids.idempotency,
  message: "Find founding account executives",
  roleId: ids.role,
  strategyId: ids.strategy,
});

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingChatTurnRepository(
      execute as unknown as SourcingChatTurnQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

const claimedRowBase = {
  aiRunId: ids.aiRun,
  answersJson: null,
  baseEstimate: null,
  baseSpec: null,
  baseVersionEstimated: false,
  baseVersionId: null,
  claimToken: ids.claim,
  companyId: ids.company,
  companyName: "Warp",
  jobId: ids.job,
  leaseExpiresAt: new Date("2026-09-18T00:03:00.000Z"),
  memberMessage: "Find founding account executives",
  model: "gpt-5.6-luna",
  outcome: "claimed",
  outputSchema: {},
  promptTemplate: "This prompt is a placeholder.",
  promptVersionId: ids.prompt,
  reasoningEffort: "medium",
  recentTurnsJson: [],
  roleId: ids.role,
  roleTitle: "Founding Account Executive",
  schemaVersion: 6,
  strategyId: null,
  turnId: ids.turn,
  turnKind: "message",
};

describe("requesting a sourcing chat turn", () => {
  it("maps a created result", async () => {
    const { execute, port } = repository([
      {
        aiRunId: ids.aiRun,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "created",
        roleId: ids.role,
        strategyId: ids.strategy,
        turnId: ids.turn,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingChatTurn(command);
    expect(result).toEqual({
      aiRunId: ids.aiRun,
      companyId: ids.company,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      outcome: "created",
      roleId: ids.role,
      strategyId: ids.strategy,
      turnId: ids.turn,
      wasReplayed: false,
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("maps a refusal without reading identifier columns", async () => {
    const { port } = repository([
      {
        aiRunId: null,
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "role_locked",
        roleId: null,
        strategyId: null,
        turnId: null,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingChatTurn(command);
    expect(result).toEqual({ outcome: "role_locked" });
  });

  it("refuses a blank message before sending anything", async () => {
    const { execute, port } = repository([]);
    const result = await port.requestSourcingChatTurn(
      Object.freeze({ ...command, message: "   " }),
    );
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("sends a message request as the message kind", async () => {
    const { execute, port } = repository([
      {
        aiRunId: ids.aiRun,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "created",
        roleId: ids.role,
        strategyId: ids.strategy,
        turnId: ids.turn,
        wasReplayed: false,
      },
    ]);
    await port.requestSourcingChatTurn(command);
    expect(execute.mock.calls[0]).toContain("message");
  });

  it("sends an analysis request as the analysis kind with no words", async () => {
    const { execute, port } = repository([
      {
        aiRunId: ids.aiRun,
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "created",
        roleId: ids.role,
        strategyId: ids.strategy,
        turnId: ids.turn,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingChatTurn(
      Object.freeze({ ...command, kind: "analysis" as const, message: "" }),
    );
    expect(result.outcome).toBe("created");
    expect(execute.mock.calls[0]).toContain("analysis");
  });

  it.each(["strategy_empty", "strategy_not_checklist"])(
    "maps the %s refusal of an analysis",
    async (outcome) => {
      const { port } = repository([
        {
          aiRunId: null,
          companyId: null,
          jobId: null,
          outboxEventId: null,
          outcome,
          roleId: null,
          strategyId: null,
          turnId: null,
          wasReplayed: false,
        },
      ]);
      const result = await port.requestSourcingChatTurn(
        Object.freeze({ ...command, kind: "analysis" as const, message: "" }),
      );
      expect(result).toEqual({ outcome });
    },
  );

  it("refuses an analysis that carries words before sending anything", async () => {
    const { execute, port } = repository([]);
    const result = await port.requestSourcingChatTurn(
      Object.freeze({ ...command, kind: "analysis" as const }),
    );
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an analysis that answers a question bundle before sending anything", async () => {
    const { execute, port } = repository([]);
    const result = await port.requestSourcingChatTurn(
      Object.freeze({
        ...command,
        answers: [{ optionId: "a", questionId: "q", text: null }],
        kind: "analysis" as const,
        message: "",
        questionTurnId: ids.turn,
      }),
    );
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("fails closed on a shape the door could not have produced", async () => {
    const { port } = repository([{ outcome: "created" }]);
    await expect(port.requestSourcingChatTurn(command)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("stopping a sourcing chat turn (PRO-454)", () => {
  const stopCommand: StopSourcingChatTurnCommand = Object.freeze({
    actorAuthUserId: ids.authUser,
    actorMemberId: ids.member,
    correlationId: ids.correlation,
    roleId: ids.role,
    strategyId: ids.strategy,
    turnId: ids.turn,
  });

  it("sends the exact fence to the door and maps a stopped turn", async () => {
    const { execute, port } = repository([
      {
        memberMessage: "Find founding account executives",
        outcome: "stopped",
        strategyId: ids.strategy,
        turnId: ids.turn,
      },
    ]);
    const result = await port.stopSourcingChatTurn(stopCommand);

    expect(result).toEqual({
      memberMessage: "Find founding account executives",
      outcome: "stopped",
      turnId: ids.turn,
    });
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.member,
      ids.authUser,
      ids.role,
      ids.strategy,
      ids.turn,
      ids.correlation,
    ]);
  });

  it("maps an analysis stop to no draft", async () => {
    const { port } = repository([
      {
        memberMessage: null,
        outcome: "already_stopped",
        strategyId: ids.strategy,
        turnId: ids.turn,
      },
    ]);

    expect(await port.stopSourcingChatTurn(stopCommand)).toEqual({
      memberMessage: null,
      outcome: "already_stopped",
      turnId: ids.turn,
    });
  });

  it.each([
    "actor_forbidden",
    "invalid_request",
    "role_locked",
    "role_not_found",
    "thread_not_found",
    "turn_not_found",
  ])(
    "maps the %s refusal without reading identifier columns",
    async (outcome) => {
      const { port } = repository([
        { memberMessage: null, outcome, strategyId: null, turnId: null },
      ]);

      expect(await port.stopSourcingChatTurn(stopCommand)).toEqual({ outcome });
    },
  );

  it("maps the turn that finished first, which carries its identifiers but no draft", async () => {
    const { port } = repository([
      {
        memberMessage: null,
        outcome: "already_settled",
        strategyId: ids.strategy,
        turnId: ids.turn,
      },
    ]);

    expect(await port.stopSourcingChatTurn(stopCommand)).toEqual({
      outcome: "already_settled",
    });
  });

  it("refuses a malformed identifier before sending anything", async () => {
    const { execute, port } = repository([]);

    expect(
      await port.stopSourcingChatTurn(
        Object.freeze({ ...stopCommand, turnId: "not-a-uuid" }),
      ),
    ).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    [{ outcome: "stopped" }],
    [
      {
        memberMessage: "x",
        outcome: "stopped",
        strategyId: ids.strategy,
        turnId: "99999999-9999-4999-8999-999999999990",
      },
    ],
    [
      {
        memberMessage: 7,
        outcome: "stopped",
        strategyId: ids.strategy,
        turnId: ids.turn,
      },
    ],
    [
      {
        memberMessage: "leaked",
        outcome: "role_locked",
        strategyId: null,
        turnId: null,
      },
    ],
    [
      {
        memberMessage: null,
        outcome: "something_else",
        strategyId: null,
        turnId: null,
      },
    ],
  ])(
    "fails closed on a shape the door could not have produced: %j",
    async (row) => {
      const { port } = repository([row]);

      await expect(port.stopSourcingChatTurn(stopCommand)).rejects.toThrow(
        safeDatabaseError,
      );
    },
  );
});

describe("claiming a sourcing chat turn", () => {
  it("regroups one row per source line into a claim", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        sourceKind: "role_brain",
        sourceOrdinal: 0,
        sourceSection: "must_have",
        sourceText: "Owns pipeline",
      },
      {
        ...claimedRowBase,
        sourceKind: "company_brain",
        sourceOrdinal: 0,
        sourceSection: "mission",
        sourceText: "Warp builds the modern terminal.",
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.sources).toEqual([
      {
        kind: "role_brain",
        ordinal: 0,
        section: "must_have",
        text: "Owns pipeline",
      },
      {
        kind: "company_brain",
        ordinal: 0,
        section: "mission",
        text: "Warp builds the modern terminal.",
      },
    ]);
    expect(result.claim.claimToken).toBe(ids.claim);
    expect(result.claim.baseVersionId).toBeNull();
    expect(result.claim.recentTurns).toEqual([]);
  });

  it("preserves all nine Company Brain sections and their per-section ordinals", async () => {
    const sources = companyBrainSections.flatMap((section) =>
      [0, 1].map((ordinal) => ({
        kind: "company_brain" as const,
        ordinal,
        section,
        text: `Synthetic ${section} fact ${ordinal}`,
      })),
    );
    const { port } = repository(
      sources.map((source) => ({
        ...claimedRowBase,
        sourceKind: source.kind,
        sourceOrdinal: source.ordinal,
        sourceSection: source.section,
        sourceText: source.text,
      })),
    );
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.sources).toEqual(sources);
  });

  it("carries up to ten recent turns oldest first", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        recentTurnsJson: [
          {
            agentReply: "I set up a starting search.",
            memberMessage: "Find founding AEs",
          },
          {
            agentReply: "I narrowed it to New York.",
            memberMessage: "Make it New York only",
          },
        ],
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.recentTurns).toEqual([
      {
        agentReply: "I set up a starting search.",
        answers: null,
        memberMessage: "Find founding AEs",
        questions: null,
      },
      {
        agentReply: "I narrowed it to New York.",
        answers: null,
        memberMessage: "Make it New York only",
        questions: null,
      },
    ]);
  });

  it("reads each recent turn's shown components through the component schema, and none from a turn that has none or only unreadable ones", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        recentTurnsJson: [
          {
            agentReply: "Here are two.",
            components: [
              { kind: "text", paragraphs: ["Two companies sell it."] },
              { kind: "company_list" },
              "not a component",
            ],
            memberMessage: "Who sells it?",
          },
          {
            agentReply: "Older.",
            components: [{ kind: "nonsense" }],
            memberMessage: "Before",
          },
          { agentReply: "Oldest.", components: null, memberMessage: "First" },
        ],
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.recentTurns.map((turn) => turn.components)).toEqual([
      [{ kind: "text", paragraphs: ["Two companies sell it."] }],
      undefined,
      undefined,
    ]);
  });

  describe("question bundles and answers written with free text (PRO-484)", () => {
    const options = [
      { id: "metro", label: "The metro area" },
      { id: "city", label: "The city only" },
    ];
    const row = (overrides: Record<string, unknown>) => ({
      ...claimedRowBase,
      sourceKind: null,
      sourceOrdinal: null,
      sourceSection: null,
      sourceText: null,
      ...overrides,
    });

    it("reads an answer the Member typed beside one they chose", async () => {
      const { port } = repository([
        row({
          answersJson: [
            {
              label: "The metro area",
              optionId: "metro",
              prompt: "Which locations count?",
              questionId: "location-scope",
              text: null,
            },
            {
              label: null,
              optionId: null,
              prompt: "Anything else?",
              questionId: "anything-else",
              text: "No finance companies",
            },
          ],
        }),
      ]);
      const result = await port.claimSourcingChatTurn(ids.job);
      expect(result.outcome).toBe("claimed");
      if (result.outcome !== "claimed") return;
      expect(result.claim.answers).toEqual([
        {
          label: "The metro area",
          optionId: "metro",
          prompt: "Which locations count?",
          questionId: "location-scope",
          text: null,
        },
        {
          label: null,
          optionId: null,
          prompt: "Anything else?",
          questionId: "anything-else",
          text: "No finance companies",
        },
      ]);
    });

    it("reads an answer stored before free text existed", async () => {
      const { port } = repository([
        row({
          answersJson: [
            {
              label: "Startup",
              optionId: "startup",
              prompt: "Startup or enterprise?",
              questionId: "employer-type",
            },
          ],
        }),
      ]);
      const result = await port.claimSourcingChatTurn(ids.job);
      expect(result.outcome === "claimed" && result.claim.answers).toEqual([
        {
          label: "Startup",
          optionId: "startup",
          prompt: "Startup or enterprise?",
          questionId: "employer-type",
          text: null,
        },
      ]);
    });

    it.each([
      ["both an option and text", { label: "A", optionId: "a", text: "A" }],
      [
        "neither an option nor text",
        { label: null, optionId: null, text: null },
      ],
      ["a label with no option", { label: "A", optionId: null, text: "A" }],
      ["a non-string text", { label: null, optionId: null, text: 7 }],
    ])("refuses an answer with %s", async (_name, override) => {
      const { port } = repository([
        row({
          answersJson: [{ prompt: "Which?", questionId: "which", ...override }],
        }),
      ]);
      await expect(port.claimSourcingChatTurn(ids.job)).rejects.toThrow(
        safeDatabaseError,
      );
    });

    it("reads a recent turn's bundle with no default and free text, and one from before", async () => {
      const { port } = repository([
        row({
          recentTurnsJson: [
            {
              agentReply: "Which locations count?",
              memberMessage: "Find SDRs",
              questions: [
                {
                  allowFreeText: true,
                  defaultOptionId: null,
                  id: "location-scope",
                  options,
                  prompt: "Which locations count?",
                },
              ],
            },
            {
              agentReply: "Startup or enterprise?",
              memberMessage: "Find AEs",
              questions: [
                {
                  defaultOptionId: "metro",
                  id: "employer-type",
                  options,
                  prompt: "Startup or enterprise?",
                },
              ],
            },
          ],
        }),
      ]);
      const result = await port.claimSourcingChatTurn(ids.job);
      expect(result.outcome).toBe("claimed");
      if (result.outcome !== "claimed") return;
      expect(result.claim.recentTurns.map((turn) => turn.questions)).toEqual([
        [
          {
            allowFreeText: true,
            defaultOptionId: null,
            id: "location-scope",
            options,
            prompt: "Which locations count?",
          },
        ],
        [
          {
            defaultOptionId: "metro",
            id: "employer-type",
            options,
            prompt: "Startup or enterprise?",
          },
        ],
      ]);
    });

    it("refuses a question with no default that does not say whether free text is allowed", async () => {
      const { port } = repository([
        row({
          recentTurnsJson: [
            {
              agentReply: "Which?",
              memberMessage: "Find SDRs",
              questions: [
                { defaultOptionId: null, id: "q", options, prompt: "Which?" },
              ],
            },
          ],
        }),
      ]);
      await expect(port.claimSourcingChatTurn(ids.job)).rejects.toThrow(
        safeDatabaseError,
      );
    });
  });

  it("maps an analysis claim with its stored base estimate", async () => {
    const baseEstimate = { matchCount: 4, sampleSize: 100, totalCount: 18_000 };
    const { port } = repository([
      {
        ...claimedRowBase,
        baseEstimate,
        schemaVersion: 1,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
        turnKind: "analysis",
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.kind).toBe("analysis");
    expect(result.claim.schemaVersion).toBe(1);
    expect(result.claim.baseEstimate).toEqual(baseEstimate);
  });

  it("maps a claim with no stored estimate to a null base estimate", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.kind).toBe("message");
    expect(result.claim.baseEstimate).toBeNull();
  });

  it.each([
    ["an unknown turn kind", { turnKind: "summary" }],
    ["a base estimate that is not an object", { baseEstimate: "4 matches" }],
    ["a missing turn kind", { turnKind: undefined }],
    [
      "an analysis claim on the message envelope version",
      { turnKind: "analysis" },
    ],
    ["a message claim on the analysis envelope version", { schemaVersion: 1 }],
    ["a message claim on an envelope version before 5", { schemaVersion: 4 }],
    ["a message claim on an envelope version past 6", { schemaVersion: 7 }],
    [
      "an analysis claim on a message envelope version",
      { schemaVersion: 6, turnKind: "analysis" },
    ],
  ])("fails closed on %s", async (_name, override) => {
    const { port } = repository([
      {
        ...claimedRowBase,
        ...override,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    await expect(port.claimSourcingChatTurn(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("maps a message pinned to the previous prompt, which the claim reports as envelope 5", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        schemaVersion: 5,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.schemaVersion).toBe(5);
    expect(result.claim.kind).toBe("message");
  });

  it("refuses rows of one claim that disagree about the envelope version", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        schemaVersion: 6,
        sourceKind: "role_brain",
        sourceOrdinal: 0,
        sourceSection: "must_have",
        sourceText: "Outbound.",
      },
      {
        ...claimedRowBase,
        schemaVersion: 5,
        sourceKind: "role_brain",
        sourceOrdinal: 1,
        sourceSection: "must_have",
        sourceText: "Cold calls.",
      },
    ]);
    await expect(port.claimSourcingChatTurn(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("claims with no source lines as a single all-null row", async () => {
    const { port } = repository([
      {
        ...claimedRowBase,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.sources).toEqual([]);
  });

  it("maps a busy outcome with its lease", async () => {
    const allColumnsNull = Object.fromEntries(
      [
        ...Object.keys(claimedRowBase),
        "sourceKind",
        "sourceOrdinal",
        "sourceSection",
        "sourceText",
      ].map((key) => [key, null]),
    );
    const { port } = repository([
      {
        ...allColumnsNull,
        leaseExpiresAt: new Date("2026-09-18T00:03:00.000Z"),
        outcome: "busy",
      },
    ]);
    const result = await port.claimSourcingChatTurn(ids.job);
    expect(result).toEqual({
      outcome: "busy",
      retryAt: "2026-09-18T00:03:00.000Z",
    });
  });

  it("answers not_found for a job id that is not a UUID without a query", async () => {
    const { execute, port } = repository([]);
    const result = await port.claimSourcingChatTurn("not-a-uuid");
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("completing a sourcing chat turn", () => {
  const completeCommand = Object.freeze({
    agentReply: "I added a title filter.",
    aiRunId: ids.aiRun,
    analysis: null,
    assumptions: Object.freeze(["Assumed Ramp means the company Ramp."]),
    claimToken: ids.claim,
    aiCost: { costMicroUsd: 240, status: "calculated" as const },
    criteriaDisplayText: "No ranking criteria yet.",
    estimate: null,
    filtersDisplayText: "Current title includes Founding Account Executive",
    inputTokenCount: 10,
    jobId: ids.job,
    output: { spec: {}, reply: "ok" },
    outputTokenCount: 20,
    preview: null,
    questions: null,
    spec: Object.freeze({
      filters: Object.freeze([]),
      ranking: Object.freeze([]),
      sort: "stable",
    }) as never,
    webSources: Object.freeze([]),
  });

  it("sends a null spec and null display text for a clarifying question", async () => {
    const { execute, port } = repository([
      {
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: null,
        turnId: ids.turn,
        versionNumber: null,
      },
    ]);
    await port.completeSourcingChatTurn(
      Object.freeze({
        ...completeCommand,
        criteriaDisplayText: null,
        filtersDisplayText: null,
        spec: null,
      }),
    );
    expect(execute).toHaveBeenCalledOnce();
    // Positional tagged-template arguments: [strings, jobId, aiRunId,
    // claimToken, spec, agentReply, filtersDisplayText, criteriaDisplayText, ...].
    const callArguments = execute.mock.calls[0]!;
    expect(callArguments[4]).toBeNull(); // spec
    expect(callArguments[6]).toBeNull(); // filtersDisplayText
    expect(callArguments[7]).toBeNull(); // criteriaDisplayText
  });

  it("sends the consulted web sources as the fourteenth positional argument (F12, PRO-262)", async () => {
    const { execute, port } = repository([
      {
        outcome: "completed",
        resultVersionId: ids.version,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      },
    ]);
    await port.completeSourcingChatTurn(
      Object.freeze({
        ...completeCommand,
        webSources: Object.freeze([
          { title: "YC W21 batch", url: "https://ycombinator.com/w21" },
        ]),
      }),
    );
    const callArguments = execute.mock.calls[0]!;
    // Positional tagged-template arguments continue past criteriaDisplayText
    // (index 7): assumptions (8), output (9), inputTokenCount (10),
    // outputTokenCount (11), cost amount (12), cost status (13), preview (14),
    // webSources (15).
    expect(callArguments[15]).toBe(
      JSON.stringify([
        { title: "YC W21 batch", url: "https://ycombinator.com/w21" },
      ]),
    );
  });

  it("sends no analysis for a message and the stored payload for an analysis (PRO-467)", async () => {
    const { execute, port } = repository([
      {
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      },
    ]);
    await port.completeSourcingChatTurn(completeCommand);
    // After the estimate (16) the seventeenth positional argument is the
    // analysis payload.
    expect(execute.mock.calls[0]![18]).toBeNull();

    const analysis = Object.freeze({
      facts: Object.freeze({
        droppedSuggestionCount: 0,
        poolSize: null,
        quantified: false,
        requirementCount: 0,
        sampleSize: null,
        samplePassCount: null,
        totalCountRelation: null,
      }),
      suggestions: Object.freeze([]),
      summary: "The search is about right.",
      verdict: "about_right" as const,
    });
    await port.completeSourcingChatTurn(
      Object.freeze({
        ...completeCommand,
        analysis,
        criteriaDisplayText: null,
        filtersDisplayText: null,
        spec: null,
      }),
    );
    expect(execute.mock.calls[1]![18]).toBe(JSON.stringify(analysis));
  });

  it("maps a completed result", async () => {
    const { port } = repository([
      {
        outcome: "completed",
        resultVersionId: ids.version,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      },
    ]);
    const result = await port.completeSourcingChatTurn(completeCommand);
    expect(result).toEqual({
      outcome: "completed",
      resultVersionId: ids.version,
      strategyId: ids.strategy,
      turnId: ids.turn,
      versionNumber: 1,
    });
  });

  it("maps an unchanged result with no result version", async () => {
    const { port } = repository([
      {
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      },
    ]);
    const result = await port.completeSourcingChatTurn(completeCommand);
    expect(result.outcome).toBe("unchanged");
    expect(result.resultVersionId).toBeNull();
  });

  it("refuses malformed token counts before sending anything", async () => {
    const { execute, port } = repository([]);
    const result = await port.completeSourcingChatTurn(
      Object.freeze({ ...completeCommand, inputTokenCount: -1 }),
    );
    expect(result).toEqual({ outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("failing and dead-lettering a sourcing chat turn", () => {
  it("maps a failed outcome", async () => {
    const { port } = repository([{ outcome: "failed" }]);
    const result = await port.failSourcingChatTurn({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "provider_timeout",
      errorDetail: null,
      jobId: ids.job,
      output: null,
      retryable: true,
    });
    expect(result).toEqual({ outcome: "failed" });
  });

  it("refuses an error code outside the closed allow-list without a query", async () => {
    const { execute, port } = repository([]);
    const result = await port.failSourcingChatTurn({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      // @ts-expect-error -- exercising the runtime allow-list guard
      errorCode: "not_a_real_code",
      errorDetail: null,
      jobId: ids.job,
      output: null,
      retryable: false,
    });
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("serializes a structured failure detail to the bounded plain-text sixth argument, and the rejected envelope to the seventh", async () => {
    const { execute, port } = repository([{ outcome: "failed" }]);
    await port.failSourcingChatTurn({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "sourcing_chat_output_invalid",
      errorDetail: {
        issues: [{ code: "too_big", path: "filters.3.values" }],
        reason: "spec_schema_invalid",
      },
      jobId: ids.job,
      output: { assumptions: [], reply: "Could not update.", spec: null },
      retryable: false,
    });
    // Positional tagged-template arguments: [strings, jobId, aiRunId,
    // claimToken, errorCode, retryable, errorDetail, output].
    const callArguments = execute.mock.calls[0]!;
    expect(callArguments[6]).toBe(
      "spec_schema_invalid issues=[filters.3.values: too_big]",
    );
    expect(callArguments[7]).toBe(
      JSON.stringify({
        assumptions: [],
        reply: "Could not update.",
        spec: null,
      }),
    );
  });

  it("sends null for both the reason and the rejected envelope when neither is known", async () => {
    const { execute, port } = repository([{ outcome: "failed" }]);
    await port.failSourcingChatTurn({
      aiRunId: ids.aiRun,
      claimToken: ids.claim,
      errorCode: "provider_refused",
      errorDetail: null,
      jobId: ids.job,
      output: null,
      retryable: false,
    });
    const callArguments = execute.mock.calls[0]!;
    expect(callArguments[6]).toBeNull();
    expect(callArguments[7]).toBeNull();
  });

  it("maps a dead-lettered outcome", async () => {
    const { port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    const result = await port.deadLetterSourcingChatTurn(ids.job);
    expect(result).toEqual({ outcome: "dead_lettered" });
  });

  it("maps a busy dead-letter outcome with its lease", async () => {
    const { port } = repository([
      {
        leaseExpiresAt: new Date("2026-09-18T00:03:00.000Z"),
        outcome: "busy",
      },
    ]);
    const result = await port.deadLetterSourcingChatTurn(ids.job);
    expect(result).toEqual({
      outcome: "busy",
      retryAt: "2026-09-18T00:03:00.000Z",
    });
  });
});

describe("recording sourcing chat turn progress (F8)", () => {
  it("sends the exact fence and progress fields to the door", async () => {
    const { execute, port } = repository([{ outcome: "recorded" }]);
    const result = await port.recordSourcingChatTurnProgress({
      claimToken: ids.claim,
      creditsUsedMilli: 0,
      jobId: ids.job,
      progressDetail: "Ramp",
      progressLabel: "looking_up",
      toolCallCount: 1,
    });
    expect(result).toEqual({ outcome: "recorded" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each(["not_found", "stale"] as const)(
    "maps a %s outcome",
    async (outcome) => {
      const { port } = repository([{ outcome }]);
      const result = await port.recordSourcingChatTurnProgress({
        claimToken: ids.claim,
        creditsUsedMilli: 0,
        jobId: ids.job,
        progressDetail: null,
        progressLabel: "drafting_filters",
        toolCallCount: 2,
      });
      expect(result).toEqual({ outcome });
    },
  );

  it("accepts exploring_values (F10) with no detail", async () => {
    const { execute, port } = repository([{ outcome: "recorded" }]);
    const result = await port.recordSourcingChatTurnProgress({
      claimToken: ids.claim,
      creditsUsedMilli: 0,
      jobId: ids.job,
      progressDetail: null,
      progressLabel: "exploring_values",
      toolCallCount: 1,
    });
    expect(result).toEqual({ outcome: "recorded" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("accepts finding_companies (F11) with no detail", async () => {
    const { execute, port } = repository([{ outcome: "recorded" }]);
    const result = await port.recordSourcingChatTurnProgress({
      claimToken: ids.claim,
      creditsUsedMilli: 60,
      jobId: ids.job,
      progressDetail: null,
      progressLabel: "finding_companies",
      toolCallCount: 1,
    });
    expect(result).toEqual({ outcome: "recorded" });
    expect(execute).toHaveBeenCalledOnce();
  });

  it.each([
    "reading_context",
    "looking_up_companies",
    "searching_web",
    "drafting_proposal",
    "answering",
  ] as const)(
    "accepts the search-provider label %s with no detail",
    async (progressLabel) => {
      const { execute, port } = repository([{ outcome: "recorded" }]);
      const result = await port.recordSourcingChatTurnProgress({
        claimToken: ids.claim,
        creditsUsedMilli: 0,
        jobId: ids.job,
        progressDetail: null,
        progressLabel,
        toolCallCount: 12,
      });
      expect(result).toEqual({ outcome: "recorded" });
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]!.slice(1)).toEqual([
        ids.job,
        ids.claim,
        progressLabel,
        null,
        12,
        0,
      ]);
    },
  );

  it.each([
    ["queued", "queued"],
    ["an unknown label", "thinking_hard"],
  ])("refuses %s without a query", async (_name, progressLabel) => {
    const { execute, port } = repository([]);
    const result = await port.recordSourcingChatTurnProgress({
      claimToken: ids.claim,
      creditsUsedMilli: 0,
      jobId: ids.job,
      progressDetail: null,
      progressLabel,
      toolCallCount: 0,
    } as never);
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses a malformed job id without a query", async () => {
    const { execute, port } = repository([]);
    const result = await port.recordSourcingChatTurnProgress({
      claimToken: ids.claim,
      creditsUsedMilli: 0,
      jobId: "not-a-uuid",
      progressDetail: null,
      progressLabel: "drafting_filters",
      toolCallCount: 0,
    });
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("throws the safe database error when the query rejects", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("boom"));
    const port = createSourcingChatTurnRepository(
      execute as unknown as SourcingChatTurnQueryExecutor,
      () => new Error(safeDatabaseError),
    );
    await expect(
      port.recordSourcingChatTurnProgress({
        claimToken: ids.claim,
        creditsUsedMilli: 0,
        jobId: ids.job,
        progressDetail: null,
        progressLabel: "drafting_filters",
        toolCallCount: 0,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("admitting a resolve-tool lookup (F8)", () => {
  it.each(["admitted", "waiting", "not_found", "stale"] as const)(
    "maps a %s outcome",
    async (outcome) => {
      const { port } = repository([{ nextEligibleAt: null, outcome }]);
      const result = await port.admitSourcingChatLookup({
        claimToken: ids.claim,
        endpoint: "identify",
        jobId: ids.job,
      });
      expect(result).toEqual({ outcome });
    },
  );

  it("sends the exact fence and endpoint to the door", async () => {
    const { execute, port } = repository([
      { nextEligibleAt: null, outcome: "admitted" },
    ]);
    await port.admitSourcingChatLookup({
      claimToken: ids.claim,
      endpoint: "autocomplete",
      jobId: ids.job,
    });
    expect(execute).toHaveBeenCalledOnce();
  });

  it("refuses a malformed claim token without a query", async () => {
    const { execute, port } = repository([]);
    const result = await port.admitSourcingChatLookup({
      claimToken: "not-a-uuid",
      endpoint: "identify",
      jobId: ids.job,
    });
    expect(result).toEqual({ outcome: "not_found" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an unexpected outcome from the database rather than trusting it", async () => {
    const { port } = repository([
      { nextEligibleAt: null, outcome: "unexpected" },
    ]);
    await expect(
      port.admitSourcingChatLookup({
        claimToken: ids.claim,
        endpoint: "identify",
        jobId: ids.job,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});

describe("the envelope doors (PRO-481)", () => {
  function envelopeRepository(rows: unknown) {
    const execute = vi.fn().mockResolvedValue(rows);
    return {
      execute,
      store: createSourcingChatTurnEnvelopeRepository(
        execute as unknown as SourcingChatTurnQueryExecutor,
        () => new Error(safeDatabaseError),
      ),
    };
  }

  const threadColumns = {
    jobDescriptionText: "Hire a founding AE.",
    locked: false,
    newestRunSource: "exa_search",
    promptText: "Senior AEs from Ramp.",
    queryPlan: { schemaVersion: 1, variants: [{ numResults: 10, query: "q" }] },
  };

  it("claims through the v2 door and splits the thread context from the claim", async () => {
    const { execute, store } = envelopeRepository([
      {
        ...claimedRowBase,
        ...threadColumns,
        sourceKind: "role_brain",
        sourceOrdinal: 0,
        sourceSection: "must_have",
        sourceText: "Owns pipeline",
      },
      {
        ...claimedRowBase,
        ...threadColumns,
        sourceKind: "company_brain",
        sourceOrdinal: 0,
        sourceSection: "mission",
        sourceText: "Warp builds the modern terminal.",
      },
    ]);
    const result = await store.claimSourcingChatTurnV2(ids.job);
    expect(result.claim.outcome).toBe("claimed");
    expect(result.thread).toEqual(threadColumns);
    expect(String(execute.mock.calls[0]?.[0]?.join("?"))).toContain(
      "private.claim_sourcing_chat_turn_v2(",
    );
    if (result.claim.outcome !== "claimed") return;
    expect(result.claim.claim.sources).toHaveLength(2);
  });

  it("answers a refusal with no thread context", async () => {
    const refusal = Object.fromEntries([
      ...Object.keys(claimedRowBase).map((key) => [key, null]),
      ["sourceKind", null],
      ["sourceOrdinal", null],
      ["sourceSection", null],
      ["sourceText", null],
      ...Object.keys(threadColumns).map((key) => [key, null]),
    ]);
    const { store } = envelopeRepository([
      { ...refusal, outcome: "already_completed", jobId: ids.job },
    ]);
    const result = await store.claimSourcingChatTurnV2(ids.job);
    expect(result).toEqual({
      claim: { outcome: "already_completed" },
      thread: null,
    });
  });

  it("refuses a claim row that lacks a thread column or carries an extra one", async () => {
    const missing: Record<string, unknown> = { ...threadColumns };
    delete missing.jobDescriptionText;
    for (const row of [
      { ...claimedRowBase, ...missing },
      { ...claimedRowBase, ...threadColumns, surprise: 1 },
    ]) {
      const { store } = envelopeRepository([
        {
          ...row,
          sourceKind: null,
          sourceOrdinal: null,
          sourceSection: null,
          sourceText: null,
        },
      ]);
      await expect(store.claimSourcingChatTurnV2(ids.job)).rejects.toThrow(
        safeDatabaseError,
      );
    }
  });

  it("refuses a thread context that differs between rows of one claim", async () => {
    const { store } = envelopeRepository([
      {
        ...claimedRowBase,
        ...threadColumns,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
      {
        ...claimedRowBase,
        ...threadColumns,
        locked: true,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    await expect(store.claimSourcingChatTurnV2(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("refuses an unknown run source", async () => {
    const { store } = envelopeRepository([
      {
        ...claimedRowBase,
        ...threadColumns,
        newestRunSource: "candidate_csv",
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ]);
    await expect(store.claimSourcingChatTurnV2(ids.job)).rejects.toThrow(
      safeDatabaseError,
    );
  });

  it("answers not_found for a job id that is not a UUID without a query", async () => {
    const { execute, store } = envelopeRepository([]);
    expect(await store.claimSourcingChatTurnV2("nope")).toEqual({
      claim: { outcome: "not_found" },
      thread: null,
    });
    expect(execute).not.toHaveBeenCalled();
  });

  const envelopeCommand: SourcingChatTurnEnvelopeCompletion = Object.freeze({
    agentReply: "Here is a proposal.",
    aiRunId: ids.aiRun,
    analysis: null,
    assumptions: Object.freeze([]),
    claimToken: ids.claim,
    components: Object.freeze([{ kind: "proposal" }]),
    costMicroUsd: 1500,
    aiCost: { costMicroUsd: 240, status: "calculated" as const },
    criteriaDisplayText: "Criteria",
    envelopeVersion: 6,
    estimate: null,
    filtersDisplayText: "Filters",
    inputTokenCount: 10,
    jobId: ids.job,
    output: { reply: "ok" },
    outputTokenCount: 20,
    preview: null,
    promptText: "The refined prompt.",
    queryPlan: Object.freeze({ schemaVersion: 1, variants: [] }),
    questions: null,
    spec: Object.freeze({ kind: "checklist" }) as never,
    turnIntent: "proposal",
    webSources: Object.freeze([]),
  });

  it("completes through the 23-argument door with the envelope columns last", async () => {
    const { execute, store } = envelopeRepository([
      {
        outcome: "completed",
        resultVersionId: ids.version,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 2,
      },
    ]);
    const result =
      await store.completeSourcingChatTurnEnvelope(envelopeCommand);
    expect(result).toMatchObject({ outcome: "completed" });
    const values = execute.mock.calls[0]!.slice(1);
    expect(values).toHaveLength(24);
    expect(values.slice(11, 13)).toEqual([240, "calculated"]);
    expect(values.slice(18)).toEqual([
      "proposal",
      6,
      JSON.stringify([{ kind: "proposal" }]),
      "The refined prompt.",
      JSON.stringify({ schemaVersion: 1, variants: [] }),
      1500,
    ]);
  });

  it("sends nulls for an envelope a turn did not write", async () => {
    const { execute, store } = envelopeRepository([
      {
        outcome: "unchanged",
        resultVersionId: null,
        strategyId: ids.strategy,
        turnId: ids.turn,
        versionNumber: 1,
      },
    ]);
    await store.completeSourcingChatTurnEnvelope({
      ...envelopeCommand,
      components: null,
      envelopeVersion: null,
      promptText: null,
      queryPlan: null,
      turnIntent: null,
    });
    expect(execute.mock.calls[0]!.slice(19)).toEqual([
      null,
      null,
      null,
      null,
      null,
      1500,
    ]);
  });

  it.each([
    ["a negative dollar cost", { costMicroUsd: -1 }],
    ["a fractional dollar cost", { costMicroUsd: 0.5 }],
    ["an envelope version of zero", { envelopeVersion: 0 }],
    ["a calculated cost with no amount", { aiCost: { status: "calculated" } }],
    ["a negative cost", { aiCost: { costMicroUsd: -1, status: "calculated" } }],
    ["a bad job id", { jobId: "nope" }],
  ])("refuses %s before sending anything", async (_label, override) => {
    const { execute, store } = envelopeRepository([]);
    expect(
      await store.completeSourcingChatTurnEnvelope({
        ...envelopeCommand,
        ...override,
      } as never),
    ).toEqual({ outcome: "stale" });
    expect(execute).not.toHaveBeenCalled();
  });

  describe("a turn pinned to the previous prompt (PRO-484)", () => {
    const claimRows = (schemaVersion: number) => [
      {
        ...claimedRowBase,
        ...threadColumns,
        schemaVersion,
        sourceKind: null,
        sourceOrdinal: null,
        sourceSection: null,
        sourceText: null,
      },
    ];

    async function runThrough(schemaVersion: number) {
      const { store } = envelopeRepository(claimRows(schemaVersion));
      const respond = vi.fn().mockResolvedValue({
        errorCode: "provider_unavailable",
        outcome: "failed",
        retryable: false,
      });
      const database = {
        admitExaCompanyLookup: vi.fn(),
        admitSourcingChatLookup: vi.fn(),
        claimSourcingChatTurn: vi.fn(),
        claimSourcingChatTurnV2: store.claimSourcingChatTurnV2,
        completeSourcingChatTurn: vi.fn(),
        completeSourcingChatTurnEnvelope: vi.fn(),
        deadLetterSourcingChatTurn: vi.fn(),
        failSourcingChatTurn: vi.fn().mockResolvedValue({ outcome: "failed" }),
        recordExaCompanyLookupCooldown: vi.fn(),
        recordSourcingChatTurnProgress: vi
          .fn()
          .mockResolvedValue({ outcome: "recorded" }),
        recordSourcingChatTurnSpend: vi.fn(),
        recordSourcingSystemTurn: vi.fn(),
        requestSourcingChatTurn: vi.fn(),
        stopSourcingChatTurn: vi.fn(),
      };
      const result = await runSourcingChatTurn(
        database as never,
        { respond },
        {
          companyFacts: null,
          companyLookup: unavailableSourcingCompanyLookup,
          explore: unavailableSourcingExploreValues,
          findCompanies: unavailableSourcingFindCompanies,
          preview: unavailableSourcingPeoplePreview,
          resolve: unavailableSourcingResolve,
        },
        ids.job,
        { now: () => new Date("2026-10-31T00:00:00.000Z") },
      );
      return { database, respond, result };
    }

    it("runs the previous envelope branch, as the repository maps it, instead of refusing the claim", async () => {
      const { database, respond, result } = await runThrough(5);
      expect(result.outcome).toBe("failed");
      expect(respond).toHaveBeenCalledOnce();
      expect(respond.mock.calls[0]![0]).toMatchObject({ schemaVersion: 5 });
      // The search-provider branch writes reading_context first; this one
      // does not, and it never completes through the envelope door.
      expect(database.recordSourcingChatTurnProgress).not.toHaveBeenCalled();
      expect(database.failSourcingChatTurn).toHaveBeenCalledOnce();
    });

    it("runs the search-provider branch for a turn pinned to the new prompt", async () => {
      const { database, respond } = await runThrough(6);
      expect(respond.mock.calls[0]![0]).toMatchObject({ schemaVersion: 6 });
      expect(database.recordSourcingChatTurnProgress).toHaveBeenCalledWith(
        expect.objectContaining({ progressLabel: "reading_context" }),
      );
    });
  });

  it("adds a lookup's spend through the spend door by job id alone", async () => {
    const { execute, store } = envelopeRepository([{ outcome: "recorded" }]);
    expect(
      await store.recordSourcingChatTurnSpend({
        costMicroUsd: 7_000,
        jobId: ids.job,
      }),
    ).toEqual({ outcome: "recorded" });
    expect(execute.mock.calls[0]!.slice(1)).toEqual([ids.job, 7_000]);
    const text = String(execute.mock.calls[0]![0].join("?"));
    expect(text).toContain("private.record_sourcing_chat_turn_spend(");
    expect(text).toContain("int8");
    expect(text).not.toContain("claim");
  });

  it("maps a spend for a job with no message turn", async () => {
    const { store } = envelopeRepository([{ outcome: "not_found" }]);
    expect(
      await store.recordSourcingChatTurnSpend({
        costMicroUsd: 1,
        jobId: ids.job,
      }),
    ).toEqual({ outcome: "not_found" });
  });

  it.each([
    ["a malformed job id", { costMicroUsd: 1, jobId: "nope" }],
    ["a negative amount", { costMicroUsd: -1, jobId: ids.job }],
    ["a fractional amount", { costMicroUsd: 1.5, jobId: ids.job }],
    [
      "an amount past the door's bound",
      { costMicroUsd: 10_000_001, jobId: ids.job },
    ],
  ])("refuses %s without a query", async (_name, command) => {
    const { execute, store } = envelopeRepository([]);
    expect(await store.recordSourcingChatTurnSpend(command)).toEqual({
      outcome: "not_found",
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it("refuses an unexpected spend outcome rather than trusting it", async () => {
    const { store } = envelopeRepository([{ outcome: "stale" }]);
    await expect(
      store.recordSourcingChatTurnSpend({ costMicroUsd: 1, jobId: ids.job }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("records a system turn and returns its id, or null when the fence fails", async () => {
    const { execute, store } = envelopeRepository([{ turnId: ids.turn }]);
    const components = [{ kind: "run_status" as const }];
    expect(
      await store.recordSourcingSystemTurn({
        claimToken: ids.claim,
        components,
        jobId: ids.job,
        runId: ids.strategy,
      }),
    ).toBe(ids.turn);
    expect(execute.mock.calls[0]!.slice(1)).toEqual([
      ids.job,
      ids.claim,
      ids.strategy,
      JSON.stringify(components),
    ]);
    const stale = envelopeRepository([{ turnId: null }]);
    expect(
      await stale.store.recordSourcingSystemTurn({
        claimToken: ids.claim,
        components,
        jobId: ids.job,
        runId: ids.strategy,
      }),
    ).toBeNull();
    const bad = envelopeRepository([{ turnId: "nope" }]);
    await expect(
      bad.store.recordSourcingSystemTurn({
        claimToken: ids.claim,
        components,
        jobId: ids.job,
        runId: ids.strategy,
      }),
    ).rejects.toThrow(safeDatabaseError);
  });
});
