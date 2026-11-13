import {
  type AgentJsonValue,
  type AgentModelEvent,
  type AgentModelPort,
  type AgentModelStepRequest,
  type AgentToolCallRequest,
  type AgentToolDescriptor,
  type AgentToolExecution,
  type AgentTurnFocus,
  type AgentTurnContext,
  type AgentTurnOutcome,
  type AgentTurnRunnerDependencies,
  type AgentTurnSink,
  type AgentTurnStart,
  type AgentTurnToolbox,
  type BeginAgentToolCallCommand,
  type RecordAgentTurnStepCommand,
  type SettleAgentToolCallCommand,
} from "../src/index.ts";

export const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const start: AgentTurnStart = {
  actor: { actorAuthUserId: id(2), actorMemberId: id(1) },
  conversationId: id(5),
  correlationId: id(6),
  prompt: { model: "model-x", reasoningEffort: "low", template: "PROMPT" },
  runnerToken: id(4),
  turnId: id(3),
};

export function emptyContext(
  overrides: Partial<AgentTurnContext> = {},
): AgentTurnContext {
  return {
    conversation: {
      companyId: null,
      companyName: null,
      id: id(5),
      roleId: null,
      roleTitle: null,
    },
    history: [],
    member: { displayName: "Member" },
    systemNotes: [],
    turn: {
      id: id(3),
      memberText: "Which roles do I have?",
      retryOfTurnId: null,
      sequence: 1,
    },
    ...overrides,
  };
}

type FenceState = "cancelled" | "running" | "stale";

/** An in-memory runner fence that records every write the runner makes. */
export class FakeDoors {
  readonly begins: BeginAgentToolCallCommand[] = [];
  readonly completes: number[] = [];
  readonly fails: string[] = [];
  readonly settles: SettleAgentToolCallCommand[] = [];
  readonly steps: RecordAgentTurnStepCommand[] = [];
  controlReads = 0;
  context: AgentTurnContext = emptyContext();
  /** Overrides an outcome for one door, for refusal paths. */
  override: Partial<Record<keyof FakeDoors["port"], unknown>> = {};
  /** Outcomes a door answers once each, before it behaves normally. */
  queued: Partial<Record<keyof FakeDoors["port"], unknown[]>> = {};
  state: FenceState = "running";
  throwOn: ReadonlySet<string> = new Set();
  private ordinal = 0;

  stop(): void {
    this.state = "cancelled";
  }

  expire(): void {
    this.state = "stale";
  }

  get writes(): number {
    return (
      this.steps.length +
      this.begins.length +
      this.settles.length +
      this.completes.length +
      this.fails.length
    );
  }

  private fenced<T>(name: string, live: () => T, fallback: unknown): T {
    if (this.throwOn.has(name)) throw new Error("door unavailable");
    const next = this.queued[name as keyof FakeDoors["port"]]?.shift();
    if (next !== undefined) return next as T;
    const forced = this.override[name as keyof FakeDoors["port"]];
    if (forced !== undefined) return forced as T;
    return this.state === "running" ? live() : (fallback as T);
  }

  readonly port: AgentTurnRunnerDependencies["doors"] = {
    beginAgentToolCall: async (command) =>
      this.fenced(
        "beginAgentToolCall",
        () => {
          this.begins.push(command);
          this.ordinal += 1;
          return {
            outcome: "begun" as const,
            toolCallId: command.toolCallId,
            toolCallOrdinal: this.ordinal,
            toolCallStatus: "running" as const,
          };
        },
        { outcome: "stale" },
      ),
    completeAgentTurn: async () =>
      this.fenced(
        "completeAgentTurn",
        () => {
          this.completes.push(1);
          return { outcome: "completed" as const };
        },
        { outcome: "stale" },
      ),
    failAgentTurn: async (command) =>
      this.fenced(
        "failAgentTurn",
        () => {
          this.fails.push(command.errorCode);
          this.state = "stale";
          return { outcome: "failed" as const };
        },
        { outcome: "stale" },
      ),
    loadAgentTurnContext: async () => {
      if (this.throwOn.has("loadAgentTurnContext"))
        throw new Error("door unavailable");
      const forced = this.override.loadAgentTurnContext;
      if (forced !== undefined) return forced as never;
      return this.state === "cancelled"
        ? { outcome: "stopped" as const }
        : this.state === "stale"
          ? { outcome: "stale" as const }
          : { context: this.context, outcome: "loaded" as const };
    },
    loadAgentTurnControl: async () => {
      this.controlReads += 1;
      if (this.throwOn.has("loadAgentTurnControl"))
        throw new Error("door unavailable");
      return this.state === "running"
        ? { leaseExpiresAt: new Date(0), outcome: "running" as const }
        : this.state === "cancelled"
          ? { outcome: "stopped" as const }
          : { outcome: "stale" as const };
    },
    recordAgentTurnStep: async (command) =>
      this.fenced(
        "recordAgentTurnStep",
        () => {
          this.steps.push(command);
          this.ordinal += 1;
          return {
            messageId: id(900 + this.steps.length),
            messageOrdinal: this.ordinal,
            outcome: "recorded" as const,
          };
        },
        { outcome: "stale" },
      ),
    settleAgentToolCall: async (command) =>
      this.fenced(
        "settleAgentToolCall",
        () => {
          this.settles.push(command);
          return {
            outcome: "settled" as const,
            toolCallId: command.toolCallId,
            toolCallStatus: command.status,
          };
        },
        { outcome: "stale" },
      ),
  };

  get finalSteps(): RecordAgentTurnStepCommand[] {
    return this.steps.filter((step) => step.final);
  }
}

export type ScriptedStep = Readonly<{
  events: readonly (
    AgentModelEvent | Readonly<{ delayMs: number }> | Readonly<{ throws: true }>
  )[];
}>;

/** Replays scripted steps; waits honour the abort signal like a real adapter. */
export class ScriptedModel implements AgentModelPort {
  abortedAt: number | null = null;
  readonly requests: AgentModelStepRequest[] = [];
  private index = 0;

  constructor(private readonly script: readonly ScriptedStep[]) {}

  streamStep(request: AgentModelStepRequest): AsyncIterable<AgentModelEvent> {
    this.requests.push(request);
    const step =
      this.script[Math.min(this.index, this.script.length - 1)] ??
      ({ events: [] } satisfies ScriptedStep);
    this.index += 1;
    const markAborted = () => {
      this.abortedAt ??= Date.now();
    };
    return (async function* () {
      for (const event of step.events) {
        if (request.signal.aborted) {
          markAborted();
          return;
        }
        if ("delayMs" in event) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, event.delayMs);
            request.signal.addEventListener(
              "abort",
              () => {
                clearTimeout(timer);
                markAborted();
                resolve();
              },
              { once: true },
            );
          });
          continue;
        }
        if ("throws" in event) throw new Error("adapter failure");
        yield event;
      }
    })();
  }
}

export const text = (value: string): AgentModelEvent => ({
  text: value,
  type: "text_delta",
});
export const finish = (
  providerState: AgentJsonValue | null = null,
): AgentModelEvent => ({
  providerState,
  type: "finish",
  usage: {
    cachedInputTokens: 0,
    inputTokens: 100,
    outputTokens: 20,
    reasoningTokens: 0,
    webSearchCalls: 0,
  },
});
export const call = (
  callId: string,
  toolName = "roles_list",
  input: unknown = {},
): AgentModelEvent => ({ callId, input, toolName, type: "tool_call" });

export const rolesList: AgentToolDescriptor = {
  description: "List roles",
  name: "roles_list",
  parameters: { type: "object" },
  personalData: "none",
  resultKind: "role_list",
  tier: "read",
  version: 1,
};

export const okExecution = (
  model: AgentJsonValue = { roles: 2 },
): AgentToolExecution => ({
  diagnostic: null,
  modelJson: model,
  outcomeReason: null,
  resultJson: { data: { roles: [] }, replayed: false, status: "ok" },
  status: "ok",
  subjectPersonIds: [],
});

export class FakeToolbox implements AgentTurnToolbox {
  readonly executed: AgentToolCallRequest[] = [];
  descriptors: readonly AgentToolDescriptor[] = [rolesList];
  handler: (request: AgentToolCallRequest) => Promise<AgentToolExecution> =
    async () => okExecution();
  readonly openGates: readonly string[] = [];

  /** Offers tools by focus, for a tool that changes it. */
  offeredFor:
    ((focus: AgentTurnFocus) => readonly AgentToolDescriptor[]) | null = null;

  offered = (focus: AgentTurnFocus) =>
    this.offeredFor === null ? this.descriptors : this.offeredFor(focus);

  execute = async (request: AgentToolCallRequest) => {
    this.executed.push(request);
    return this.handler(request);
  };
}

export class RecordingSink implements AgentTurnSink {
  readonly events: string[] = [];
  outcome: AgentTurnOutcome | null = null;
  readonly settled: AgentJsonValue[] = [];

  finished = (outcome: AgentTurnOutcome) => {
    this.outcome = outcome;
    this.events.push(`finished:${outcome.status}`);
  };
  stepFinished = (index: number) => {
    this.events.push(`stepFinished:${index}`);
  };
  stepStarted = (index: number) => {
    this.events.push(`stepStarted:${index}`);
  };
  textDelta = (index: number, value: string) => {
    this.events.push(`text:${index}:${value}`);
  };
  toolSettled = (callResult: { result: AgentJsonValue; toolName: string }) => {
    this.settled.push(callResult.result);
    this.events.push(`toolSettled:${callResult.toolName}`);
  };
  toolStarted = (callStart: { toolName: string }) => {
    this.events.push(`toolStarted:${callStart.toolName}`);
  };
}

export function createHarness(script: readonly ScriptedStep[]) {
  const doors = new FakeDoors();
  const model = new ScriptedModel(script);
  const toolbox = new FakeToolbox();
  const sink = new RecordingSink();
  let ids = 0;
  const dependencies: AgentTurnRunnerDependencies = {
    clock: { nowMs: () => Date.now() },
    doors: doors.port,
    model,
    newId: () => id(1000 + (ids += 1)),
    sink,
    toolbox,
  };
  return { dependencies, doors, model, sink, toolbox };
}
