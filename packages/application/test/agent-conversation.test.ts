import { describe, expect, it, vi } from "vitest";

import {
  agentConversationLimits,
  archiveAgentConversation,
  beginAgentToolCall,
  completeAgentTurn,
  failAgentTurn,
  findAgentConversationForRole,
  listAgentConversations,
  loadAgentConversation,
  loadAgentConversationHead,
  loadAgentTurnAudit,
  loadAgentTurnContext,
  loadAgentTurnControl,
  markAgentConversationViewed,
  recordAgentTurnStep,
  renameAgentConversation,
  requestAgentTurn,
  restoreAgentConversation,
  setAgentConversationFocus,
  setAgentConversationVisibility,
  settleAgentToolCall,
  stopAgentTurn,
  type AgentConversationPort,
  type AgentTurnRunnerPort,
  type BeginAgentToolCallCommand,
  type RecordAgentTurnStepCommand,
  type RequestAgentTurnCommand,
  type SettleAgentToolCallCommand,
} from "../src/index.ts";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const actor = { actorMemberId: id(1), actorAuthUserId: id(2) };
const runner = { ...actor, turnId: id(3), runnerToken: id(4) };
const change = {
  ...actor,
  conversationId: id(5),
  correlationId: id(6),
  expectedLockVersion: "0",
};

const sentinel = { outcome: "sentinel" } as never;
const port = () => {
  const call = vi.fn().mockResolvedValue(sentinel);
  return {
    call,
    runner: {
      requestAgentTurn: call,
      recordAgentTurnStep: call,
      beginAgentToolCall: call,
      settleAgentToolCall: call,
      completeAgentTurn: call,
      failAgentTurn: call,
      loadAgentTurnControl: call,
      loadAgentTurnContext: call,
    } satisfies AgentTurnRunnerPort,
    conversation: {
      stopAgentTurn: call,
      loadAgentConversation: call,
      loadAgentConversationHead: call,
      findAgentConversationForRole: call,
      listAgentConversations: call,
      renameAgentConversation: call,
      archiveAgentConversation: call,
      restoreAgentConversation: call,
      setAgentConversationFocus: call,
      markAgentConversationViewed: call,
      setAgentConversationVisibility: call,
    } satisfies AgentConversationPort,
  };
};

const request: RequestAgentTurnCommand = {
  ...actor,
  conversationId: null,
  correlationId: id(7),
  focusCompanyId: id(8),
  focusRoleId: id(9),
  idempotencyKey: id(10),
  messageText: "Find me three engineers",
  retryOfTurnId: null,
};
const step: RecordAgentTurnStepCommand = {
  ...runner,
  assistantText: "Here is what I found.",
  cost: { costMicroUsd: 1200, status: "calculated" },
  displayJson: { card: "people" },
  final: true,
  inputTokens: 100,
  outputTokens: 50,
  providerStateJson: { messages: [] },
  stepIndex: 0,
};
const begin: BeginAgentToolCallCommand = {
  ...runner,
  inputJson: { query: "engineers" },
  personalData: "candidate",
  providerCallId: "call_1",
  tier: "read",
  toolCallId: id(11),
  toolName: "find_people",
  toolVersion: 1,
};
const settle: SettleAgentToolCallCommand = {
  ...runner,
  modelResultJson: { count: 1 },
  outcomeReason: null,
  resultJson: { rows: [] },
  resultKind: "people_list",
  status: "ok",
  subjectPersonIds: [id(12)],
  toolCallId: id(11),
};

describe("agent turn commands", () => {
  it("passes a valid request through unchanged", async () => {
    const { call, runner: ports } = port();
    await expect(requestAgentTurn(ports, request)).resolves.toBe(sentinel);
    expect(call).toHaveBeenCalledWith(request);
  });

  it.each([
    ["a bad actor id", { actorMemberId: "nope" }],
    ["a bad auth user id", { actorAuthUserId: id(2).toUpperCase() + "x" }],
    ["a bad idempotency key", { idempotencyKey: "nope" }],
    ["a bad correlation id", { correlationId: "nope" }],
    ["a bad conversation id", { conversationId: "nope" }],
    ["a bad focus Company", { focusCompanyId: "nope" }],
    ["a focus Role without a Company", { focusCompanyId: null }],
    ["no text and no retry", { messageText: null }],
    ["empty text", { messageText: "   " }],
    ["oversize text", { messageText: "a".repeat(8_001) }],
    [
      "text and a retry together",
      { conversationId: id(5), retryOfTurnId: id(13) },
    ],
    [
      "a retry without a conversation",
      { messageText: null, retryOfTurnId: id(13) },
    ],
    [
      "a bad retry target",
      { conversationId: id(5), messageText: null, retryOfTurnId: "nope" },
    ],
  ] as const)("refuses %s before the port", async (_name, patch) => {
    const { call, runner: ports } = port();
    await expect(
      requestAgentTurn(ports, { ...request, ...patch }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(call).not.toHaveBeenCalled();
  });

  it("counts characters, not code units, and trims before measuring", async () => {
    const { call, runner: ports } = port();
    await requestAgentTurn(ports, {
      ...request,
      messageText: ` ${"😀".repeat(8_000)} `,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("accepts a retry of a turn in an existing conversation", async () => {
    const { call, runner: ports } = port();
    await requestAgentTurn(ports, {
      ...request,
      conversationId: id(5),
      focusCompanyId: null,
      focusRoleId: null,
      messageText: null,
      retryOfTurnId: id(13),
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("passes a valid step through and refuses malformed ones", async () => {
    const { call, runner: ports } = port();
    await expect(recordAgentTurnStep(ports, step)).resolves.toBe(sentinel);
    for (const patch of [
      { runnerToken: "nope" },
      { stepIndex: -1 },
      { stepIndex: 1.5 },
      { final: "yes" as unknown as boolean },
      { assistantText: "a".repeat(20_001) },
      { inputTokens: -1 },
      { outputTokens: agentConversationLimits.tokensPerStepMaximum + 1 },
      { cost: { costMicroUsd: -1, status: "calculated" as const } },
      { cost: { costMicroUsd: 0.5, status: "calculated" as const } },
      { cost: { status: "calculated" as const } },
      { cost: { costMicroUsd: 5, status: "unknown" as const } },
      { cost: { costMicroUsd: 5, status: "unpriced" as const } },
      { cost: { status: "estimated" } },
      { displayJson: { text: "a".repeat(33_000) } },
      { providerStateJson: { text: "a".repeat(66_000) } },
    ]) {
      await expect(
        recordAgentTurnStep(ports, {
          ...step,
          ...patch,
        } as RecordAgentTurnStepCommand),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("allows a tool-only step with no text and no display data", async () => {
    const { call, runner: ports } = port();
    await recordAgentTurnStep(ports, {
      ...step,
      assistantText: "",
      cost: { status: "unknown" },
      displayJson: null,
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("accepts context_too_large as a failure code", async () => {
    const { call, runner: ports } = port();
    await failAgentTurn(ports, { ...runner, errorCode: "context_too_large" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("passes a valid tool call through and refuses malformed ones", async () => {
    const { call, runner: ports } = port();
    await expect(beginAgentToolCall(ports, begin)).resolves.toBe(sentinel);
    for (const patch of [
      { toolCallId: "nope" },
      { providerCallId: "" },
      { providerCallId: "x".repeat(256) },
      { toolName: "Find People" },
      { toolName: "ab" },
      { toolVersion: 0 },
      { tier: "root" as never },
      { personalData: "secret" as never },
      { inputJson: [] as never },
      { inputJson: { text: "a".repeat(17_000) } },
    ]) {
      await expect(
        beginAgentToolCall(ports, { ...begin, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("passes a valid settlement through and refuses malformed ones", async () => {
    const { call, runner: ports } = port();
    await expect(settleAgentToolCall(ports, settle)).resolves.toBe(sentinel);
    for (const patch of [
      { status: "running" as never },
      { status: "ok" as const, resultJson: null },
      { status: "proposed" as const, modelResultJson: null },
      { status: "ok" as const, resultKind: null },
      { outcomeReason: "Not Snake" },
      { resultKind: "X" },
      { resultJson: { text: "a".repeat(270_000) } },
      { modelResultJson: { text: "a".repeat(5_000) } },
      { subjectPersonIds: ["nope"] },
      { subjectPersonIds: Array.from({ length: 501 }, () => id(12)) },
    ]) {
      await expect(
        settleAgentToolCall(ports, { ...settle, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    await settleAgentToolCall(ports, {
      ...settle,
      modelResultJson: null,
      resultJson: null,
      resultKind: null,
      status: "refused",
      subjectPersonIds: [],
    });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("validates the runner identity on complete, fail and control", async () => {
    const { call, runner: ports } = port();
    await completeAgentTurn(ports, runner);
    await failAgentTurn(ports, { ...runner, errorCode: "provider_timeout" });
    await loadAgentTurnControl(ports, runner);
    expect(call).toHaveBeenCalledTimes(3);
    for (const bad of [
      { ...runner, turnId: "nope" },
      { ...runner, runnerToken: "nope" },
      { ...runner, actorMemberId: "nope" },
    ]) {
      await expect(completeAgentTurn(ports, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
      await expect(loadAgentTurnControl(ports, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    }
    await expect(
      failAgentTurn(ports, { ...runner, errorCode: "made_up" as never }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(call).toHaveBeenCalledTimes(3);
  });
});

describe("agent turn context command", () => {
  it("validates the fence and the window before the port is called", async () => {
    const { call, runner: ports } = port();
    await loadAgentTurnContext(ports, {
      ...runner,
      fullTurns: 6,
      maxTurns: 20,
    });
    await loadAgentTurnContext(ports, { ...runner, fullTurns: 1, maxTurns: 1 });
    await loadAgentTurnContext(ports, {
      ...runner,
      fullTurns: 10,
      maxTurns: 50,
    });
    expect(call).toHaveBeenCalledTimes(3);
    for (const bad of [
      { ...runner, fullTurns: 6, maxTurns: 20, turnId: "nope" },
      { ...runner, fullTurns: 6, maxTurns: 20, runnerToken: "nope" },
      { ...runner, fullTurns: 6, maxTurns: 20, actorMemberId: "nope" },
      { ...runner, fullTurns: 0, maxTurns: 20 },
      { ...runner, fullTurns: 11, maxTurns: 20 },
      { ...runner, fullTurns: 6, maxTurns: 0 },
      { ...runner, fullTurns: 6, maxTurns: 51 },
      { ...runner, fullTurns: 1.5, maxTurns: 20 },
      { ...runner, fullTurns: Number.NaN, maxTurns: 20 },
    ]) {
      await expect(loadAgentTurnContext(ports, bad)).resolves.toEqual({
        outcome: "invalid_request",
      });
    }
    expect(call).toHaveBeenCalledTimes(3);
  });
});

describe("agent conversation commands", () => {
  it("validates stop", async () => {
    const { call, conversation: ports } = port();
    await stopAgentTurn(ports, {
      ...actor,
      correlationId: id(6),
      turnId: id(3),
    });
    expect(call).toHaveBeenCalledTimes(1);
    for (const patch of [{ turnId: "nope" }, { correlationId: "nope" }]) {
      await expect(
        stopAgentTurn(ports, {
          ...actor,
          correlationId: id(6),
          turnId: id(3),
          ...patch,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates load", async () => {
    const { call, conversation: ports } = port();
    const valid = {
      ...actor,
      beforeOrdinal: null,
      conversationId: id(5),
      limit: 200,
    };
    await loadAgentConversation(ports, valid);
    await loadAgentConversation(ports, { ...valid, beforeOrdinal: 7 });
    expect(call).toHaveBeenCalledTimes(2);
    for (const patch of [
      { conversationId: "nope" },
      { limit: 0 },
      { limit: 201 },
      { beforeOrdinal: 0 },
      { beforeOrdinal: 1.5 },
    ]) {
      await expect(
        loadAgentConversation(ports, { ...valid, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("validates the head read", async () => {
    const { call, conversation: ports } = port();
    await loadAgentConversationHead(ports, { ...actor, conversationId: id(5) });
    expect(call).toHaveBeenCalledTimes(1);
    for (const patch of [
      { conversationId: "nope" },
      { actorMemberId: "nope" },
      { actorAuthUserId: "" },
    ]) {
      await expect(
        loadAgentConversationHead(ports, {
          ...actor,
          conversationId: id(5),
          ...patch,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates the find of a Role's conversation", async () => {
    const { call, conversation: ports } = port();
    await findAgentConversationForRole(ports, { ...actor, roleId: id(6) });
    expect(call).toHaveBeenCalledTimes(1);
    for (const patch of [
      { roleId: "nope" },
      { roleId: "" },
      { actorMemberId: "nope" },
      { actorAuthUserId: "" },
    ]) {
      await expect(
        findAgentConversationForRole(ports, {
          ...actor,
          roleId: id(6),
          ...patch,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates the turn audit read", async () => {
    const call = vi.fn().mockResolvedValue(sentinel);
    const audit = { loadAgentTurnAudit: call };
    await expect(
      loadAgentTurnAudit(audit, { ...actor, turnId: id(3) }),
    ).resolves.toBe(sentinel);
    expect(call).toHaveBeenCalledTimes(1);
    for (const patch of [
      { turnId: "nope" },
      { turnId: "" },
      { actorMemberId: "nope" },
      { actorAuthUserId: "" },
    ]) {
      await expect(
        loadAgentTurnAudit(audit, { ...actor, turnId: id(3), ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates list", async () => {
    const { call, conversation: ports } = port();
    const valid = {
      ...actor,
      before: null,
      limit: 50,
      query: "zebra",
      view: "recent" as const,
    };
    await listAgentConversations(ports, valid);
    await listAgentConversations(ports, {
      ...valid,
      before: { id: id(5), lastActivityAt: "2026-11-13T00:00:00.123456+00:00" },
      query: null,
      view: "archived",
    });
    expect(call).toHaveBeenCalledTimes(2);
    for (const patch of [
      { view: "all" as never },
      { limit: 51 },
      { limit: 0 },
      { query: "q".repeat(201) },
      { before: { id: "nope", lastActivityAt: "2026-11-13T00:00:00+00:00" } },
      { before: { id: id(5), lastActivityAt: "yesterday" } },
      { before: { id: id(5), lastActivityAt: "2026-13-45T00:00:00+00:00" } },
    ]) {
      await expect(
        listAgentConversations(ports, { ...valid, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["conversation id", { conversationId: "nope" }],
    ["correlation id", { correlationId: "nope" }],
    ["non-numeric lock version", { expectedLockVersion: "1x" }],
    ["negative lock version", { expectedLockVersion: "-1" }],
    ["leading-zero lock version", { expectedLockVersion: "01" }],
    [
      "lock version above bigint",
      { expectedLockVersion: "9223372036854775808" },
    ],
    ["number lock version", { expectedLockVersion: 1 as unknown as string }],
  ] as const)("refuses a change with a bad %s", async (_name, patch) => {
    const { call, conversation: ports } = port();
    const bad = { ...change, ...patch };
    const results = await Promise.all([
      archiveAgentConversation(ports, bad),
      restoreAgentConversation(ports, bad),
      renameAgentConversation(ports, { ...bad, source: "member", title: "T" }),
      setAgentConversationFocus(ports, {
        ...bad,
        companyId: null,
        roleId: null,
        source: null,
      }),
      setAgentConversationVisibility(ports, { ...bad, visibility: "link" }),
    ]);
    for (const result of results)
      expect(result).toEqual({ outcome: "invalid_request" });
    expect(call).not.toHaveBeenCalled();
  });

  it("accepts the largest bigint lock version as a string", async () => {
    const { call, conversation: ports } = port();
    await archiveAgentConversation(ports, {
      ...change,
      expectedLockVersion: "9223372036854775807",
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates rename titles after trimming and counting characters", async () => {
    const { call, conversation: ports } = port();
    await renameAgentConversation(ports, {
      ...change,
      source: "agent",
      title: `  ${"é".repeat(120)}  `,
    });
    expect(call).toHaveBeenCalledTimes(1);
    for (const patch of [
      { title: "   " },
      { title: "t".repeat(121) },
      { source: "robot" as never },
    ]) {
      await expect(
        renameAgentConversation(ports, {
          ...change,
          source: "member",
          title: "Title",
          ...patch,
        }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("validates focus and visibility", async () => {
    const { call, conversation: ports } = port();
    await setAgentConversationFocus(ports, {
      ...change,
      companyId: id(8),
      roleId: id(9),
      source: "agent",
    });
    await setAgentConversationFocus(ports, {
      ...change,
      companyId: null,
      roleId: null,
      source: null,
    });
    await setAgentConversationVisibility(ports, {
      ...change,
      visibility: "private",
    });
    expect(call).toHaveBeenCalledTimes(3);
    for (const patch of [
      { companyId: null, roleId: id(9), source: "member" as const },
      { companyId: id(8), roleId: null, source: null },
      { companyId: "nope", roleId: null, source: "member" as const },
      { companyId: id(8), roleId: "nope", source: "member" as const },
    ]) {
      await expect(
        setAgentConversationFocus(ports, { ...change, ...patch }),
      ).resolves.toEqual({ outcome: "invalid_request" });
    }
    await expect(
      setAgentConversationVisibility(ports, {
        ...change,
        visibility: "public" as never,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(call).toHaveBeenCalledTimes(3);
  });

  it("validates mark viewed", async () => {
    const { call, conversation: ports } = port();
    await markAgentConversationViewed(ports, {
      ...actor,
      conversationId: id(5),
    });
    expect(call).toHaveBeenCalledTimes(1);
    await expect(
      markAgentConversationViewed(ports, { ...actor, conversationId: "nope" }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    await expect(
      markAgentConversationViewed(ports, {
        actorAuthUserId: "nope",
        actorMemberId: id(1),
        conversationId: id(5),
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    expect(call).toHaveBeenCalledTimes(1);
  });
});

describe("text the database cannot store", () => {
  const nul = "bad\u0000text";
  const surrogate = "bad\uD800text";

  it.each([
    ["a NUL", nul],
    ["a lone surrogate", surrogate],
  ])("refuses %s in every text input before the port", async (_name, bad) => {
    const { call, runner: runnerPorts, conversation: ports } = port();
    const results = await Promise.all([
      requestAgentTurn(runnerPorts, { ...request, messageText: bad }),
      recordAgentTurnStep(runnerPorts, { ...step, assistantText: bad }),
      recordAgentTurnStep(runnerPorts, {
        ...step,
        displayJson: { text: bad },
      }),
      recordAgentTurnStep(runnerPorts, {
        ...step,
        displayJson: { [bad]: "value" },
      }),
      recordAgentTurnStep(runnerPorts, {
        ...step,
        providerStateJson: { nested: [{ text: bad }] },
      }),
      beginAgentToolCall(runnerPorts, { ...begin, providerCallId: bad }),
      beginAgentToolCall(runnerPorts, { ...begin, inputJson: { q: bad } }),
      settleAgentToolCall(runnerPorts, {
        ...settle,
        resultJson: { rows: [bad] },
      }),
      settleAgentToolCall(runnerPorts, {
        ...settle,
        modelResultJson: { [bad]: 1 },
      }),
      renameAgentConversation(ports, {
        ...change,
        source: "member",
        title: bad,
      }),
      listAgentConversations(ports, {
        ...actor,
        before: null,
        limit: 10,
        query: bad,
        view: "recent",
      }),
    ]);
    for (const result of results)
      expect(result).toEqual({ outcome: "invalid_request" });
    expect(call).not.toHaveBeenCalled();
  });

  it("accepts a paired surrogate and other control characters the database stores", async () => {
    const { call, runner: ports } = port();
    await recordAgentTurnStep(ports, {
      ...step,
      assistantText: "emoji \uD83D\uDE00 and tab\tand newline\n",
      displayJson: { text: "\uD83D\uDE00" },
    });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("trims the same four characters as the doors and nothing else", async () => {
    const { call, runner: ports } = port();
    // A no-break space is not trimmed by the doors, so the text is not empty.
    await requestAgentTurn(ports, { ...request, messageText: "\u00a0" });
    expect(call).toHaveBeenCalledTimes(1);
    await expect(
      requestAgentTurn(ports, { ...request, messageText: " \t\r\n " }),
    ).resolves.toEqual({ outcome: "invalid_request" });
    // 8000 characters padded with trimmed characters fit; with a no-break
    // space padding they would count.
    await requestAgentTurn(ports, {
      ...request,
      messageText: ` \n${"a".repeat(8_000)}\t `,
    });
    expect(call).toHaveBeenCalledTimes(2);
    await expect(
      requestAgentTurn(ports, {
        ...request,
        messageText: `\u00a0${"a".repeat(8_000)}`,
      }),
    ).resolves.toEqual({ outcome: "invalid_request" });
  });
});

describe("agent conversation limits", () => {
  it("keeps the numbers the database checks mirror", () => {
    expect(agentConversationLimits).toMatchObject({
      memberMessageMaximumCharacters: 8_000,
      messageTextMaximumCharacters: 20_000,
      runningTurnsPerMember: 3,
      stepsPerTurn: 8,
      titleMaximumCharacters: 120,
      toolCallsPerTurn: 16,
      turnLeaseSeconds: 330,
      turnRequestWindowMinutes: 10,
      turnRequestsPerWindow: 30,
    });
  });
});
