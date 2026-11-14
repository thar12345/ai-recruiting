import type {
  AgentJsonValue,
  AgentModelEvent,
  AgentModelMessage,
  AgentModelPort,
  AgentModelStepRequest,
  AgentModelToolSpec,
  AgentTurnErrorCode,
} from "@provena/application";
import type { ModelUsage } from "@provena/domain";

import { syntheticModelUsage } from "./model-usage.ts";

export type FakeAgentToolCall = Readonly<{
  /** The provider's call id; one is made up when omitted. */
  callId?: string;
  input?: unknown;
  toolName: string;
}>;

/** One scripted model step. */
export type FakeAgentStep = Readonly<{
  /** Pause between events, honouring the abort signal. */
  chunkDelayMs?: number;
  /** The step ends with this failure instead of a finish. */
  fail?: Readonly<{ errorCode: AgentTurnErrorCode; retryable?: boolean }>;
  providerState?: AgentJsonValue | null;
  /** Wait for the abort signal after the events and never finish. */
  stall?: boolean;
  /** Text deltas, in order. */
  text?: readonly string[];
  toolCalls?: readonly FakeAgentToolCall[];
  /** Reported usage; null is a step that reported none. Default 100 and 20. */
  usage?: ModelUsage | null;
}>;

/** What a step was asked, for assertions. */
export type FakeAgentCall = Readonly<{
  instructions: string;
  messages: readonly AgentModelMessage[];
  model: string;
  reasoningEffort: string | null;
  toolChoice: "auto" | "none";
  toolNames: readonly string[];
  /** The tool specs offered, so a test can hash exactly what the model saw. */
  tools: readonly AgentModelToolSpec[];
}>;

function wait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(done, milliseconds);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/**
 * A scripted agent model, so builds and tests never call a provider. Each call
 * to `streamStep` plays the next scripted step; past the end of the script the
 * last step repeats, so "a model that always calls a tool" is one entry. It
 * honours the abort signal the way the real adapter does, ending quietly.
 */
export class FakeAgentModel implements AgentModelPort {
  /** Every step's request, oldest first. */
  readonly calls: FakeAgentCall[] = [];
  /** Milliseconds from the first call to the first abort the model saw. */
  abortedAfterMs: number | null = null;
  readonly #script: readonly FakeAgentStep[];
  #index = 0;
  #startedAt: number | null = null;

  constructor(script: readonly FakeAgentStep[]) {
    this.#script = script;
  }

  streamStep = (
    request: AgentModelStepRequest,
  ): AsyncIterable<AgentModelEvent> => {
    this.#startedAt ??= Date.now();
    this.calls.push(
      Object.freeze({
        instructions: request.instructions,
        messages: request.messages,
        model: request.model,
        reasoningEffort: request.reasoningEffort,
        toolChoice: request.toolChoice,
        toolNames: request.tools.map((tool) => tool.name),
        tools: request.tools,
      }),
    );
    const stepIndex = this.#index;
    this.#index += 1;
    const step = this.#script[Math.min(stepIndex, this.#script.length - 1)];
    return this.#play(step ?? {}, stepIndex, request.signal);
  };

  async *#play(
    step: FakeAgentStep,
    stepIndex: number,
    signal: AbortSignal,
  ): AsyncGenerator<AgentModelEvent> {
    const aborted = () => {
      if (!signal.aborted) return false;
      this.abortedAfterMs ??= Date.now() - (this.#startedAt ?? Date.now());
      return true;
    };
    const pause = async () => {
      if (step.chunkDelayMs !== undefined)
        await wait(step.chunkDelayMs, signal);
    };
    for (const text of step.text ?? []) {
      await pause();
      if (aborted()) return;
      yield { text, type: "text_delta" };
    }
    let callIndex = 0;
    for (const call of step.toolCalls ?? []) {
      await pause();
      if (aborted()) return;
      callIndex += 1;
      yield {
        callId: call.callId ?? `call_${stepIndex}_${callIndex}`,
        input: call.input ?? {},
        toolName: call.toolName,
        type: "tool_call",
      };
    }
    if (step.stall === true) {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    if (aborted()) return;
    if (step.fail !== undefined) {
      yield {
        errorCode: step.fail.errorCode,
        retryable: step.fail.retryable ?? false,
        type: "failed",
      };
      return;
    }
    yield {
      providerState: step.providerState ?? null,
      type: "finish",
      usage:
        step.usage === undefined ? syntheticModelUsage(100, 20) : step.usage,
    };
  }
}
