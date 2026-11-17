import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  agentTurnRuntimeLimits,
  runAgentTurn,
  type AgentModelEvent,
  type AgentModelPort,
  type AgentToolDescriptor,
  type AgentTurnSink,
} from "../src/index.ts";
import {
  call,
  createHarness,
  emptyContext,
  finish,
  id,
  okExecution,
  rolesList,
  start,
  text,
  type ScriptedStep,
} from "./agent-turn-harness.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-13T09:00:00.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

const step = (...events: ScriptedStep["events"]): ScriptedStep => ({ events });
const run = (harness: ReturnType<typeof createHarness>) =>
  runAgentTurn(harness.dependencies, start);

const rolesUpdate: AgentToolDescriptor = {
  ...rolesList,
  name: "roles_update",
  resultKind: "role_update",
  tier: "internal_edit",
};

describe("a normal turn", () => {
  it("calls a tool, answers, and saves every step under the fence", async () => {
    const harness = createHarness([
      step(call("call_1"), finish({ reasoning: ["rs_1"] })),
      step(text("You have "), text("two roles."), finish()),
    ]);
    const report = await run(harness);

    expect(report).toMatchObject({
      errorCode: null,
      outcome: "succeeded",
      steps: 2,
      toolCalls: 1,
    });
    const { doors, model, sink, toolbox } = harness;
    expect(doors.steps).toEqual([
      expect.objectContaining({
        assistantText: "",
        // model-x has no dated price.
        cost: { status: "unpriced" },
        final: true,
        inputTokens: 100,
        outputTokens: 20,
        providerStateJson: { reasoning: ["rs_1"] },
        runnerToken: id(4),
        stepIndex: 0,
        turnId: id(3),
      }),
      expect.objectContaining({
        assistantText: "You have two roles.",
        final: true,
        providerStateJson: null,
        stepIndex: 1,
      }),
    ]);
    expect(doors.begins).toEqual([
      expect.objectContaining({
        inputJson: {},
        personalData: "none",
        providerCallId: "call_1",
        tier: "read",
        toolName: "roles_list",
        toolVersion: 1,
      }),
    ]);
    expect(doors.settles).toEqual([
      expect.objectContaining({
        modelResultJson: { roles: 2 },
        outcomeReason: null,
        resultJson: { data: { roles: [] }, replayed: false, status: "ok" },
        resultKind: "role_list",
        status: "ok",
        subjectPersonIds: [],
        toolCallId: doors.begins[0]?.toolCallId,
      }),
    ]);
    expect(doors.completes).toHaveLength(1);
    expect(doors.fails).toEqual([]);
    expect(sink.events).toEqual([
      "stepStarted:0",
      "stepFinished:0",
      "toolStarted:roles_list",
      "toolSettled:roles_list",
      "stepStarted:1",
      "text:1:You have ",
      "text:1:two roles.",
      "stepFinished:1",
      "finished:succeeded",
    ]);
    expect(sink.settled).toEqual([
      { data: { roles: [] }, replayed: false, status: "ok" },
    ]);

    expect(model.requests[0]).toMatchObject({
      instructions: "PROMPT",
      model: "model-x",
      reasoningEffort: "low",
      toolChoice: "auto",
      tools: [{ name: "roles_list" }],
    });
    expect(model.requests[1]?.messages.slice(-3)).toEqual([
      { role: "user", text: "Which roles do I have?" },
      {
        providerState: { reasoning: ["rs_1"] },
        role: "assistant",
        text: "",
        toolCalls: [{ callId: "call_1", input: {}, toolName: "roles_list" }],
      },
      {
        results: [
          {
            callId: "call_1",
            output: { untrustedToolResult: { roles: 2 } },
            toolName: "roles_list",
          },
        ],
        role: "tool",
      },
    ]);
    expect(toolbox.executed[0]).toMatchObject({
      fence: {
        runnerToken: id(4),
        toolCallId: doors.begins[0]?.toolCallId,
        turnId: id(3),
      },
      toolName: "roles_list",
    });
  });

  it("never shows the model the runner token", async () => {
    const harness = createHarness([
      step(call("call_1"), finish()),
      step(text("Done"), finish()),
    ]);
    await run(harness);
    expect(JSON.stringify(harness.model.requests)).not.toContain(id(4));
  });

  it("offers the tools for the conversation's focus and runs them in it", async () => {
    const harness = createHarness([
      step(call("call_1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.doors.context = emptyContext({
      conversation: {
        companyId: id(10),
        companyName: "Acme",
        id: id(5),
        roleId: id(11),
        roleTitle: "Engineer",
      },
    });
    const offered = vi.spyOn(harness.toolbox, "offered");
    await run(harness);
    expect(offered).toHaveBeenCalledWith({
      companyId: id(10),
      roleId: id(11),
    });
    expect(harness.toolbox.executed[0]?.focus).toEqual({
      companyId: id(10),
      roleId: id(11),
    });
  });

  it("stores an input that is not an object as empty and lets the tool refuse it", async () => {
    const harness = createHarness([
      step(call("call_1", "roles_list", "not an object"), finish()),
      step(text("Done"), finish()),
    ]);
    await run(harness);
    expect(harness.doors.begins[0]?.inputJson).toEqual({});
    expect(harness.toolbox.executed[0]?.input).toBe("not an object");
  });

  it("checkpoints streaming text at the stop-check cadence", async () => {
    const harness = createHarness([
      step(text("a"), { delayMs: 2_000 }, text("b"), finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(2_500);
    await report;
    expect(
      harness.doors.steps.map((entry) => [entry.final, entry.assistantText]),
    ).toEqual([
      [false, "ab"],
      [true, "ab"],
    ]);
    expect(harness.doors.steps[0]).toMatchObject({
      inputTokens: 0,
      outputTokens: 0,
      providerStateJson: null,
    });
  });

  it("keeps the text the database can store", async () => {
    const harness = createHarness([
      step(text("a\u0000b\uD83D"), text("\uD83D\uDE00"), finish()),
    ]);
    await run(harness);
    // The first high surrogate has no partner; the second pairs with the low one.
    expect(harness.doors.steps[0]?.assistantText).toBe(
      "a\uFFFDb\uFFFD\uD83D\uDE00",
    );
  });

  it("joins a surrogate pair that streams in two deltas", async () => {
    const harness = createHarness([
      step(text("\uD83D"), text("\uDE00"), finish()),
    ]);
    await run(harness);
    expect(harness.doors.steps[0]?.assistantText).toBe("\uD83D\uDE00");
  });

  it("cuts an answer to the longest step the database holds", async () => {
    const harness = createHarness([step(text("x".repeat(25_000)), finish())]);
    await run(harness);
    expect(harness.doors.steps[0]?.assistantText).toHaveLength(20_000);
  });

  it("drops provider state over the database limit instead of failing", async () => {
    const harness = createHarness([
      step(text("Done"), finish({ blob: "x".repeat(70_000) })),
    ]);
    const report = await run(harness);
    expect(report.outcome).toBe("succeeded");
    expect(harness.doors.steps[0]?.providerStateJson).toBeNull();
  });

  it("replays the in-memory step with the state it stored", async () => {
    const harness = createHarness([
      step(call("call_1"), finish({ blob: "x".repeat(70_000) })),
      step(text("Done"), finish()),
    ]);
    await run(harness);
    expect(harness.model.requests[1]?.messages.at(-2)).toMatchObject({
      providerState: null,
      role: "assistant",
    });
  });
});

describe("a tool that changes the focus", () => {
  const company = id(10);
  const focusTool: AgentToolDescriptor = {
    ...rolesList,
    name: "focus_set",
    resultKind: "focus_change",
    tier: "internal_edit",
  };
  const companyTool: AgentToolDescriptor = {
    ...rolesList,
    name: "company_only",
    resultKind: "company_detail",
  };

  function moving() {
    const harness = createHarness([
      step(call("c1", "focus_set"), finish()),
      step(call("c2", "company_only"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.offeredFor = (focus) =>
      focus.companyId === null ? [focusTool] : [focusTool, companyTool];
    harness.toolbox.handler = async (request) =>
      request.toolName === "focus_set"
        ? {
            ...okExecution(),
            focus: { companyId: company, roleId: null },
          }
        : okExecution();
    return harness;
  }

  it("applies it after the call settles, so the next step offers other tools", async () => {
    const harness = moving();
    const report = await run(harness);
    expect(report.outcome).toBe("succeeded");
    expect(
      harness.model.requests.map((request) =>
        request.tools.map((tool) => tool.name),
      ),
    ).toEqual([
      ["focus_set"],
      ["focus_set", "company_only"],
      ["focus_set", "company_only"],
    ]);
  });

  it("runs the next step's calls in the new focus and the first in the old", async () => {
    const harness = moving();
    await run(harness);
    expect(harness.toolbox.executed.map((request) => request.focus)).toEqual([
      { companyId: null, roleId: null },
      { companyId: company, roleId: null },
    ]);
  });

  it("keeps the focus when a result carries none", async () => {
    const harness = moving();
    harness.toolbox.handler = async () => okExecution();
    const report = await run(harness);
    // Without a focus the Company tool is never offered, so asking for it fails.
    expect(report.errorCode).toBe("model_output_invalid");
    expect(
      harness.model.requests.map((request) => request.tools.length),
    ).toEqual([1, 1]);
  });

  it("does not apply a focus from a call that could not be saved", async () => {
    const harness = moving();
    harness.doors.queued.settleAgentToolCall = [{ outcome: "invalid_request" }];
    harness.toolbox.handler = async () => ({
      ...okExecution(),
      focus: { companyId: company, roleId: null },
    });
    await run(harness);
    // The unsavable result is replaced by an unavailable one, which has no
    // focus, so the second step still offers only the focus tool.
    expect(harness.model.requests[1]?.tools.map((tool) => tool.name)).toEqual([
      "focus_set",
    ]);
  });
});

describe("the client", () => {
  it("finishes and saves the turn when the sink throws on every call", async () => {
    const harness = createHarness([
      step(call("call_1"), finish()),
      step(text("Done"), finish()),
    ]);
    const broken = new Proxy({} as AgentTurnSink, {
      get: () => () => {
        throw new Error("reader gone");
      },
    });
    const report = await runAgentTurn(
      { ...harness.dependencies, sink: broken },
      start,
    );
    expect(report.outcome).toBe("succeeded");
    expect(harness.doors.completes).toHaveLength(1);
    expect(harness.doors.finalSteps).toHaveLength(2);
  });
});

describe("stop and a lost fence", () => {
  it("aborts the model call within the stop-check interval and writes nothing more", async () => {
    const harness = createHarness([
      step(text("a"), { delayMs: 60_000 }, text("b"), finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(2_000);
    const stoppedAt = Date.now();
    harness.doors.stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await report).toMatchObject({ outcome: "cancelled", steps: 0 });
    expect(harness.model.abortedAt).not.toBeNull();
    expect((harness.model.abortedAt ?? 0) - stoppedAt).toBeLessThanOrEqual(
      agentTurnRuntimeLimits.stopCheckIntervalMs,
    );
    expect(harness.doors.writes).toBe(0);
    expect(harness.sink.outcome).toEqual({ status: "cancelled" });
  });

  it("ends a turn whose lease expired as interrupted, without a write", async () => {
    const harness = createHarness([
      step(text("a"), { delayMs: 60_000 }, text("b"), finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(2_000);
    harness.doors.expire();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await report).toMatchObject({ outcome: "interrupted" });
    expect(harness.doors.writes).toBe(0);
  });

  it("finishes without waiting for an adapter that ignores the signal", async () => {
    const harness = createHarness([]);
    const stuck: AgentModelPort = {
      streamStep: () => ({
        [Symbol.asyncIterator]: () => ({
          next: () => new Promise<IteratorResult<AgentModelEvent>>(() => {}),
        }),
      }),
    };
    const report = runAgentTurn(
      { ...harness.dependencies, model: stuck },
      start,
    );
    await vi.advanceTimersByTimeAsync(1_000);
    harness.doors.stop();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await report).toMatchObject({ outcome: "cancelled" });
  });

  it("reads a stopped turn from the first write that comes back stale", async () => {
    const harness = createHarness([]);
    const model: AgentModelPort = {
      streamStep: async function* () {
        yield text("partial");
        harness.doors.stop();
        yield finish();
      },
    };
    const report = await runAgentTurn(
      { ...harness.dependencies, model },
      start,
    );
    expect(report.outcome).toBe("cancelled");
    expect(harness.doors.writes).toBe(0);
    expect(harness.sink.outcome).toEqual({ status: "cancelled" });
  });

  it("does not start when the context says the turn was stopped or is stale", async () => {
    for (const [state, outcome] of [
      ["cancelled", "cancelled"],
      ["stale", "interrupted"],
    ] as const) {
      const harness = createHarness([step(text("x"), finish())]);
      harness.doors.state = state;
      expect((await run(harness)).outcome).toBe(outcome);
      expect(harness.model.requests).toHaveLength(0);
      expect(harness.doors.writes).toBe(0);
    }
  });

  it("checks the fence before every step and every tool", async () => {
    const harness = createHarness([
      step(call("call_1"), call("call_2"), finish()),
      step(text("Done"), finish()),
    ]);
    await run(harness);
    // One read before each of two steps and one before each of two tools.
    expect(harness.doors.controlReads).toBe(4);
  });

  it("reads a Stop that lands while a tool runs from the stale settle", async () => {
    const harness = createHarness([
      step(call("call_1"), finish()),
      step(text("Done"), finish()),
    ]);
    const original = harness.toolbox.execute;
    harness.toolbox.execute = async (request) => {
      harness.doors.stop();
      return original(request);
    };
    const report = await run(harness);
    // The control read before the tool still sees the turn running; the settle
    // that follows is stale, and the runner reads the stop from control.
    expect(report.outcome).toBe("cancelled");
    expect(harness.doors.completes).toEqual([]);
    expect(harness.doors.fails).toEqual([]);
  });

  it.each([
    ["recordAgentTurnStep", "actor_forbidden"],
    ["recordAgentTurnStep", "not_found"],
    ["completeAgentTurn", "actor_forbidden"],
  ] as const)("ends %s answering %s as interrupted", async (door, outcome) => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.doors.override[door] = { outcome };
    const report = await run(harness);
    expect(report.outcome).toBe("interrupted");
    expect(harness.doors.fails).toEqual([]);
  });
});

describe("step and call limits", () => {
  const callStep = (index: number) =>
    step(call(`c${index}`), finish({ reasoning: [index] }));

  it("forces the eighth step to answer and never takes a ninth", async () => {
    const harness = createHarness(
      [0, 1, 2, 3, 4, 5, 6].map(callStep).concat(step(text("Done"), finish())),
    );
    const report = await run(harness);
    expect(report).toMatchObject({
      outcome: "succeeded",
      steps: 8,
      toolCalls: 7,
    });
    expect(harness.model.requests).toHaveLength(8);
    expect(harness.model.requests.map((request) => request.toolChoice)).toEqual(
      ["auto", "auto", "auto", "auto", "auto", "auto", "auto", "none"],
    );
    expect(harness.doors.finalSteps.map((entry) => entry.stepIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
  });

  it("fails a tool call made during the forced final step", async () => {
    const harness = createHarness([0, 1, 2, 3, 4, 5, 6, 7].map(callStep));
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "model_output_invalid",
      outcome: "failed",
      steps: 8,
    });
    expect(harness.model.requests).toHaveLength(8);
    expect(harness.doors.begins).toHaveLength(7);
    expect(harness.doors.fails).toEqual(["model_output_invalid"]);
  });

  it("refuses the 17th call, tells the model, and forces the next step", async () => {
    const three = (index: number) =>
      step(call(`${index}a`), call(`${index}b`), call(`${index}c`), finish());
    const harness = createHarness([
      three(0),
      three(1),
      three(2),
      three(3),
      three(4),
      three(5),
      step(text("Done"), finish()),
    ]);
    const report = await run(harness);
    expect(report).toMatchObject({ outcome: "succeeded", toolCalls: 16 });
    expect(harness.doors.begins).toHaveLength(16);
    expect(harness.model.requests).toHaveLength(7);
    expect(harness.model.requests[6]?.toolChoice).toBe("none");
    const refused = harness.model.requests[6]?.messages.at(-1);
    expect(refused).toMatchObject({ role: "tool" });
    const outputs = (refused as unknown as { results: { output: unknown }[] })
      .results;
    expect(outputs[0]?.output).toEqual({
      untrustedToolResult: { roles: 2 },
    });
    for (const result of outputs.slice(1)) {
      expect(result.output).toEqual({
        untrustedToolResult: {
          code: "limit_reached",
          reason: "tool_call_limit",
          status: "refused",
        },
      });
    }
  });

  it("treats a limit the database reports as a refused call", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.doors.queued.beginAgentToolCall = [{ outcome: "limit_reached" }];
    const report = await run(harness);
    expect(report.outcome).toBe("succeeded");
    expect(harness.toolbox.executed).toHaveLength(0);
    expect(harness.model.requests[1]?.toolChoice).toBe("none");
  });
});

describe("the deadline", () => {
  it("fails a turn that runs past 240 seconds and keeps the partial text", async () => {
    const harness = createHarness([
      step(text("partial"), { delayMs: 600_000 }, finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(
      agentTurnRuntimeLimits.softDeadlineMs + 3_000,
    );
    expect(await report).toMatchObject({
      errorCode: "turn_deadline_exceeded",
      outcome: "failed",
    });
    expect(
      harness.doors.steps.map((entry) => [entry.final, entry.assistantText]),
    ).toEqual([[false, "partial"]]);
    expect(harness.doors.fails).toEqual(["turn_deadline_exceeded"]);
  });

  it("forces the final step when under 45 seconds remain", async () => {
    const harness = createHarness([
      step({ delayMs: 200_000 }, call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(201_000);
    expect((await report).outcome).toBe("succeeded");
    expect(harness.model.requests.map((request) => request.toolChoice)).toEqual(
      ["auto", "none"],
    );
  });

  it("keeps offering tools while more than 45 seconds remain", async () => {
    const harness = createHarness([
      step({ delayMs: 190_000 }, call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(191_000);
    await report;
    expect(harness.model.requests[1]?.toolChoice).toBe("auto");
  });
});

describe("tools", () => {
  it("settles a tool that takes over 30 seconds as unavailable", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.handler = () => new Promise(() => {});
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(
      agentTurnRuntimeLimits.toolTimeoutMs + 100,
    );
    expect((await report).outcome).toBe("succeeded");
    expect(harness.doors.settles[0]).toMatchObject({
      outcomeReason: "tool_timeout",
      resultKind: "role_list",
      status: "unavailable",
    });
    expect(harness.model.requests[1]?.messages.at(-1)).toMatchObject({
      results: [
        {
          output: {
            untrustedToolResult: {
              reason: "tool_timeout",
              retryable: false,
              status: "unavailable",
            },
          },
        },
      ],
    });
  });

  it("settles a tool that throws as unavailable without its message", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.handler = async () => {
      throw new Error("secret detail");
    };
    await run(harness);
    expect(harness.doors.settles[0]).toMatchObject({
      outcomeReason: "tool_failed",
      status: "unavailable",
    });
    expect(JSON.stringify(harness.doors.settles)).not.toContain(
      "secret detail",
    );
  });

  it("settles a tool that throws synchronously as unavailable", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.execute = () => {
      throw new Error("secret detail");
    };
    await run(harness);
    expect(harness.doors.settles[0]).toMatchObject({
      outcomeReason: "tool_failed",
    });
  });

  it("passes the tool's people and refusal token to the database", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.handler = async () => ({
      diagnostic: null,
      modelJson: {
        code: "not_found",
        reason: "no_such_role",
        status: "refused",
      },
      outcomeReason: "no_such_role",
      resultJson: {
        code: "not_found",
        reason: "no_such_role",
        status: "refused",
      },
      status: "refused",
      subjectPersonIds: [id(40)],
    });
    await run(harness);
    expect(harness.doors.settles[0]).toMatchObject({
      outcomeReason: "no_such_role",
      resultKind: "role_list",
      status: "refused",
      subjectPersonIds: [id(40)],
    });
  });

  it("passes the tool's personal data class to the database", async () => {
    const harness = createHarness([
      step(call("c1", "people_find"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.descriptors = [
      { ...rolesList, name: "people_find", personalData: "candidate" },
    ];
    await run(harness);
    expect(harness.doors.begins[0]).toMatchObject({
      personalData: "candidate",
      toolName: "people_find",
    });
  });

  it("settles a result the database cannot keep as unavailable", async () => {
    const harness = createHarness([
      step(call("c1"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.doors.queued.settleAgentToolCall = [{ outcome: "invalid_request" }];
    const report = await run(harness);
    expect(report.outcome).toBe("succeeded");
    expect(harness.doors.settles[0]).toMatchObject({
      outcomeReason: "tool_result_unstorable",
      status: "unavailable",
      subjectPersonIds: [],
    });
    expect(harness.sink.settled[0]).toEqual({
      reason: "tool_result_unstorable",
      retryable: false,
      status: "unavailable",
    });
  });

  it("fails the turn when even the fallback settle is refused", async () => {
    const harness = createHarness([step(call("c1"), finish())]);
    harness.doors.override.settleAgentToolCall = { outcome: "invalid_request" };
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "model_output_invalid",
      outcome: "failed",
    });
  });

  it("runs reads four at a time and any other tier alone, in order", async () => {
    const harness = createHarness([
      step(
        ...["r1", "r2", "r3", "r4", "r5", "r6"].map((name) => call(name)),
        call("w1", "roles_update"),
        call("r7"),
        finish(),
      ),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.descriptors = [rolesList, rolesUpdate];
    let inflight = 0;
    let maximum = 0;
    const log: string[] = [];
    harness.toolbox.handler = async (request) => {
      inflight += 1;
      maximum = Math.max(maximum, inflight);
      log.push(`start:${request.toolName}:${inflight}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      inflight -= 1;
      return okExecution();
    };
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(2_000);
    expect((await report).outcome).toBe("succeeded");
    expect(maximum).toBe(4);
    expect(log.indexOf("start:roles_update:1")).toBe(6);
    expect(log.at(-1)).toBe("start:roles_list:1");
    expect(harness.doors.begins.map((entry) => entry.providerCallId)).toEqual([
      "r1",
      "r2",
      "r3",
      "r4",
      "r5",
      "r6",
      "w1",
      "r7",
    ]);
  });

  it("gives the model results in the order it called", async () => {
    const harness = createHarness([
      step(call("slow"), call("fast"), finish()),
      step(text("Done"), finish()),
    ]);
    harness.toolbox.handler = async (request) => {
      const slow =
        request.fence.toolCallId === harness.doors.begins[0]?.toolCallId;
      await new Promise((resolve) => setTimeout(resolve, slow ? 500 : 10));
      return okExecution({ which: slow ? "slow" : "fast" });
    };
    const report = run(harness);
    await vi.advanceTimersByTimeAsync(1_000);
    await report;
    expect(harness.model.requests[1]?.messages.at(-1)).toMatchObject({
      results: [
        { callId: "slow", output: { untrustedToolResult: { which: "slow" } } },
        { callId: "fast", output: { untrustedToolResult: { which: "fast" } } },
      ],
    });
  });
});

describe("what the model sends back", () => {
  it("fails with the closed code a provider failure carries and keeps the partial text", async () => {
    const harness = createHarness([
      step(text("part"), {
        errorCode: "provider_rate_limited",
        retryable: true,
        type: "failed",
      }),
    ]);
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "provider_rate_limited",
      outcome: "failed",
    });
    expect(
      harness.doors.steps.map((entry) => [entry.final, entry.assistantText]),
    ).toEqual([[false, "part"]]);
    expect(harness.sink.outcome).toEqual({
      errorCode: "provider_rate_limited",
      status: "failed",
    });
  });

  it("fails as unknown when the adapter throws or ends without a finish", async () => {
    for (const events of [
      [{ throws: true as const }],
      [text("half")],
    ] as const) {
      const harness = createHarness([step(...events)]);
      const report = await run(harness);
      expect(report.errorCode).toBe("provider_unknown_failure");
      expect(harness.doors.fails).toEqual(["provider_unknown_failure"]);
    }
  });

  it("fails a call to a tool that was not offered, after saving the step", async () => {
    const harness = createHarness([
      step(call("c1", "delete_everything"), finish()),
    ]);
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "model_output_invalid",
      steps: 1,
    });
    expect(harness.doors.begins).toHaveLength(0);
  });

  it("fails two calls that share a provider id", async () => {
    const harness = createHarness([step(call("same"), call("same"), finish())]);
    const report = await run(harness);
    expect(report.errorCode).toBe("model_output_invalid");
    expect(harness.doors.begins).toHaveLength(0);
  });

  it("fails an answer with no text and no tool call, after saving the step", async () => {
    const harness = createHarness([step(finish())]);
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "model_output_invalid",
      steps: 1,
    });
    expect(harness.doors.completes).toEqual([]);
  });

  it("clamps usage the database would refuse", async () => {
    const harness = createHarness([
      step(text("Done"), {
        providerState: null,
        type: "finish",
        usage: {
          cachedInputTokens: 0,
          inputTokens: Number.NaN,
          outputTokens: 1e12,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
      }),
    ]);
    await run(harness);
    expect(harness.doors.steps[0]).toMatchObject({
      inputTokens: 0,
      outputTokens: 100_000_000,
    });
  });
});

describe("what a turn costs", () => {
  const priced = {
    ...start,
    prompt: { ...start.prompt, model: "gpt-6-sol" },
  };

  it("prices a final step from its reported usage and a checkpoint at none", async () => {
    const harness = createHarness([
      step(text("a"), { delayMs: 2_000 }, text("b"), finish()),
    ]);
    const report = runAgentTurn(harness.dependencies, priced);
    await vi.advanceTimersByTimeAsync(2_500);
    await report;
    // gpt-6-sol: 100 input at 2,000 and 20 output at 10,000 nano-USD a token.
    expect(
      harness.doors.steps.map((entry) => [entry.final, entry.cost]),
    ).toEqual([
      [false, { status: "unknown" }],
      [true, { costMicroUsd: 400, status: "calculated" }],
    ]);
  });

  it("records an unpriced model with no amount", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    await runAgentTurn(harness.dependencies, start);
    expect(harness.doors.steps[0]?.cost).toEqual({ status: "unpriced" });
  });

  it("records a step that reported no usage as unknown, never a free step", async () => {
    const harness = createHarness([
      step(text("Done"), { providerState: null, type: "finish", usage: null }),
    ]);
    await runAgentTurn(harness.dependencies, priced);
    expect(harness.doors.steps[0]).toMatchObject({
      cost: { status: "unknown" },
      inputTokens: 0,
      outputTokens: 0,
    });
  });
});

describe("the history", () => {
  it("fails with context_too_large when the history cannot fit", async () => {
    const harness = createHarness([step(text("never"), finish())]);
    const huge = (sequence: number) => ({
      full: true,
      items: [
        {
          author: "assistant" as const,
          kind: "message" as const,
          ordinal: sequence * 10,
          providerState: null,
          status: "complete" as const,
          stepIndex: 0,
          text: "x".repeat(130_000),
        },
      ],
      memberText: `Question ${sequence}`,
      sequence,
      status: "succeeded" as const,
      turnId: id(sequence),
    });
    harness.doors.context = emptyContext({ history: [huge(2), huge(1)] });
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "context_too_large",
      outcome: "failed",
    });
    expect(harness.model.requests).toHaveLength(0);
    expect(harness.doors.fails).toEqual(["context_too_large"]);
  });
});

describe("the stubs of older turns", () => {
  const stubbedTurn = (
    sequence: number,
    toolName: string,
    resultKind: string,
  ) => ({
    full: false,
    items: [
      {
        input: null,
        kind: "tool_call" as const,
        modelResult: null,
        ordinal: 1,
        outcomeReason: null,
        providerCallId: `call-${sequence}`,
        resultKind,
        status: "ok" as const,
        toolName,
      },
    ],
    memberText: `Question ${sequence}`,
    sequence,
    status: "succeeded" as const,
    turnId: id(sequence),
  });

  it("hints a reload only for a read tool the turn is offered", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.toolbox.descriptors = [rolesList, rolesUpdate];
    harness.doors.context = emptyContext({
      history: [
        stubbedTurn(2, "roles_update", "role_update"),
        stubbedTurn(1, "roles_list", "role_list"),
      ],
    });

    await run(harness);

    const sent = JSON.stringify(harness.model.requests[0]?.messages);
    expect(sent).toContain(
      "[earlier: roles_list → role_list; call roles_list to reload]",
    );
    expect(sent).toContain("[earlier: roles_update → role_update]");
    expect(sent).not.toContain("call roles_update to reload");
  });

  it("leaves out the hint for an ai_work tool, which a refresh must not repeat", async () => {
    const companyLookup: AgentToolDescriptor = {
      ...rolesList,
      name: "company_lookup",
      resultKind: "company_lookup_results",
      tier: "ai_work",
    };
    const harness = createHarness([step(text("Done"), finish())]);
    harness.toolbox.descriptors = [rolesList, companyLookup];
    harness.doors.context = emptyContext({
      history: [
        stubbedTurn(2, "company_lookup", "company_lookup_results"),
        stubbedTurn(1, "roles_list", "role_list"),
      ],
    });

    await run(harness);

    const sent = JSON.stringify(harness.model.requests[0]?.messages);
    expect(sent).toContain(
      "[earlier: company_lookup → company_lookup_results]",
    );
    expect(sent).not.toContain("call company_lookup to reload");
    expect(sent).toContain("call roles_list to reload");
  });

  it("leaves out the hint for a read tool that is not offered this turn", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.toolbox.descriptors = [rolesUpdate];
    harness.doors.context = emptyContext({
      history: [stubbedTurn(1, "roles_list", "role_list")],
    });

    await run(harness);

    const sent = JSON.stringify(harness.model.requests[0]?.messages);
    expect(sent).toContain("[earlier: roles_list → role_list]");
    expect(sent).not.toContain("to reload");
  });
});

describe("a door that fails", () => {
  it("never rejects and leaves the turn to expire when no door answers", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.doors.throwOn = new Set([
      "recordAgentTurnStep",
      "failAgentTurn",
      "loadAgentTurnControl",
    ]);
    const report = await run(harness);
    expect(report.outcome).toBe("interrupted");
    expect(harness.doors.completes).toEqual([]);
  });

  it("fails the turn as unavailable when a write throws and the fail door still answers", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.doors.throwOn = new Set(["recordAgentTurnStep"]);
    const report = await run(harness);
    expect(report).toMatchObject({
      errorCode: "configuration_unavailable",
      outcome: "failed",
    });
  });

  it("ends as interrupted when the history cannot be read", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.doors.throwOn = new Set(["loadAgentTurnContext", "failAgentTurn"]);
    expect((await run(harness)).outcome).toBe("interrupted");
  });

  it("keeps going when a stop check cannot be read", async () => {
    const harness = createHarness([step(text("Done"), finish())]);
    harness.doors.throwOn = new Set(["loadAgentTurnControl"]);
    expect((await run(harness)).outcome).toBe("succeeded");
  });
});
