import { describe, expect, it, vi } from "vitest";

import { createAgentConversationRepository } from "../src/agent-conversation-repository.ts";
import type { AgentConversationQueryExecutor } from "../src/agent-conversation-repository.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const runner = { ...actor, turnId: id(3), runnerToken: id(4) };
const change = {
  ...actor,
  conversationId: id(5),
  correlationId: id(6),
  expectedLockVersion: "7",
};
const at = new Date("2026-11-13T10:00:00.000Z");

function setup(result: unknown) {
  const statements: string[] = [];
  const values: unknown[][] = [];
  const execute: AgentConversationQueryExecutor = vi.fn(
    async (sql, ...parameters) => {
      statements.push(sql.join("?"));
      values.push(parameters);
      return result;
    },
  );
  return {
    port: createAgentConversationRepository(
      execute,
      () => new Error("runtime database error"),
    ),
    statements,
    values,
  };
}

const startedRow = {
  outcome: "started",
  conversationId: id(10),
  turnId: id(11),
  turnSequence: 2,
  turnStatus: "running",
  runnerToken: id(12),
  leaseExpiresAt: at,
  promptVersionId: id(13),
  provider: "provider",
  model: "model",
  reasoningEffort: null,
  promptTemplate: "template",
};
const emptyRequestRow = {
  outcome: "turn_in_progress",
  conversationId: null,
  turnId: null,
  turnSequence: null,
  turnStatus: null,
  runnerToken: null,
  leaseExpiresAt: null,
  promptVersionId: null,
  provider: null,
  model: null,
  reasoningEffort: null,
  promptTemplate: null,
};
const request = {
  ...actor,
  conversationId: null,
  correlationId: id(7),
  focusCompanyId: id(8),
  focusRoleId: null,
  idempotencyKey: id(9),
  messageText: "Hello",
  retryOfTurnId: null,
};

describe("agent turn runner repository", () => {
  it("calls the request door with every argument and reads a started turn", async () => {
    const fixture = setup([startedRow]);
    await expect(fixture.port.requestAgentTurn(request)).resolves.toEqual({
      outcome: "started",
      conversationId: id(10),
      turnId: id(11),
      turnSequence: 2,
      runnerToken: id(12),
      leaseExpiresAt: at,
      prompt: {
        versionId: id(13),
        provider: "provider",
        model: "model",
        reasoningEffort: null,
        template: "template",
      },
    });
    expect(fixture.statements[0]).toContain("private.request_agent_turn(");
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      null,
      "Hello",
      id(8),
      null,
      id(9),
      null,
      id(7),
    ]);
  });

  it("reads a replay without a token or prompt", async () => {
    const fixture = setup([
      {
        ...emptyRequestRow,
        outcome: "replayed",
        conversationId: id(10),
        turnId: id(11),
        turnSequence: 1,
        turnStatus: "failed",
      },
    ]);
    await expect(fixture.port.requestAgentTurn(request)).resolves.toEqual({
      outcome: "replayed",
      conversationId: id(10),
      turnId: id(11),
      turnSequence: 1,
      turnStatus: "failed",
    });
  });

  it.each([
    "actor_forbidden",
    "conversation_archived",
    "focus_not_found",
    "idempotency_conflict",
    "invalid_request",
    "member_rate_limited",
    "member_turn_limit",
    "not_found",
    "prompt_unavailable",
    "retry_not_allowed",
    "turn_in_progress",
  ])("reads the closed refusal %s", async (outcome) => {
    const fixture = setup([{ ...emptyRequestRow, outcome }]);
    await expect(fixture.port.requestAgentTurn(request)).resolves.toEqual({
      outcome,
    });
  });

  it.each([
    ["an unknown outcome", [{ ...emptyRequestRow, outcome: "maybe" }]],
    ["an extra key", [{ ...emptyRequestRow, extra: 1 }]],
    [
      "a missing key",
      [{ outcome: "not_found", conversationId: null, turnId: null }],
    ],
    ["no row", []],
    ["two rows", [emptyRequestRow, emptyRequestRow]],
    ["a non-array result", { outcome: "not_found" }],
    ["a started row without a token", [{ ...startedRow, runnerToken: null }]],
    [
      "a refusal that carries a token",
      [{ ...emptyRequestRow, runnerToken: id(1) }],
    ],
    [
      "a replay that carries a token",
      [
        {
          ...startedRow,
          outcome: "replayed",
          leaseExpiresAt: null,
          promptVersionId: null,
          provider: null,
          model: null,
          promptTemplate: null,
        },
      ],
    ],
    ["a malformed turn id", [{ ...startedRow, turnId: "nope" }]],
    [
      "an unknown turn status on a replay",
      [
        {
          ...emptyRequestRow,
          outcome: "replayed",
          conversationId: id(10),
          turnId: id(11),
          turnSequence: 1,
          turnStatus: "paused",
        },
      ],
    ],
    ["a bad timestamp", [{ ...startedRow, leaseExpiresAt: "yesterday" }]],
  ])("throws the runtime error on %s", async (_name, result) => {
    const fixture = setup(result);
    await expect(fixture.port.requestAgentTurn(request)).rejects.toThrow(
      "runtime database error",
    );
  });

  it("throws the runtime error when the query fails", async () => {
    const port = createAgentConversationRepository(
      () => Promise.reject(new Error("connection refused: secret text")),
      () => new Error("runtime database error"),
    );
    await expect(port.requestAgentTurn(request)).rejects.toThrow(
      "runtime database error",
    );
  });

  it("sends a step with JSON as text and the cost as a number", async () => {
    const fixture = setup([
      { outcome: "recorded", messageId: id(20), messageOrdinal: 4 },
    ]);
    await expect(
      fixture.port.recordAgentTurnStep({
        ...runner,
        assistantText: "Answer",
        cost: { status: "unknown" as const },
        displayJson: { card: 1 },
        final: false,
        inputTokens: 10,
        outputTokens: 5,
        providerStateJson: null,
        stepIndex: 2,
      }),
    ).resolves.toEqual({
      outcome: "recorded",
      messageId: id(20),
      messageOrdinal: 4,
    });
    expect(fixture.statements[0]).toContain("private.record_agent_turn_step(");
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      2,
      "Answer",
      '{"card":1}',
      null,
      10,
      5,
      null,
      false,
      "unknown",
    ]);
  });

  it("sends a priced step's exact amount and its status", async () => {
    const fixture = setup([
      { outcome: "recorded", messageId: id(20), messageOrdinal: 4 },
    ]);
    await fixture.port.recordAgentTurnStep({
      ...runner,
      assistantText: "Answer",
      cost: { costMicroUsd: 400, status: "calculated" },
      displayJson: null,
      final: true,
      inputTokens: 100,
      outputTokens: 20,
      providerStateJson: null,
      stepIndex: 0,
    });
    expect(fixture.values[0]?.slice(-3)).toEqual([400, true, "calculated"]);
  });

  it("sends a cost the door cannot record as no status, which the door refuses", async () => {
    const fixture = setup([
      { outcome: "invalid_request", messageId: null, messageOrdinal: null },
    ]);
    await fixture.port.recordAgentTurnStep({
      ...runner,
      assistantText: "Answer",
      cost: { costMicroUsd: -1, status: "calculated" },
      displayJson: null,
      final: true,
      inputTokens: 100,
      outputTokens: 20,
      providerStateJson: null,
      stepIndex: 0,
    });
    expect(fixture.values[0]?.slice(-3)).toEqual([null, true, null]);
  });

  it.each([
    "stale",
    "limit_reached",
    "not_found",
    "actor_forbidden",
    "invalid_request",
  ])("reads the step refusal %s", async (outcome) => {
    const fixture = setup([{ outcome, messageId: null, messageOrdinal: null }]);
    await expect(
      fixture.port.recordAgentTurnStep({
        ...runner,
        assistantText: "a",
        cost: { costMicroUsd: 0, status: "calculated" as const },
        displayJson: null,
        final: true,
        inputTokens: 0,
        outputTokens: 0,
        providerStateJson: null,
        stepIndex: 0,
      }),
    ).resolves.toEqual({ outcome });
  });

  it("reads tool call begin and settle", async () => {
    const begin = setup([
      {
        outcome: "replayed",
        toolCallId: id(30),
        toolCallOrdinal: 5,
        toolCallStatus: "ok",
      },
    ]);
    await expect(
      begin.port.beginAgentToolCall({
        ...runner,
        inputJson: { a: 1 },
        personalData: "none",
        providerCallId: "call",
        tier: "read",
        toolCallId: id(30),
        toolName: "find_people",
        toolVersion: 1,
      }),
    ).resolves.toEqual({
      outcome: "replayed",
      toolCallId: id(30),
      toolCallOrdinal: 5,
      toolCallStatus: "ok",
    });
    expect(begin.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      id(30),
      "call",
      "find_people",
      1,
      "read",
      "none",
      '{"a":1}',
    ]);

    const settle = setup([
      { outcome: "settled", toolCallId: id(30), toolCallStatus: "refused" },
    ]);
    await expect(
      settle.port.settleAgentToolCall({
        ...runner,
        modelResultJson: null,
        outcomeReason: "no_access",
        resultJson: null,
        resultKind: null,
        status: "refused",
        subjectPersonIds: [id(40)],
        toolCallId: id(30),
      }),
    ).resolves.toEqual({
      outcome: "settled",
      toolCallId: id(30),
      toolCallStatus: "refused",
    });
    expect(settle.values[0]).toEqual([
      id(1),
      id(2),
      id(3),
      id(4),
      id(30),
      "refused",
      "no_access",
      null,
      null,
      null,
      [id(40)],
    ]);
  });

  it.each(["idempotency_conflict", "limit_reached", "stale"])(
    "reads the begin refusal %s",
    async (outcome) => {
      const fixture = setup([
        {
          outcome,
          toolCallId: null,
          toolCallOrdinal: null,
          toolCallStatus: null,
        },
      ]);
      await expect(
        fixture.port.beginAgentToolCall({
          ...runner,
          inputJson: {},
          personalData: "none",
          providerCallId: "call",
          tier: "read",
          toolCallId: id(30),
          toolName: "find_people",
          toolVersion: 1,
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("reads complete, fail and control results", async () => {
    await expect(
      setup([
        { outcome: "completed", turnStatus: "succeeded" },
      ]).port.completeAgentTurn(runner),
    ).resolves.toEqual({ outcome: "completed" });
    await expect(
      setup([
        { outcome: "tool_call_open", turnStatus: null },
      ]).port.completeAgentTurn(runner),
    ).resolves.toEqual({ outcome: "tool_call_open" });
    await expect(
      setup([{ outcome: "failed", turnStatus: "failed" }]).port.failAgentTurn({
        ...runner,
        errorCode: "provider_timeout",
      }),
    ).resolves.toEqual({ outcome: "failed" });
    await expect(
      setup([
        { outcome: "running", leaseExpiresAt: at },
      ]).port.loadAgentTurnControl(runner),
    ).resolves.toEqual({ outcome: "running", leaseExpiresAt: at });
    await expect(
      setup([
        { outcome: "stopped", leaseExpiresAt: null },
      ]).port.loadAgentTurnControl(runner),
    ).resolves.toEqual({ outcome: "stopped" });
    await expect(
      setup([
        { outcome: "completed", turnStatus: "failed" },
      ]).port.completeAgentTurn(runner),
    ).rejects.toThrow("runtime database error");
    await expect(
      setup([
        { outcome: "running", leaseExpiresAt: null },
      ]).port.loadAgentTurnControl(runner),
    ).rejects.toThrow("runtime database error");
  });
});

const contextMessage = {
  author: "assistant",
  kind: "message",
  ordinal: 2,
  providerState: { reasoning: 1 },
  status: "complete",
  stepIndex: 0,
  text: "Answer",
};
const contextTool = {
  input: { q: 1 },
  kind: "tool_call",
  modelResult: { n: 1 },
  ordinal: 3,
  outcomeReason: null,
  providerCallId: "call-1",
  resultKind: "role_list",
  status: "ok",
  toolName: "roles_list",
};
const contextJson = {
  conversation: {
    companyId: id(50),
    companyName: "Company",
    id: id(5),
    roleId: null,
    roleTitle: null,
  },
  history: [
    {
      full: true,
      items: [contextMessage, contextTool],
      memberText: "Earlier question",
      sequence: 2,
      status: "succeeded",
      turnId: id(21),
    },
    {
      full: false,
      items: [
        { ...contextMessage, providerState: null },
        { ...contextTool, input: null, modelResult: null },
      ],
      memberText: "First question",
      sequence: 1,
      status: "failed",
      turnId: id(20),
    },
  ],
  member: { displayName: "Member" },
  systemNotes: [
    {
      ordinal: 4,
      text: `Proposed action ${id(30)} (sourcing_run_search) settled: executed.`,
    },
    { ordinal: 9, text: `Job sourcing_run ${id(31)} settled: done.` },
  ],
  turn: {
    id: id(3),
    memberText: "Question",
    retryOfTurnId: null,
    sequence: 3,
  },
};
const contextCommand = { ...runner, fullTurns: 6, maxTurns: 20 };

describe("agent turn context reader", () => {
  it("reads the fenced context with exact keys", async () => {
    const { port, values, statements } = setup([
      { outcome: "loaded", contextJson },
    ]);
    const result = await port.loadAgentTurnContext(contextCommand);
    expect(result).toMatchObject({
      outcome: "loaded",
      context: {
        conversation: { companyName: "Company", roleTitle: null },
        member: { displayName: "Member" },
        turn: { memberText: "Question", sequence: 3 },
      },
    });
    if (result.outcome !== "loaded") throw new Error("expected loaded");
    expect(result.context.history.map((turn) => turn.sequence)).toEqual([2, 1]);
    expect(result.context.history[0]?.items[1]).toMatchObject({
      input: { q: 1 },
      modelResult: { n: 1 },
    });
    expect(result.context.history[1]?.items[1]).toMatchObject({
      input: null,
      modelResult: null,
    });
    expect(result.context.systemNotes).toEqual(contextJson.systemNotes);
    expect(values[0]).toEqual([id(1), id(2), id(3), id(4), 6, 20]);
    expect(statements[0]).toContain("private.load_agent_turn_context");
  });

  it.each([
    "stopped",
    "stale",
    "not_found",
    "actor_forbidden",
    "invalid_request",
  ])("reads the refusal %s", async (outcome) => {
    await expect(
      setup([{ outcome, contextJson: null }]).port.loadAgentTurnContext(
        contextCommand,
      ),
    ).resolves.toEqual({ outcome });
  });

  it.each([
    ["an unknown outcome", [{ outcome: "later", contextJson: null }]],
    ["a refusal that carries a context", [{ outcome: "stale", contextJson }]],
    ["no row", []],
    [
      "an unexpected key",
      [{ outcome: "loaded", contextJson: { ...contextJson, extra: 1 } }],
    ],
    [
      "a result column",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [
              {
                ...contextJson.history[0],
                items: [{ ...contextTool, resultJson: { visible: true } }],
              },
            ],
          },
        },
      ],
    ],
    [
      "provider state outside the full window",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [
              {
                ...contextJson.history[1],
                items: [contextMessage],
              },
            ],
          },
        },
      ],
    ],
    [
      "a system note with an extra key",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            systemNotes: [{ ordinal: 1, text: "x", extra: 1 }],
          },
        },
      ],
    ],
    [
      "system notes that are not oldest first",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            systemNotes: [...contextJson.systemNotes].reverse(),
          },
        },
      ],
    ],
    [
      "a context without system notes",
      [
        {
          outcome: "loaded",
          contextJson: {
            conversation: contextJson.conversation,
            history: contextJson.history,
            member: contextJson.member,
            turn: contextJson.turn,
          },
        },
      ],
    ],
    [
      "history that is not newest first",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [...contextJson.history].reverse(),
          },
        },
      ],
    ],
    [
      "items out of ordinal order",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [
              {
                ...contextJson.history[0],
                items: [contextTool, contextMessage],
              },
            ],
          },
        },
      ],
    ],
    [
      "a user message in a step",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [
              {
                ...contextJson.history[0],
                items: [{ ...contextMessage, author: "member" }],
              },
            ],
          },
        },
      ],
    ],
    [
      "a tool input that is not an object",
      [
        {
          outcome: "loaded",
          contextJson: {
            ...contextJson,
            history: [
              {
                ...contextJson.history[0],
                items: [{ ...contextTool, input: [1] }],
              },
            ],
          },
        },
      ],
    ],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      setup(rows).port.loadAgentTurnContext(contextCommand),
    ).rejects.toThrow("runtime database error");
  });
});

const conversationJson = {
  archivedAt: null,
  companyId: id(50),
  createdAt: "2026-11-13T09:00:00.123456+00:00",
  focusSource: "member",
  id: id(5),
  isOwner: true,
  lastActivityAt: "2026-11-13T09:30:00+00:00",
  lockVersion: "3",
  roleId: null,
  title: "Hiring chat",
  titleSource: "agent",
  visibility: "private",
};
const turnJson = {
  completedAt: null,
  errorCode: null,
  id: id(3),
  retryOfTurnId: null,
  sequence: 1,
  startedAt: "2026-11-13T09:00:00+00:00",
  status: "running",
  stepCount: 0,
  toolCallCount: 1,
};
const messageJson = {
  author: "assistant",
  createdAt: "2026-11-13T09:00:01+00:00",
  display: { card: "people" },
  id: id(60),
  kind: "message",
  ordinal: 1,
  status: "streaming",
  stepIndex: 0,
  text: "Working",
  turnId: id(3),
};
const toolJson = {
  checkedPersonIds: [],
  completedAt: null,
  id: id(61),
  kind: "tool_call",
  ordinal: 2,
  outcomeReason: null,
  personalData: "candidate",
  redactedAt: null,
  result: null,
  resultKind: null,
  startedAt: "2026-11-13T09:00:02+00:00",
  status: "running",
  suppressedPersonIds: [],
  tier: "read",
  toolName: "find_people",
  toolVersion: 1,
  turnId: id(3),
};
const pageJson = {
  conversation: conversationJson,
  hasMore: true,
  items: [messageJson, toolJson],
  turns: [turnJson],
};
const loadCommand = {
  ...actor,
  beforeOrdinal: null,
  conversationId: id(5),
  limit: 50,
};

describe("agent conversation repository", () => {
  it("reads a loaded page with exact keys", async () => {
    const fixture = setup([{ outcome: "loaded", conversationJson: pageJson }]);
    const result = await fixture.port.loadAgentConversation(loadCommand);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.page.hasMore).toBe(true);
    expect(result.page.conversation.lockVersion).toBe("3");
    expect(result.page.conversation.createdAt).toBeInstanceOf(Date);
    expect(result.page.items.map((item) => item.kind)).toEqual([
      "message",
      "tool_call",
    ]);
    expect(result.page.turns[0]?.toolCallCount).toBe(1);
    expect(fixture.statements[0]).toContain("private.load_agent_conversation(");
    expect(fixture.values[0]).toEqual([id(1), id(2), id(5), null, 50]);
  });

  it.each([
    [
      "a provider state key on a message",
      { ...pageJson, items: [{ ...messageJson, providerStateJson: {} }] },
    ],
    [
      "a tool input key",
      { ...pageJson, items: [{ ...toolJson, inputJson: { a: 1 } }] },
    ],
    ["an extra page key", { ...pageJson, extra: true }],
    [
      "an unknown author",
      { ...pageJson, items: [{ ...messageJson, author: "tool" }] },
    ],
    [
      "items out of ordinal order",
      { ...pageJson, items: [toolJson, messageJson] },
    ],
    [
      "a number lock version",
      { ...pageJson, conversation: { ...conversationJson, lockVersion: 3 } },
    ],
    [
      "an unknown item kind",
      { ...pageJson, items: [{ ...messageJson, kind: "note" }] },
    ],
    [
      "a tool call without the redaction key",
      {
        ...pageJson,
        items: [
          Object.fromEntries(
            Object.entries(toolJson).filter(([key]) => key !== "redactedAt"),
          ),
        ],
      },
    ],
    [
      "a tool call without the checked people key",
      {
        ...pageJson,
        items: [
          Object.fromEntries(
            Object.entries(toolJson).filter(
              ([key]) => key !== "checkedPersonIds",
            ),
          ),
        ],
      },
    ],
    [
      "a tool call without the suppression key",
      {
        ...pageJson,
        items: [
          Object.fromEntries(
            Object.entries(toolJson).filter(
              ([key]) => key !== "suppressedPersonIds",
            ),
          ),
        ],
      },
    ],
    [
      "a redacted call that still carries a result",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            redactedAt: "2026-11-13T09:00:03+00:00",
            result: { name: "x" },
            status: "ok",
          },
        ],
      },
    ],
    [
      "a redacted call that still carries a suppression flag",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            redactedAt: "2026-11-13T09:00:03+00:00",
            suppressedPersonIds: [id(70)],
          },
        ],
      },
    ],
    [
      "a redacted call that still lists a checked person",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: [id(70)],
            redactedAt: "2026-11-13T09:00:03+00:00",
          },
        ],
      },
    ],
    [
      "a flag on a call without personal data",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: [id(70)],
            personalData: "none",
            suppressedPersonIds: [id(70)],
          },
        ],
      },
    ],
    [
      "a checked person on a call without personal data",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: [id(70)],
            personalData: "none",
          },
        ],
      },
    ],
    [
      "a suppression flag for a person that was not checked",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: [id(71)],
            suppressedPersonIds: [id(70)],
          },
        ],
      },
    ],
    [
      "a redacted call without personal data",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            personalData: "none",
            redactedAt: "2026-11-13T09:00:03+00:00",
          },
        ],
      },
    ],
    [
      "a suppression flag that is not a person id",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: ["p1"],
            suppressedPersonIds: ["p1"],
          },
        ],
      },
    ],
    [
      "a duplicated suppression flag",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: [id(70)],
            suppressedPersonIds: [id(70), id(70)],
          },
        ],
      },
    ],
    [
      "a duplicated checked person",
      {
        ...pageJson,
        items: [{ ...toolJson, checkedPersonIds: [id(70), id(70)] }],
      },
    ],
    [
      "more than 500 checked people",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: Array.from({ length: 501 }, (_, n) =>
              id(1000 + n),
            ),
          },
        ],
      },
    ],
    [
      "a checked people list that is not a list",
      { ...pageJson, items: [{ ...toolJson, checkedPersonIds: null }] },
    ],
    [
      "more than 500 suppression flags",
      {
        ...pageJson,
        items: [
          {
            ...toolJson,
            checkedPersonIds: Array.from({ length: 501 }, (_, n) =>
              id(1000 + n),
            ),
            suppressedPersonIds: Array.from({ length: 501 }, (_, n) =>
              id(1000 + n),
            ),
          },
        ],
      },
    ],
    [
      "a suppression flag list that is not a list",
      { ...pageJson, items: [{ ...toolJson, suppressedPersonIds: null }] },
    ],
  ])("refuses a page with %s", async (_name, page) => {
    const fixture = setup([{ outcome: "loaded", conversationJson: page }]);
    await expect(
      fixture.port.loadAgentConversation(loadCommand),
    ).rejects.toThrow("runtime database error");
  });

  it("reads the redaction time and the live suppression flags of a tool call", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        conversationJson: {
          ...pageJson,
          items: [
            {
              ...toolJson,
              status: "ok",
              result: { rows: [] },
              checkedPersonIds: [id(70), id(71), id(72)],
              suppressedPersonIds: [id(70), id(71)],
            },
            {
              ...toolJson,
              id: id(62),
              ordinal: 3,
              redactedAt: "2026-11-13T09:00:03+00:00",
              status: "ok",
            },
          ],
        },
      },
    ]);
    const result = await fixture.port.loadAgentConversation(loadCommand);
    if (result.outcome !== "loaded") throw new Error("expected a page");
    const [live, redacted] = result.page.items;
    expect(live).toMatchObject({
      checkedPersonIds: [id(70), id(71), id(72)],
      redactedAt: null,
      suppressedPersonIds: [id(70), id(71)],
    });
    expect(redacted).toMatchObject({
      redactedAt: new Date("2026-11-13T09:00:03+00:00"),
      result: null,
      checkedPersonIds: [],
      suppressedPersonIds: [],
    });
    for (const key of ["checkedPersonIds", "suppressedPersonIds"] as const)
      expect(Object.isFrozen((live as Record<string, unknown>)[key])).toBe(
        true,
      );
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads the load refusal %s",
    async (outcome) => {
      const fixture = setup([{ outcome, conversationJson: null }]);
      await expect(
        fixture.port.loadAgentConversation(loadCommand),
      ).resolves.toEqual({ outcome });
    },
  );

  const headJson = {
    archivedAt: null,
    companyId: id(20),
    focusSource: "agent",
    id: id(5),
    lockVersion: "7",
    roleId: id(21),
    title: "Acme chat",
    titleSource: "member",
    visibility: "private",
  };

  it("reads a conversation head with exact keys and the lock version as text", async () => {
    const fixture = setup([{ outcome: "loaded", conversationJson: headJson }]);
    const result = await fixture.port.loadAgentConversationHead({
      ...actor,
      conversationId: id(5),
    });
    expect(result).toEqual({
      head: { ...headJson },
      outcome: "loaded",
    });
    expect(fixture.statements[0]).toContain(
      "private.load_agent_conversation_head(",
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(5)]);
  });

  it("reads an archived head's timestamp as a date", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        conversationJson: {
          ...headJson,
          archivedAt: "2026-11-13T09:00:00+00:00",
        },
      },
    ]);
    const result = await fixture.port.loadAgentConversationHead({
      ...actor,
      conversationId: id(5),
    });
    expect(
      result.outcome === "loaded" && result.head.archivedAt,
    ).toBeInstanceOf(Date);
  });

  it.each([
    ["an extra key", { ...headJson, isOwner: true }],
    ["a missing key", { ...headJson, visibility: undefined }],
    ["a number lock version", { ...headJson, lockVersion: 7 }],
    ["an unknown visibility", { ...headJson, visibility: "public" }],
    ["a malformed company id", { ...headJson, companyId: "nope" }],
  ])("refuses a head with %s", async (_name, head) => {
    const fixture = setup([{ outcome: "loaded", conversationJson: head }]);
    await expect(
      fixture.port.loadAgentConversationHead({
        ...actor,
        conversationId: id(5),
      }),
    ).rejects.toThrow("runtime database error");
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads the head refusal %s",
    async (outcome) => {
      const fixture = setup([{ outcome, conversationJson: null }]);
      await expect(
        fixture.port.loadAgentConversationHead({
          ...actor,
          conversationId: id(5),
        }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses a head refusal that carries data and an unknown outcome", async () => {
    for (const row of [
      { outcome: "not_found", conversationJson: headJson },
      { outcome: "stale", conversationJson: null },
    ]) {
      const fixture = setup([row]);
      await expect(
        fixture.port.loadAgentConversationHead({
          ...actor,
          conversationId: id(5),
        }),
      ).rejects.toThrow("runtime database error");
    }
  });

  it("reads the newest conversation about a Role, or none", async () => {
    const found = setup([{ outcome: "loaded", conversationId: id(5) }]);
    await expect(
      found.port.findAgentConversationForRole({ ...actor, roleId: id(21) }),
    ).resolves.toEqual({ outcome: "loaded", conversationId: id(5) });
    expect(found.statements[0]).toContain(
      "private.find_agent_conversation_for_role(",
    );
    expect(found.values[0]).toEqual([id(1), id(2), id(21)]);

    const none = setup([{ outcome: "loaded", conversationId: null }]);
    await expect(
      none.port.findAgentConversationForRole({ ...actor, roleId: id(21) }),
    ).resolves.toEqual({ outcome: "loaded", conversationId: null });
  });

  it.each(["actor_forbidden", "invalid_request", "role_not_found"])(
    "reads the find refusal %s",
    async (outcome) => {
      const fixture = setup([{ outcome, conversationId: null }]);
      await expect(
        fixture.port.findAgentConversationForRole({ ...actor, roleId: id(21) }),
      ).resolves.toEqual({ outcome });
    },
  );

  it.each([
    ["a malformed id", { outcome: "loaded", conversationId: "nope" }],
    ["an extra key", { outcome: "loaded", conversationId: null, extra: 1 }],
    ["a missing key", { outcome: "loaded" }],
    [
      "a refusal that carries an id",
      { outcome: "role_not_found", conversationId: id(5) },
    ],
    ["an unknown outcome", { outcome: "not_found", conversationId: null }],
  ])("refuses a find result with %s", async (_name, row) => {
    const fixture = setup([row]);
    await expect(
      fixture.port.findAgentConversationForRole({ ...actor, roleId: id(21) }),
    ).rejects.toThrow("runtime database error");
  });

  const toolAction = {
    action: "agent.conversation_renamed",
    occurredAt: "2026-11-13T09:00:00.123456+00:00",
    proposedActionId: null,
    resourceId: id(5),
    resourceType: "agent_conversation",
    toolCallId: id(20),
    via: "tool_call",
  };
  const proposalAction = {
    ...toolAction,
    action: "agent.proposed_action_settled",
    proposedActionId: id(21),
    resourceId: id(21),
    resourceType: "agent_proposed_action",
    toolCallId: null,
    via: "proposal",
  };

  it("reads the audit actions of a turn with exact keys, in the order sent", async () => {
    const fixture = setup([
      { outcome: "loaded", actionsJson: [toolAction, proposalAction] },
    ]);
    const result = await fixture.port.loadAgentTurnAudit({
      ...actor,
      turnId: id(3),
    });
    expect(result).toEqual({
      actions: [
        { ...toolAction, occurredAt: expect.any(Date) },
        { ...proposalAction, occurredAt: expect.any(Date) },
      ],
      outcome: "loaded",
    });
    expect(fixture.statements[0]).toContain("private.load_agent_turn_audit(");
    expect(fixture.statements[0]).not.toMatch(
      /before_json|after_json|ip_hash/u,
    );
    expect(fixture.values[0]).toEqual([id(1), id(2), id(3)]);
  });

  it("reads a turn with no stamped rows as an empty list", async () => {
    const fixture = setup([{ outcome: "loaded", actionsJson: [] }]);
    await expect(
      fixture.port.loadAgentTurnAudit({ ...actor, turnId: id(3) }),
    ).resolves.toEqual({ actions: [], outcome: "loaded" });
  });

  it.each([
    ["an extra key", { ...toolAction, beforeJson: {} }],
    ["a missing key", { ...toolAction, via: undefined }],
    ["an unknown way", { ...toolAction, via: "stop" }],
    [
      "a proposal read without its proposal",
      { ...proposalAction, proposedActionId: null },
    ],
    [
      "a tool call row that names a proposal",
      { ...toolAction, proposedActionId: id(21) },
    ],
    ["a malformed id", { ...toolAction, toolCallId: "nope" }],
    ["a malformed time", { ...toolAction, occurredAt: "yesterday" }],
    ["a number for the action", { ...toolAction, action: 5 }],
  ])("refuses an audit list with %s", async (_name, action) => {
    const fixture = setup([{ outcome: "loaded", actionsJson: [action] }]);
    await expect(
      fixture.port.loadAgentTurnAudit({ ...actor, turnId: id(3) }),
    ).rejects.toThrow("runtime database error");
  });

  it("refuses an audit list that is not a list", async () => {
    for (const actionsJson of [null, {}, "[]"]) {
      const fixture = setup([{ outcome: "loaded", actionsJson }]);
      await expect(
        fixture.port.loadAgentTurnAudit({ ...actor, turnId: id(3) }),
      ).rejects.toThrow("runtime database error");
    }
  });

  it.each(["actor_forbidden", "invalid_request", "not_found"])(
    "reads the audit refusal %s",
    async (outcome) => {
      const fixture = setup([{ outcome, actionsJson: null }]);
      await expect(
        fixture.port.loadAgentTurnAudit({ ...actor, turnId: id(3) }),
      ).resolves.toEqual({ outcome });
    },
  );

  it("refuses an audit refusal that carries rows and an unknown outcome", async () => {
    for (const row of [
      { outcome: "not_found", actionsJson: [toolAction] },
      { outcome: "stale", actionsJson: null },
    ]) {
      const fixture = setup([row]);
      await expect(
        fixture.port.loadAgentTurnAudit({ ...actor, turnId: id(3) }),
      ).rejects.toThrow("runtime database error");
    }
  });

  it("reads a list page and sends the cursor as text", async () => {
    const item = {
      archivedAt: null,
      companyId: null,
      createdAt: "2026-11-13T09:00:00+00:00",
      hasRunningTurn: false,
      id: id(5),
      lastActivityAt: "2026-11-13T09:30:00.654321+00:00",
      lockVersion: "0",
      roleId: null,
      title: null,
      titleSource: null,
      unread: true,
      visibility: "private",
    };
    const fixture = setup([
      {
        outcome: "loaded",
        conversationsJson: {
          hasMore: true,
          items: [item],
          nextCursor: { id: id(5), lastActivityAt: item.lastActivityAt },
        },
      },
    ]);
    const result = await fixture.port.listAgentConversations({
      ...actor,
      before: { id: id(9), lastActivityAt: "2026-11-13T10:00:00.111111+00:00" },
      limit: 20,
      query: "zebra",
      view: "recent",
    });
    expect(result).toMatchObject({
      outcome: "loaded",
      hasMore: true,
      nextCursor: { id: id(5), lastActivityAt: item.lastActivityAt },
    });
    expect(fixture.statements[0]).toContain(
      "private.list_agent_conversations(",
    );
    expect(fixture.values[0]).toEqual([
      id(1),
      id(2),
      "recent",
      "zebra",
      "2026-11-13T10:00:00.111111+00:00",
      id(9),
      20,
    ]);
  });

  it("refuses a list whose cursor disagrees with hasMore", async () => {
    const fixture = setup([
      {
        outcome: "loaded",
        conversationsJson: { hasMore: true, items: [], nextCursor: null },
      },
    ]);
    await expect(
      fixture.port.listAgentConversations({
        ...actor,
        before: null,
        limit: 20,
        query: null,
        view: "recent",
      }),
    ).rejects.toThrow("runtime database error");
  });

  it("reads stop, viewed and the change doors", async () => {
    await expect(
      setup([
        { outcome: "already_settled", turnStatus: "failed" },
      ]).port.stopAgentTurn({
        ...actor,
        correlationId: id(6),
        turnId: id(3),
      }),
    ).resolves.toEqual({ outcome: "already_settled", turnStatus: "failed" });
    await expect(
      setup([
        { outcome: "viewed", lastViewedAt: at },
      ]).port.markAgentConversationViewed({
        ...actor,
        conversationId: id(5),
      }),
    ).resolves.toEqual({ outcome: "viewed", lastViewedAt: at });

    const rename = setup([
      {
        outcome: "title_locked",
        lockVersion: "8",
        title: "Mine",
        titleSource: "member",
      },
    ]);
    await expect(
      rename.port.renameAgentConversation({
        ...change,
        source: "agent",
        title: "Theirs",
      }),
    ).resolves.toEqual({
      outcome: "title_locked",
      lockVersion: "8",
      title: "Mine",
      titleSource: "member",
    });
    expect(rename.values[0]).toEqual([
      id(1),
      id(2),
      id(5),
      "7",
      "Theirs",
      "agent",
      id(6),
    ]);

    await expect(
      setup([
        { outcome: "archived", lockVersion: "8" },
      ]).port.archiveAgentConversation(change),
    ).resolves.toEqual({ outcome: "archived", lockVersion: "8" });
    await expect(
      setup([
        { outcome: "restored", lockVersion: "9" },
      ]).port.restoreAgentConversation(change),
    ).resolves.toEqual({ outcome: "restored", lockVersion: "9" });
    const focus = setup([{ outcome: "focus_not_found", lockVersion: "7" }]);
    await expect(
      focus.port.setAgentConversationFocus({
        ...change,
        companyId: id(50),
        roleId: id(51),
        source: "member",
      }),
    ).resolves.toEqual({ outcome: "focus_not_found", lockVersion: "7" });
    expect(focus.values[0]).toEqual([
      id(1),
      id(2),
      id(5),
      "7",
      id(50),
      id(51),
      "member",
      id(6),
    ]);
    await expect(
      setup([
        { outcome: "updated", lockVersion: "8" },
      ]).port.setAgentConversationVisibility({
        ...change,
        visibility: "link",
      }),
    ).resolves.toEqual({ outcome: "updated", lockVersion: "8" });
  });

  it.each([
    ["an outcome another door owns", { outcome: "restored", lockVersion: "8" }],
    [
      "a refusal that carries a version",
      { outcome: "not_found", lockVersion: "8" },
    ],
    [
      "a written outcome without a version",
      { outcome: "archived", lockVersion: null },
    ],
    ["a non-string version", { outcome: "archived", lockVersion: 8 }],
  ])("refuses an archive result with %s", async (_name, row) => {
    await expect(
      setup([row]).port.archiveAgentConversation(change),
    ).rejects.toThrow("runtime database error");
  });
});

describe("agent transcript redaction", () => {
  const request = { batchSize: 250, now: at };

  it("calls the worker door and reads exactly its two counts", async () => {
    const fixture = setup([{ clearedProviderStates: 3, redactedToolCalls: 2 }]);
    await expect(
      fixture.port.redactExpiredAgentTranscripts(request),
    ).resolves.toEqual({ providerStatesCleared: 3, toolCallsRedacted: 2 });
    expect(fixture.statements[0]).toContain(
      "private.redact_expired_agent_transcripts(",
    );
    expect(fixture.values[0]).toEqual([250, at]);
  });

  it.each([
    ["a zero batch", { batchSize: 0, now: at }],
    ["a batch above 250", { batchSize: 251, now: at }],
    ["a fractional batch", { batchSize: 1.5, now: at }],
    ["an invalid date", { batchSize: 10, now: new Date(Number.NaN) }],
    [
      "a timestamp that is not a date",
      { batchSize: 10, now: "2026-11-13" as unknown as Date },
    ],
  ])("refuses %s before calling the database", async (_name, bad) => {
    const fixture = setup([{ clearedProviderStates: 0, redactedToolCalls: 0 }]);
    await expect(
      fixture.port.redactExpiredAgentTranscripts(bad),
    ).rejects.toThrow("runtime database error");
    expect(fixture.statements).toEqual([]);
  });

  it.each([
    ["no row", []],
    [
      "two rows",
      [
        { clearedProviderStates: 0, redactedToolCalls: 0 },
        { clearedProviderStates: 0, redactedToolCalls: 0 },
      ],
    ],
    ["a missing key", [{ redactedToolCalls: 0 }]],
    [
      "an extra key",
      [{ clearedProviderStates: 0, extra: 1, redactedToolCalls: 0 }],
    ],
    ["a negative count", [{ clearedProviderStates: 0, redactedToolCalls: -1 }]],
    ["a text count", [{ clearedProviderStates: "0", redactedToolCalls: 0 }]],
    [
      "more tool calls than the batch",
      [{ clearedProviderStates: 0, redactedToolCalls: 251 }],
    ],
    [
      "more provider states than the batch",
      [{ clearedProviderStates: 251, redactedToolCalls: 0 }],
    ],
  ])("refuses %s", async (_name, rows) => {
    await expect(
      setup(rows).port.redactExpiredAgentTranscripts(request),
    ).rejects.toThrow("runtime database error");
  });

  it("hides a database failure behind the runtime error", async () => {
    const failing = createAgentConversationRepository(
      vi.fn(async () => {
        throw new Error("CANARY-577 connection detail");
      }),
      () => new Error("runtime database error"),
    );
    await expect(
      failing.redactExpiredAgentTranscripts(request),
    ).rejects.toThrow("runtime database error");
  });
});
