import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  createAgentTurnToolbox,
} from "@provena/agent-tools";
import {
  runAgentTurn,
  type AgentTurnOutcome,
  type AgentTurnSink,
  type RequestAgentTurnCommand,
} from "@provena/application";

import {
  FakeAgentModel,
  FakeAgentToolPorts,
  FakeAgentTurnStore,
  RecordingAgentAuditContext,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
  type FakeAgentStep,
} from "../src/index.js";

const actor = {
  actorAuthUserId: testUuid(8001),
  actorMemberId: testUuid(8002),
};

const message = (
  text: string,
  overrides: Partial<RequestAgentTurnCommand> = {},
): RequestAgentTurnCommand => ({
  ...actor,
  conversationId: null,
  correlationId: testUuid(8010),
  focusCompanyId: null,
  focusRoleId: null,
  idempotencyKey: testUuid(8020),
  messageText: text,
  retryOfTurnId: null,
  ...overrides,
});

async function collect(
  model: FakeAgentModel,
  signal = new AbortController().signal,
) {
  const events = [];
  for await (const event of model.streamStep({
    instructions: "PROMPT",
    messages: [{ role: "user", text: "Hi" }],
    model: "model-x",
    reasoningEffort: null,
    signal,
    toolChoice: "auto",
    tools: [],
  }))
    events.push(event);
  return events;
}

describe("FakeAgentModel", () => {
  it("plays text, tool calls and a finish, and records what it was asked", async () => {
    const model = new FakeAgentModel([
      {
        providerState: { reasoning: [] },
        text: ["Hello ", "there"],
        toolCalls: [{ input: { a: 1 }, toolName: "roles_list" }],
        usage: {
          cachedInputTokens: 0,
          inputTokens: 7,
          outputTokens: 3,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      },
    ]);
    expect(await collect(model)).toEqual([
      { text: "Hello ", type: "text_delta" },
      { text: "there", type: "text_delta" },
      {
        callId: "call_0_1",
        input: { a: 1 },
        toolName: "roles_list",
        type: "tool_call",
      },
      {
        providerState: { reasoning: [] },
        type: "finish",
        usage: {
          cachedInputTokens: 0,
          inputTokens: 7,
          outputTokens: 3,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      },
    ]);
    expect(model.calls).toEqual([
      expect.objectContaining({
        instructions: "PROMPT",
        model: "model-x",
        toolChoice: "auto",
        toolNames: [],
      }),
    ]);
  });

  it("repeats its last step so an endless tool caller is one entry", async () => {
    const model = new FakeAgentModel([
      { toolCalls: [{ toolName: "roles_list" }] },
    ]);
    await collect(model);
    const second = await collect(model);
    expect(second[0]).toMatchObject({ callId: "call_1_1" });
  });

  it("ends a step with a scripted failure", async () => {
    const model = new FakeAgentModel([
      { fail: { errorCode: "provider_rate_limited", retryable: true } },
    ]);
    expect(await collect(model)).toEqual([
      { errorCode: "provider_rate_limited", retryable: true, type: "failed" },
    ]);
  });

  it("ends quietly when the signal aborts and records how long that took", async () => {
    const controller = new AbortController();
    const model = new FakeAgentModel([
      { chunkDelayMs: 5_000, stall: true, text: ["a", "b"] },
    ]);
    const events: unknown[] = [];
    const iteration = (async () => {
      for await (const event of model.streamStep({
        instructions: "PROMPT",
        messages: [],
        model: "m",
        reasoningEffort: null,
        signal: controller.signal,
        toolChoice: "auto",
        tools: [],
      }))
        events.push(event);
    })();
    setTimeout(() => controller.abort(), 20);
    await iteration;
    expect(events).toEqual([]);
    expect(model.abortedAfterMs).not.toBeNull();
    expect(model.abortedAfterMs ?? 99_999).toBeLessThan(2_000);
  });

  it("stalls until aborted, then yields nothing", async () => {
    const controller = new AbortController();
    const model = new FakeAgentModel([{ stall: true, text: ["a"] }]);
    const iteration = collect(model, controller.signal);
    setTimeout(() => controller.abort(), 20);
    expect(await iteration).toEqual([{ text: "a", type: "text_delta" }]);
  });
});

describe("FakeAgentTurnStore", () => {
  const prompt = { model: "fake-model", provider: "fake" };

  it("starts a turn with its Member message and replays the same key", async () => {
    const store = new FakeAgentTurnStore();
    const started = await store.requestAgentTurn(message("Hello"));
    if (started.outcome !== "started") throw new Error("expected started");
    expect(started.prompt).toMatchObject(prompt);
    expect(started.turnSequence).toBe(1);
    expect(store.messages).toEqual([
      expect.objectContaining({ author: "member", text: "Hello" }),
    ]);
    const replay = await store.requestAgentTurn(message("Hello"));
    expect(replay).toEqual({
      conversationId: started.conversationId,
      outcome: "replayed",
      turnId: started.turnId,
      turnSequence: 1,
      turnStatus: "running",
    });
    expect(store.turns).toHaveLength(1);
  });

  it("refuses a second running turn and a conversation it does not own", async () => {
    const store = new FakeAgentTurnStore();
    const started = await store.requestAgentTurn(message("Hello"));
    if (started.outcome !== "started") throw new Error("expected started");
    expect(
      await store.requestAgentTurn(
        message("Again", {
          conversationId: started.conversationId,
          idempotencyKey: testUuid(8021),
        }),
      ),
    ).toEqual({ outcome: "turn_in_progress" });
    expect(
      await store.requestAgentTurn(
        message("Again", {
          actorMemberId: testUuid(8003),
          conversationId: started.conversationId,
          idempotencyKey: testUuid(8022),
        }),
      ),
    ).toEqual({ outcome: "not_found" });
  });

  it("answers every request with a configured refusal and writes nothing", async () => {
    const store = new FakeAgentTurnStore({ refuseWith: "prompt_unavailable" });
    expect(await store.requestAgentTurn(message("Hello"))).toEqual({
      outcome: "prompt_unavailable",
    });
    expect(store.turns).toEqual([]);
    expect(store.messages).toEqual([]);
  });

  it("fences every write on the token, the lease and a Stop", async () => {
    const store = new FakeAgentTurnStore();
    const started = await store.requestAgentTurn(message("Hello"));
    if (started.outcome !== "started") throw new Error("expected started");
    const fence = {
      ...actor,
      runnerToken: started.runnerToken,
      turnId: started.turnId,
    };
    const step = {
      ...fence,
      assistantText: "Hi",
      cost: { status: "unknown" as const },
      displayJson: null,
      final: true,
      inputTokens: 5,
      outputTokens: 2,
      providerStateJson: null,
      stepIndex: 0,
    };
    expect(
      await store.recordAgentTurnStep({ ...step, runnerToken: testUuid(1) }),
    ).toEqual({ outcome: "stale" });
    expect(await store.recordAgentTurnStep(step)).toMatchObject({
      outcome: "recorded",
    });
    expect(store.turn(started.turnId)).toMatchObject({
      inputTokens: 5,
      outputTokens: 2,
      stepCount: 1,
    });
    expect(await store.loadAgentTurnControl(fence)).toMatchObject({
      outcome: "running",
    });
    expect(
      await store.stopAgentTurn({
        ...actor,
        correlationId: testUuid(8011),
        turnId: started.turnId,
      }),
    ).toEqual({ outcome: "stopped", turnStatus: "cancelled" });
    expect(await store.recordAgentTurnStep(step)).toEqual({ outcome: "stale" });
    expect(await store.loadAgentTurnControl(fence)).toEqual({
      outcome: "stopped",
    });
    expect(
      await store.stopAgentTurn({
        ...actor,
        correlationId: testUuid(8011),
        turnId: started.turnId,
      }),
    ).toEqual({ outcome: "already_stopped", turnStatus: "cancelled" });
  });

  it("marks a turn whose lease passed interrupted on the next touch", async () => {
    const store = new FakeAgentTurnStore();
    const started = await store.requestAgentTurn(message("Hello"));
    if (started.outcome !== "started") throw new Error("expected started");
    store.expireLease(started.turnId);
    expect(
      await store.loadAgentTurnControl({
        ...actor,
        runnerToken: started.runnerToken,
        turnId: started.turnId,
      }),
    ).toEqual({ outcome: "stale" });
    expect(store.turn(started.turnId).status).toBe("interrupted");
    const retry = await store.requestAgentTurn(
      message("", {
        conversationId: started.conversationId,
        idempotencyKey: testUuid(8023),
        messageText: null,
        retryOfTurnId: started.turnId,
      }),
    );
    expect(retry.outcome).toBe("started");
    expect(
      store.messages.filter((entry) => entry.author === "member"),
    ).toHaveLength(1);
  });

  it("refuses to complete a turn while a tool call is open", async () => {
    const store = new FakeAgentTurnStore();
    const started = await store.requestAgentTurn(message("Hello"));
    if (started.outcome !== "started") throw new Error("expected started");
    const fence = {
      ...actor,
      runnerToken: started.runnerToken,
      turnId: started.turnId,
    };
    const toolCallId = testUuid(8030);
    await store.beginAgentToolCall({
      ...fence,
      inputJson: {},
      personalData: "none",
      providerCallId: "call_1",
      tier: "read",
      toolCallId,
      toolName: "roles_list",
      toolVersion: 1,
    });
    expect(await store.completeAgentTurn(fence)).toEqual({
      outcome: "tool_call_open",
    });
    await store.settleAgentToolCall({
      ...fence,
      modelResultJson: { roles: 1 },
      outcomeReason: null,
      resultJson: { status: "ok" },
      resultKind: "role_list",
      status: "ok",
      subjectPersonIds: [],
      toolCallId,
    });
    expect(await store.completeAgentTurn(fence)).toEqual({
      outcome: "completed",
    });
  });

  it("can rehearse a database outage on one door", async () => {
    const store = new FakeAgentTurnStore();
    store.throwOn.add("requestAgentTurn");
    await expect(store.requestAgentTurn(message("Hello"))).rejects.toThrow(
      "fake door unavailable",
    );
  });
});

describe("the runner over the fakes", () => {
  function run(script: readonly FakeAgentStep[]) {
    const store = new FakeAgentTurnStore();
    const model = new FakeAgentModel(script);
    const auditContext = new RecordingAgentAuditContext();
    const ports = new FakeAgentToolPorts({ auditContext });
    const toolbox = createAgentTurnToolbox({
      auditContext,
      catalogue: agentToolCatalogue,
      createContext: ({ fence, focus }) =>
        agentToolContext({
          actor: {
            actorAuthUserId: ids.authUserId,
            actorMemberId: ids.memberId,
          },
          agent: {
            conversationId: ids.conversationId,
            toolCallId: fence.toolCallId,
            turnId: fence.turnId,
          },
          idempotencyKey: fence.toolCallId,
          ports,
          scope: focus,
        }),
      openGates: [],
    });
    const sunk: AgentTurnOutcome[] = [];
    const sink: AgentTurnSink = {
      finished: (outcome) => sunk.push(outcome),
      stepFinished: () => undefined,
      stepStarted: () => undefined,
      textDelta: () => undefined,
      toolSettled: () => undefined,
      toolStarted: () => undefined,
    };
    const start = async () => {
      const started = await store.requestAgentTurn({
        ...message("Which roles do I have?"),
        actorAuthUserId: ids.authUserId,
        actorMemberId: ids.memberId,
      });
      if (started.outcome !== "started") throw new Error("expected started");
      const report = runAgentTurn(
        {
          clock: { nowMs: () => Date.now() },
          doors: store,
          model,
          newId: () => crypto.randomUUID(),
          sink,
          toolbox,
        },
        {
          actor: {
            actorAuthUserId: ids.authUserId,
            actorMemberId: ids.memberId,
          },
          conversationId: started.conversationId,
          correlationId: testUuid(8010),
          prompt: {
            model: started.prompt.model,
            reasoningEffort: started.prompt.reasoningEffort,
            template: started.prompt.template,
          },
          runnerToken: started.runnerToken,
          turnId: started.turnId,
        },
      );
      return { report, started };
    };
    return { auditContext, model, ports, start, store, sunk };
  }

  it("answers a question with a real read tool and saves the whole turn", async () => {
    const { model, start, store, sunk } = run([
      {
        toolCalls: [
          { input: { companyId: null, status: null }, toolName: "roles_list" },
        ],
      },
      { text: ["You have ", "three roles."] },
    ]);
    const { report, started } = await start();
    expect(await report).toMatchObject({
      outcome: "succeeded",
      steps: 2,
      toolCalls: 1,
    });
    expect(sunk).toEqual([{ status: "succeeded" }]);
    expect(store.turn(started.turnId)).toMatchObject({
      status: "succeeded",
      stepCount: 2,
      toolCallCount: 1,
    });
    expect(store.toolCalls[0]).toMatchObject({
      resultKind: "role_list",
      status: "ok",
      toolName: "roles_list",
    });
    expect(store.toolCalls[0]?.resultJson).toMatchObject({ status: "ok" });
    expect(store.messages.map((entry) => [entry.author, entry.text])).toEqual([
      ["member", "Which roles do I have?"],
      ["assistant", ""],
      ["assistant", "You have three roles."],
    ]);
    expect(model.calls.map((call) => call.toolChoice)).toEqual([
      "auto",
      "auto",
    ]);
  });

  it("runs each tool call's port calls inside that call's audit context", async () => {
    const { auditContext, ports, start, store } = run([
      {
        toolCalls: [
          {
            input: { companyId: ids.companyA, roleId: null },
            toolName: "focus_set",
          },
          { input: { title: "Acme search" }, toolName: "conversation_rename" },
        ],
      },
      { text: ["Done."] },
    ]);
    const { report, started } = await start();
    await report;

    const calls = store.toolCalls.map((call) => call.toolCallId);
    expect(calls).toHaveLength(2);
    expect(auditContext.opened).toEqual(
      calls.map((toolCallId) => ({
        kind: "turn",
        runnerToken: started.runnerToken,
        toolCallId,
        turnId: started.turnId,
      })),
    );
    // Every write the tools made happened under the context of its own call.
    const writes = ports.calls
      .map((method, index) => [method, ports.contextsAtCall[index]] as const)
      .filter(
        ([method]) =>
          method === "setAgentConversationFocus" ||
          method === "renameAgentConversation",
      );
    expect(writes.map(([method]) => method)).toEqual([
      "setAgentConversationFocus",
      "renameAgentConversation",
    ]);
    for (const [, context] of writes) {
      expect(context).toMatchObject({
        kind: "turn",
        runnerToken: started.runnerToken,
        turnId: started.turnId,
      });
    }
    expect(writes[0]?.[1]).not.toEqual(writes[1]?.[1]);
    expect(auditContext.active).toBeNull();
  });

  it("settles a call as unavailable, with no write, when the database refuses its context", async () => {
    const { auditContext, ports, start, store } = run([
      {
        toolCalls: [
          { input: { title: "Acme search" }, toolName: "conversation_rename" },
        ],
      },
      { text: ["Could not rename."] },
    ]);
    auditContext.failWith = new Error("agent_context_rejected");
    const { report } = await start();

    expect(await report).toMatchObject({ outcome: "succeeded", toolCalls: 1 });
    expect(store.toolCalls[0]).toMatchObject({
      outcomeReason: "tool_failed",
      status: "unavailable",
    });
    expect(ports.calls).not.toContain("renameAgentConversation");
  });

  it("scopes the next step's calls to the focus focus_set moved to", async () => {
    const { ports, start, store } = run([
      {
        toolCalls: [
          {
            input: { companyId: ids.companyA, roleId: null },
            toolName: "focus_set",
          },
        ],
      },
      { toolCalls: [{ input: { roleId: ids.roleB1 }, toolName: "roles_get" }] },
      { text: ["Focused on Northwind Synthetic."] },
    ]);
    const { report } = await start();
    expect(await report).toMatchObject({
      outcome: "succeeded",
      steps: 3,
      toolCalls: 2,
    });
    expect(store.toolCalls.map((call) => [call.toolName, call.status])).toEqual(
      [
        ["focus_set", "ok"],
        ["roles_get", "refused"],
      ],
    );
    expect(store.toolCalls[0]).toMatchObject({
      resultKind: "conversation_focus",
    });
    expect(store.toolCalls[1]?.outcomeReason).toBe(
      "role_outside_company_focus",
    );
    expect(ports.conversation.companyId).toBe(ids.companyA);
    expect(ports.focusWrites).toEqual([
      { companyId: ids.companyA, roleId: null, source: "agent" },
    ]);
  });

  it("aborts the model within two seconds of a Stop and keeps the partial text", async () => {
    const { model, start, store, sunk } = run([
      {
        chunkDelayMs: 400,
        stall: true,
        text: ["partial ", "answer ", "never ", "ends"],
      },
    ]);
    const { report, started } = await start();
    await new Promise((resolve) => setTimeout(resolve, 500));
    const stoppedAt = Date.now();
    await store.stopAgentTurn({
      ...actor,
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      correlationId: testUuid(8011),
      turnId: started.turnId,
    });
    expect(await report).toMatchObject({ outcome: "cancelled" });
    expect(Date.now() - stoppedAt).toBeLessThan(2_000);
    expect(model.abortedAfterMs).not.toBeNull();
    expect(sunk).toEqual([{ status: "cancelled" }]);
    expect(store.turn(started.turnId).status).toBe("cancelled");
  }, 10_000);

  it("builds the next turn's context from what the first one saved", async () => {
    const { start, store } = run([
      {
        toolCalls: [
          { input: { companyId: null, status: null }, toolName: "roles_list" },
        ],
      },
      { text: ["Done."] },
    ]);
    const { report, started } = await start();
    await report;
    const second = await store.requestAgentTurn({
      ...message("And now?"),
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      conversationId: started.conversationId,
      idempotencyKey: testUuid(8024),
    });
    if (second.outcome !== "started") throw new Error("expected started");
    const context = await store.loadAgentTurnContext({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      fullTurns: 6,
      maxTurns: 20,
      runnerToken: second.runnerToken,
      turnId: second.turnId,
    });
    if (context.outcome !== "loaded") throw new Error("expected loaded");
    expect(context.context.turn.memberText).toBe("And now?");
    expect(context.context.history).toHaveLength(1);
    expect(context.context.history[0]).toMatchObject({
      full: true,
      memberText: "Which roles do I have?",
      status: "succeeded",
    });
    expect(context.context.history[0]?.items.map((item) => item.kind)).toEqual([
      "message",
      "tool_call",
      "message",
    ]);
  });
});
