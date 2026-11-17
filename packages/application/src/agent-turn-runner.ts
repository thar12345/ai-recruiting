import { priceOpenAiRun } from "./ai-run-cost.ts";
import {
  agentConversationLimits,
  beginAgentToolCall,
  completeAgentTurn,
  failAgentTurn,
  loadAgentTurnContext,
  loadAgentTurnControl,
  recordAgentTurnStep,
  settleAgentToolCall,
  type AgentJsonObject,
  type AgentJsonValue,
  type AgentTurnErrorCode,
  type AgentTurnRunnerPort,
} from "./agent-conversation.ts";
import {
  agentContextLimits,
  buildAgentTurnInput,
  untrustedToolResult,
} from "./agent-context.ts";
import {
  agentTurnRuntimeLimits,
  type AgentModelEvent,
  type AgentModelMessage,
  type AgentModelPort,
  type AgentModelToolCall,
  type AgentModelToolResult,
  type AgentToolDescriptor,
  type AgentToolExecution,
  type AgentTurnClock,
  type AgentTurnFocus,
  type AgentTurnOutcome,
  type AgentTurnReport,
  type AgentTurnSink,
  type AgentTurnStart,
  type AgentTurnToolbox,
} from "./agent-model-port.ts";

export type AgentTurnRunnerDependencies = Readonly<{
  clock: AgentTurnClock;
  doors: Pick<
    AgentTurnRunnerPort,
    | "beginAgentToolCall"
    | "completeAgentTurn"
    | "failAgentTurn"
    | "loadAgentTurnContext"
    | "loadAgentTurnControl"
    | "recordAgentTurnStep"
    | "settleAgentToolCall"
  >;
  model: AgentModelPort;
  /** A fresh UUID for each tool call. */
  newId: () => string;
  sink: AgentTurnSink;
  toolbox: AgentTurnToolbox;
}>;

type Halt = "deadline" | "lost" | "stopped";

type ModelCall = Readonly<{
  callId: string;
  input: unknown;
  toolName: string;
}>;

type BegunCall = Readonly<{
  call: ModelCall;
  descriptor: AgentToolDescriptor;
  toolCallId: string;
}>;

type StepEnd =
  | Readonly<{ kind: "continue" }>
  | Readonly<{ kind: "done"; outcome: AgentTurnOutcome }>;

const aborted = Symbol("aborted");
const encoder = new TextEncoder();
const lostOutcome: AgentTurnOutcome = Object.freeze({ status: "interrupted" });
const stoppedOutcome: AgentTurnOutcome = Object.freeze({ status: "cancelled" });

const unstorableCharacters =
  /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/gu;

/** The text Postgres can keep, cut to the length one step may hold. */
function storableText(value: string): string {
  const cleaned = value.replace(unstorableCharacters, "�");
  const characters = Array.from(cleaned);
  const maximum = agentConversationLimits.messageTextMaximumCharacters;
  return characters.length <= maximum
    ? cleaned
    : characters.slice(0, maximum).join("");
}

function tokenCount(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(
    Math.trunc(value),
    agentConversationLimits.tokensPerStepMaximum,
  );
}

function jsonValue(value: unknown): AgentJsonValue {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? null : (JSON.parse(text) as AgentJsonValue);
  } catch {
    return null;
  }
}

function withinBytes(value: AgentJsonValue | null, maximum: number): boolean {
  return (
    value === null || encoder.encode(JSON.stringify(value)).length <= maximum
  );
}

/** The call's input as the door stores it; anything else is stored as empty. */
function boundedInput(input: unknown): AgentJsonObject {
  const value = jsonValue(input);
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    withinBytes(value, agentConversationLimits.toolInputJsonMaximumBytes)
    ? (value as AgentJsonObject)
    : {};
}

function unavailableExecution(reason: string): AgentToolExecution {
  const result = { reason, retryable: false, status: "unavailable" } as const;
  return {
    diagnostic: null,
    modelJson: result,
    outcomeReason: reason,
    resultJson: result,
    status: "unavailable",
    subjectPersonIds: [],
  };
}

function isReadTier(descriptor: AgentToolDescriptor): boolean {
  return descriptor.tier === "read" || descriptor.tier === "ai_work";
}

/**
 * Runs the tasks with at most `limit` in flight. A rejecting task rejects the
 * run, and the caller's catch then closes the turn.
 */
async function runLimited(
  tasks: readonly (() => Promise<void>)[],
  limit: number,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const task = tasks[next];
      next += 1;
      if (task !== undefined) await task();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker),
  );
}

/**
 * Runs one agent turn that the request door has already started. It never
 * rejects: every failure becomes a closed outcome. It reads the history once,
 * then takes up to eight model steps and saves each under the turn's runner
 * fence. It stops writing the moment the fence is lost, so a Stop, an expired
 * lease or a revoked Member ends the turn without a stale write.
 */
export async function runAgentTurn(
  deps: AgentTurnRunnerDependencies,
  start: AgentTurnStart,
): Promise<AgentTurnReport> {
  const limits = agentTurnRuntimeLimits;
  const startedAt = deps.clock.nowMs();
  const fence = Object.freeze({
    ...start.actor,
    runnerToken: start.runnerToken,
    turnId: start.turnId,
  });
  const abort = new AbortController();
  const abortSignal = new Promise<typeof aborted>((resolve) => {
    if (abort.signal.aborted) resolve(aborted);
    else
      abort.signal.addEventListener("abort", () => resolve(aborted), {
        once: true,
      });
  });
  let halt: Halt | null = null;
  let steps = 0;
  let toolCalls = 0;
  let errorCode: AgentTurnErrorCode | null = null;
  let messages: readonly AgentModelMessage[] = [];
  let focus: AgentTurnFocus = { companyId: null, roleId: null };
  let limitHit = false;

  const elapsedMs = () => deps.clock.nowMs() - startedAt;
  const emit = (action: () => void) => {
    try {
      action();
    } catch {
      // The reader may be gone; the turn is saved regardless.
    }
  };
  const markHalt = (reason: Halt) => {
    if (halt === null) {
      halt = reason;
      abort.abort();
    }
  };

  // Read through a function: the flag is set from timers and nested steps, which
  // control-flow analysis does not follow.
  const haltedBy = (): Halt | null => halt;

  const pollControl = async (): Promise<void> => {
    if (elapsedMs() >= limits.softDeadlineMs) markHalt("deadline");
    if (haltedBy() !== null) return;
    try {
      const control = await loadAgentTurnControl(deps.doors, fence);
      if (control.outcome === "running") return;
      markHalt(control.outcome === "stopped" ? "stopped" : "lost");
    } catch {
      // A failed read says nothing about the fence; the next write decides.
    }
  };

  const haltOutcome = (): AgentTurnOutcome | null => {
    const reason = haltedBy();
    if (reason === "stopped") return stoppedOutcome;
    if (reason === "lost") return lostOutcome;
    return null;
  };

  /** A write came back stale: find out whether the Member stopped the turn. */
  const resolveLost = async (): Promise<AgentTurnOutcome> => {
    await pollControl();
    if (haltedBy() === null) markHalt("lost");
    return haltOutcome() ?? lostOutcome;
  };

  /** A door says the actor or turn is gone: the fence cannot be used again. */
  const lose = (): AgentTurnOutcome => {
    markHalt("lost");
    return lostOutcome;
  };

  const failTurn = async (
    code: AgentTurnErrorCode,
  ): Promise<AgentTurnOutcome> => {
    try {
      const result = await failAgentTurn(deps.doors, {
        ...fence,
        errorCode: code,
      });
      if (result.outcome === "failed") {
        errorCode = code;
        return { errorCode: code, status: "failed" };
      }
      if (result.outcome === "stale") return await resolveLost();
    } catch {
      // The lease expires and the next request marks the turn interrupted.
    }
    return lostOutcome;
  };

  const done = (outcome: AgentTurnOutcome): StepEnd => ({
    kind: "done",
    outcome,
  });

  let ticking = false;
  const timer = setInterval(() => {
    if (ticking) return;
    ticking = true;
    void pollControl().finally(() => {
      ticking = false;
    });
  }, limits.stopCheckIntervalMs);

  const finish = (outcome: AgentTurnOutcome): AgentTurnReport => {
    clearInterval(timer);
    emit(() => deps.sink.finished(outcome));
    return Object.freeze({
      elapsedMs: elapsedMs(),
      errorCode,
      outcome: outcome.status,
      steps,
      toolCalls,
    });
  };

  const executeWithTimeout = (item: BegunCall): Promise<AgentToolExecution> =>
    new Promise((resolve) => {
      const timeout = setTimeout(
        () => resolve(unavailableExecution("tool_timeout")),
        limits.toolTimeoutMs,
      );
      const settleWith = (execution: AgentToolExecution) => {
        clearTimeout(timeout);
        resolve(execution);
      };
      try {
        deps.toolbox
          .execute({
            fence: {
              runnerToken: start.runnerToken,
              toolCallId: item.toolCallId,
              turnId: start.turnId,
            },
            focus,
            input: item.call.input,
            toolName: item.descriptor.name,
          })
          .then(settleWith, () =>
            settleWith(unavailableExecution("tool_failed")),
          );
      } catch {
        settleWith(unavailableExecution("tool_failed"));
      }
    });

  const runTools = async (
    stepText: string,
    providerState: AgentJsonValue | null,
    calls: readonly ModelCall[],
    byName: ReadonlyMap<string, AgentToolDescriptor>,
  ): Promise<StepEnd> => {
    const capacity = Math.max(0, limits.toolCallsPerTurn - toolCalls);
    const accepted = calls.slice(0, capacity);
    if (accepted.length < calls.length) limitHit = true;

    const begun: BegunCall[] = [];
    for (const call of accepted) {
      const descriptor = byName.get(call.toolName);
      if (descriptor === undefined)
        return done(await failTurn("model_output_invalid"));
      const toolCallId = deps.newId();
      const result = await beginAgentToolCall(deps.doors, {
        ...fence,
        inputJson: boundedInput(call.input),
        personalData: descriptor.personalData,
        providerCallId: call.callId,
        tier: descriptor.tier,
        toolCallId,
        toolName: descriptor.name,
        toolVersion: descriptor.version,
      });
      if (result.outcome === "begun" || result.outcome === "replayed") {
        toolCalls += 1;
        begun.push({ call, descriptor, toolCallId });
        emit(() =>
          deps.sink.toolStarted({
            resultKind: descriptor.resultKind,
            toolCallId,
            toolName: descriptor.name,
          }),
        );
      } else if (result.outcome === "limit_reached") {
        limitHit = true;
      } else if (result.outcome === "stale") {
        return done(await resolveLost());
      } else if (
        result.outcome === "actor_forbidden" ||
        result.outcome === "not_found"
      ) {
        return done(lose());
      } else {
        return done(await failTurn("model_output_invalid"));
      }
    }

    const outputs = new Map<string, AgentJsonValue>();
    let fatal: AgentTurnOutcome | null = null;

    const settleOne = async (item: BegunCall, execution: AgentToolExecution) =>
      settleAgentToolCall(deps.doors, {
        ...fence,
        modelResultJson: execution.modelJson,
        outcomeReason: execution.outcomeReason,
        resultJson: execution.resultJson,
        resultKind: item.descriptor.resultKind,
        status: execution.status,
        subjectPersonIds: execution.subjectPersonIds,
        toolCallId: item.toolCallId,
      });

    const execute = async (item: BegunCall): Promise<void> => {
      if (haltedBy() !== null || fatal !== null) return;
      await pollControl();
      if (haltedBy() !== null) return;
      let execution = await executeWithTimeout(item);
      let settled = await settleOne(item, execution);
      if (settled.outcome === "invalid_request") {
        // A result the door cannot keep still has to leave the call settled.
        execution = unavailableExecution("tool_result_unstorable");
        settled = await settleOne(item, execution);
      }
      if (settled.outcome === "stale") {
        fatal ??= await resolveLost();
      } else if (
        settled.outcome === "actor_forbidden" ||
        settled.outcome === "not_found"
      ) {
        fatal ??= lose();
      } else if (settled.outcome === "invalid_request") {
        fatal ??= await failTurn("model_output_invalid");
      } else {
        // The call is saved; the next step sees the focus it moved to.
        if (execution.focus != null) focus = execution.focus;
        outputs.set(item.toolCallId, untrustedToolResult(execution.modelJson));
        const result = execution.resultJson;
        emit(() =>
          deps.sink.toolSettled({
            resultKind: item.descriptor.resultKind,
            result,
            toolCallId: item.toolCallId,
            toolName: item.descriptor.name,
          }),
        );
      }
    };

    // Reads run side by side; any other tier runs alone, in the model's order.
    let index = 0;
    while (index < begun.length && haltedBy() === null && fatal === null) {
      const item = begun[index];
      if (item === undefined) break;
      if (isReadTier(item.descriptor)) {
        const run: BegunCall[] = [];
        for (
          let candidate = begun[index];
          candidate !== undefined && isReadTier(candidate.descriptor);
          candidate = begun[index]
        ) {
          run.push(candidate);
          index += 1;
        }
        await runLimited(
          run.map((entry) => () => execute(entry)),
          limits.parallelReadTools,
        );
      } else {
        index += 1;
        await execute(item);
      }
    }

    if (fatal !== null) return done(fatal);
    const stopped = haltOutcome();
    if (stopped !== null) return done(stopped);
    if (haltedBy() === "deadline")
      return done(await failTurn("turn_deadline_exceeded"));

    const modelCalls: AgentModelToolCall[] = calls.map((call) => ({
      callId: call.callId,
      input: jsonValue(call.input) ?? {},
      toolName: call.toolName,
    }));
    const results: AgentModelToolResult[] = calls.map((call) => {
      const match = begun.find((entry) => entry.call === call);
      const output =
        match === undefined
          ? untrustedToolResult({
              code: "limit_reached",
              reason: "tool_call_limit",
              status: "refused",
            })
          : outputs.get(match.toolCallId);
      return {
        callId: call.callId,
        output:
          output ??
          untrustedToolResult({
            reason: "tool_failed",
            retryable: false,
            status: "unavailable",
          }),
        toolName: call.toolName,
      };
    });
    messages = [
      ...messages,
      {
        providerState,
        role: "assistant",
        text: stepText,
        toolCalls: modelCalls,
      },
      { results, role: "tool" },
    ];
    return { kind: "continue" };
  };

  const runStep = async (
    stepIndex: number,
    forceFinal: boolean,
  ): Promise<StepEnd> => {
    emit(() => deps.sink.stepStarted(stepIndex));
    const offered = deps.toolbox.offered(focus);
    const byName = new Map(offered.map((tool) => [tool.name, tool]));
    let text = "";
    let savedText = "";
    let lastCheckpoint = deps.clock.nowMs();
    const calls: ModelCall[] = [];
    let finished: Extract<AgentModelEvent, { type: "finish" }> | null = null;
    let failure: Extract<AgentModelEvent, { type: "failed" }> | null = null;

    const checkpoint = async (): Promise<void> => {
      savedText = text;
      lastCheckpoint = deps.clock.nowMs();
      const result = await recordAgentTurnStep(deps.doors, {
        ...fence,
        assistantText: storableText(text),
        // Only a final write adds cost, so a checkpoint carries none.
        cost: { status: "unknown" },
        displayJson: null,
        final: false,
        inputTokens: 0,
        outputTokens: 0,
        providerStateJson: null,
        stepIndex,
      });
      if (result.outcome === "stale") await resolveLost();
      else if (
        result.outcome === "actor_forbidden" ||
        result.outcome === "not_found"
      )
        lose();
    };

    const iterator = deps.model
      .streamStep({
        instructions: start.prompt.template,
        messages,
        model: start.prompt.model,
        reasoningEffort: start.prompt.reasoningEffort,
        signal: abort.signal,
        toolChoice: forceFinal ? "none" : "auto",
        tools: offered.map(({ description, name, parameters }) => ({
          description,
          name,
          parameters,
        })),
      })
      [Symbol.asyncIterator]();
    try {
      while (haltedBy() === null) {
        // The race keeps a Stop prompt even when an adapter is slow to notice
        // the signal.
        const next = await Promise.race([iterator.next(), abortSignal]);
        if (next === aborted || next.done === true) break;
        const event = next.value;
        if (event.type === "text_delta") {
          text += event.text;
          emit(() => deps.sink.textDelta(stepIndex, event.text));
          if (
            text !== savedText &&
            deps.clock.nowMs() - lastCheckpoint >= limits.stopCheckIntervalMs
          )
            await checkpoint();
        } else if (event.type === "tool_call") {
          calls.push(event);
        } else if (event.type === "finish") {
          finished = event;
        } else {
          failure = event;
          break;
        }
      }
    } catch {
      failure = {
        errorCode: "provider_unknown_failure",
        retryable: false,
        type: "failed",
      };
    } finally {
      void Promise.resolve(iterator.return?.()).catch(() => undefined);
    }

    const lostFence = haltOutcome();
    if (lostFence !== null) return done(lostFence);
    const deadlineHit = haltedBy() === "deadline";
    if (deadlineHit || failure !== null || finished === null) {
      if (text !== savedText) {
        try {
          await checkpoint();
        } catch {
          // The partial text is a courtesy; the failure below is what counts.
        }
        const afterCheckpoint = haltOutcome();
        if (afterCheckpoint !== null) return done(afterCheckpoint);
      }
      return done(
        await failTurn(
          deadlineHit
            ? "turn_deadline_exceeded"
            : (failure?.errorCode ?? "provider_unknown_failure"),
        ),
      );
    }

    const storedText = storableText(text);
    const providerState = withinBytes(
      finished.providerState,
      agentConversationLimits.providerStateJsonMaximumBytes,
    )
      ? finished.providerState
      : null;
    const recorded = await recordAgentTurnStep(deps.doors, {
      ...fence,
      assistantText: storedText,
      cost: priceOpenAiRun(start.prompt.model, finished.usage, {
        now: () => new Date(deps.clock.nowMs()),
      }),
      displayJson: null,
      final: true,
      inputTokens: tokenCount(finished.usage?.inputTokens ?? 0),
      outputTokens: tokenCount(finished.usage?.outputTokens ?? 0),
      providerStateJson: providerState,
      stepIndex,
    });
    if (recorded.outcome === "stale") return done(await resolveLost());
    if (
      recorded.outcome === "actor_forbidden" ||
      recorded.outcome === "not_found"
    )
      return done(lose());
    if (recorded.outcome !== "recorded")
      return done(await failTurn("model_output_invalid"));
    steps += 1;
    emit(() => deps.sink.stepFinished(stepIndex));

    if (calls.length === 0) {
      if (storedText.trim() === "")
        return done(await failTurn("model_output_invalid"));
      const completed = await completeAgentTurn(deps.doors, fence);
      if (completed.outcome === "completed")
        return done({ status: "succeeded" });
      if (completed.outcome === "stale") return done(await resolveLost());
      if (
        completed.outcome === "actor_forbidden" ||
        completed.outcome === "not_found"
      )
        return done(lose());
      return done(await failTurn("provider_unknown_failure"));
    }

    if (forceFinal) return done(await failTurn("model_output_invalid"));
    const seen = new Set<string>();
    for (const call of calls) {
      if (!byName.has(call.toolName) || seen.has(call.callId))
        return done(await failTurn("model_output_invalid"));
      seen.add(call.callId);
    }
    return runTools(storedText, providerState, calls, byName);
  };

  try {
    const loaded = await loadAgentTurnContext(deps.doors, {
      ...fence,
      fullTurns: agentContextLimits.fullTurns,
      maxTurns: agentContextLimits.maximumTurns,
    });
    if (loaded.outcome !== "loaded")
      return finish(
        loaded.outcome === "stopped" ? stoppedOutcome : lostOutcome,
      );
    const { context } = loaded;
    // Offered now, not by catalogue tier: a read tool that is not offered this
    // turn would be a hint the model cannot follow.
    const reloadableTools = new Set(
      deps.toolbox
        .offered({
          companyId: context.conversation.companyId,
          roleId: context.conversation.roleId,
        })
        .filter((tool) => tool.tier === "read")
        .map((tool) => tool.name),
    );
    const input = buildAgentTurnInput(context, {
      budgetTokens: agentContextLimits.budgetTokens,
      fullTurns: agentContextLimits.fullTurns,
      minimumTurns: agentContextLimits.minimumTurns,
      openGates: deps.toolbox.openGates,
      reloadableTools,
      today: new Date(deps.clock.nowMs()),
    });
    if (!input.ok) return finish(await failTurn(input.error.code));
    messages = input.messages;
    focus = {
      companyId: context.conversation.companyId,
      roleId: context.conversation.roleId,
    };

    for (let stepIndex = 0; stepIndex < limits.steps; stepIndex += 1) {
      await pollControl();
      const lostFence = haltOutcome();
      if (lostFence !== null) return finish(lostFence);
      if (haltedBy() === "deadline")
        return finish(await failTurn("turn_deadline_exceeded"));

      const forceFinal =
        stepIndex === limits.steps - 1 ||
        limits.softDeadlineMs - elapsedMs() < limits.forcedFinalRemainingMs ||
        toolCalls >= limits.toolCallsPerTurn ||
        limitHit;
      const end = await runStep(stepIndex, forceFinal);
      if (end.kind === "done") return finish(end.outcome);
    }
    // The last step is always the forced final, which never continues.
    return finish(await failTurn("model_output_invalid"));
  } catch {
    // What reaches here is a door or the database failing, not the provider
    // (a provider failure is classified inside the step), so it is recorded as
    // the turn's infrastructure being unavailable.
    return finish(await failTurn("configuration_unavailable"));
  }
}
