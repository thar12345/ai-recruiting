import type { ModelUsage } from "@provena/domain";

import type {
  AgentConversationActor,
  AgentJsonValue,
  AgentToolCallSettledStatus,
  AgentToolPersonalData,
  AgentToolTier,
  AgentTurnErrorCode,
} from "./agent-conversation.ts";

/**
 * Ports of the streaming agent turn: the model, the tool box and the sink the
 * runner writes the live turn to. The runner (`agent-turn-runner.ts`) owns every
 * rule and imports no SDK; the adapters in `@provena/integrations`,
 * `@provena/agent-tools` and the web app implement these.
 */
export const agentTurnRuntimeLimits = Object.freeze({
  /** Calls in flight at once for read and AI tools. */
  parallelReadTools: 4,
  /** Steps a turn may take; the last one is always the forced final. */
  steps: 8,
  /** Below this remaining time the next step is the forced final. */
  forcedFinalRemainingMs: 45_000,
  /** The turn is failed once it has run this long. */
  softDeadlineMs: 240_000,
  /** Cadence of the stop check and of the streaming text checkpoint. */
  stopCheckIntervalMs: 1_500,
  /** One tool call may take this long before it is settled unavailable. */
  toolTimeoutMs: 30_000,
  toolCallsPerTurn: 16,
});

export type AgentModelToolSpec = Readonly<{
  description: string;
  name: string;
  /** A JSON Schema object for the tool's input. */
  parameters: Readonly<Record<string, unknown>>;
}>;

export type AgentModelToolCall = Readonly<{
  /** The provider's id for the call; it comes back with the result. */
  callId: string;
  input: AgentJsonValue;
  toolName: string;
}>;

export type AgentModelToolResult = Readonly<{
  callId: string;
  /** Always the wrapped, untrusted projection, never the full result. */
  output: AgentJsonValue;
  toolName: string;
}>;

/** What the runner replays to the model, in the order it happened. */
export type AgentModelMessage =
  | Readonly<{ role: "user"; text: string }>
  | Readonly<{
      role: "assistant";
      /** What the adapter returned for this step, replayed verbatim. */
      providerState: AgentJsonValue | null;
      text: string;
      toolCalls: readonly AgentModelToolCall[];
    }>
  | Readonly<{ results: readonly AgentModelToolResult[]; role: "tool" }>;

export type AgentModelStepRequest = Readonly<{
  /** The prompt template. */
  instructions: string;
  messages: readonly AgentModelMessage[];
  model: string;
  reasoningEffort: string | null;
  signal: AbortSignal;
  /** `none` is the forced final step: the model must answer in text. */
  toolChoice: "auto" | "none";
  tools: readonly AgentModelToolSpec[];
}>;

export type AgentModelEvent =
  | Readonly<{ text: string; type: "text_delta" }>
  | Readonly<{
      callId: string;
      /** Parsed JSON as the model sent it; not yet checked against the tool. */
      input: unknown;
      toolName: string;
      type: "tool_call";
    }>
  | Readonly<{
      providerState: AgentJsonValue | null;
      type: "finish";
      /** What the provider reported for the step; null when it reported none.
       * The runner prices it, never the adapter. */
      usage: ModelUsage | null;
    }>
  /** The step cannot continue. `errorCode` is the closed cause, never a message. */
  | Readonly<{
      errorCode: AgentTurnErrorCode;
      retryable: boolean;
      type: "failed";
    }>;

/**
 * One model step. The adapter never executes a tool and never throws for a
 * provider failure: it ends the iteration with `failed` instead. It must honour
 * the signal promptly.
 */
export interface AgentModelPort {
  readonly streamStep: (
    request: AgentModelStepRequest,
  ) => AsyncIterable<AgentModelEvent>;
}

export type AgentTurnFocus = Readonly<{
  companyId: string | null;
  roleId: string | null;
}>;

export type AgentToolDescriptor = AgentModelToolSpec &
  Readonly<{
    personalData: AgentToolPersonalData;
    /** The result kind the screen renders, known before the call runs. */
    resultKind: string;
    tier: AgentToolTier;
    version: number;
  }>;

/**
 * The write fence of a turn. It reaches the tool box so a host can bind
 * commands to the turn; the token itself never reaches tool code.
 */
export type AgentToolFence = Readonly<{
  runnerToken: string;
  toolCallId: string;
  turnId: string;
}>;

export type AgentToolCallRequest = Readonly<{
  fence: AgentToolFence;
  focus: AgentTurnFocus;
  /** The model's input, unchecked; the tool validates it. */
  input: unknown;
  toolName: string;
}>;

export type AgentToolExecution = Readonly<{
  /** Only an error class name; never a message. */
  diagnostic: Readonly<{ errorClass: string }> | null;
  /**
   * The focus the conversation moves to, from an `ok` result of a tool that
   * changes it. The runner applies it once the call has settled.
   */
  focus?: AgentTurnFocus | null;
  /** The projection the model sees, already wrapped as untrusted data. */
  modelJson: AgentJsonValue;
  /** A lowercase token for a refused, unavailable or conflicting result. */
  outcomeReason: string | null;
  /** The full result envelope the screen renders. */
  resultJson: AgentJsonValue;
  status: AgentToolCallSettledStatus;
  /** People the result concerns, lowercased and deduplicated. */
  subjectPersonIds: readonly string[];
}>;

export interface AgentTurnToolbox {
  /** Gates that are open for this request, listed in the context header. */
  readonly openGates: readonly string[];
  readonly execute: (call: AgentToolCallRequest) => Promise<AgentToolExecution>;
  readonly offered: (focus: AgentTurnFocus) => readonly AgentToolDescriptor[];
}

export type AgentTurnOutcome =
  | Readonly<{ status: "succeeded" }>
  | Readonly<{ errorCode: AgentTurnErrorCode; status: "failed" }>
  /** The Member stopped the turn. */
  | Readonly<{ status: "cancelled" }>
  /** The turn's lease ended or the fence was lost; the next request marks it. */
  | Readonly<{ status: "interrupted" }>;

/**
 * Where the live turn goes. Every method is best effort: a sink that throws or
 * has lost its reader never stops the turn, which finishes and is saved.
 */
export interface AgentTurnSink {
  readonly finished: (outcome: AgentTurnOutcome) => void;
  readonly stepFinished: (stepIndex: number) => void;
  readonly stepStarted: (stepIndex: number) => void;
  readonly textDelta: (stepIndex: number, text: string) => void;
  readonly toolSettled: (
    call: Readonly<{
      resultKind: string;
      /** The full result envelope. */
      result: AgentJsonValue;
      toolCallId: string;
      toolName: string;
    }>,
  ) => void;
  readonly toolStarted: (
    call: Readonly<{
      resultKind: string;
      toolCallId: string;
      toolName: string;
    }>,
  ) => void;
}

export type AgentTurnClock = Readonly<{ nowMs: () => number }>;

export type AgentTurnReport = Readonly<{
  elapsedMs: number;
  /** The closed cause when the turn failed. */
  errorCode: AgentTurnErrorCode | null;
  outcome: AgentTurnOutcome["status"];
  steps: number;
  toolCalls: number;
}>;

export type AgentTurnStart = Readonly<{
  actor: AgentConversationActor;
  conversationId: string;
  correlationId: string;
  prompt: Readonly<{
    model: string;
    reasoningEffort: string | null;
    template: string;
  }>;
  runnerToken: string;
  turnId: string;
}>;
