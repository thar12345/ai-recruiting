import type {
  AgentJsonValue,
  AgentTurnContext,
  AgentTurnContextHistoryTurn,
  AgentTurnContextMessage,
  AgentTurnContextToolCall,
} from "./agent-conversation.ts";
import type {
  AgentModelMessage,
  AgentModelToolCall,
  AgentModelToolResult,
} from "./agent-model-port.ts";

/**
 * What the model sees for one turn, built from the fenced context read. Pure:
 * the same context and options give the same messages. Everything that is not
 * the prompt or the Member's own words reaches the model wrapped as untrusted
 * data, so a tool result or a Company name cannot pass for an instruction.
 */
export const agentContextLimits = Object.freeze({
  /** Rough budget for the replayed history, estimated as characters over four. */
  budgetTokens: 48_000,
  /** Earlier turns replayed in full while the budget allows. */
  fullTurns: 6,
  /** Earlier turns read in all; older ones are replayed as short stubs. */
  maximumTurns: 20,
  /** The fewest full turns the window shrinks to before giving up. */
  minimumTurns: 2,
});

export type BuildAgentTurnInputOptions = Readonly<{
  budgetTokens: number;
  fullTurns: number;
  minimumTurns: number;
  /** Gates that are open for this request. */
  openGates: readonly string[];
  /**
   * The tools the model may be told to call again to reload a stubbed result:
   * the read tools offered this turn. A stub of any other tool carries no hint,
   * so an older write or spend call is never an invitation to repeat it.
   */
  reloadableTools: ReadonlySet<string>;
  /** Today, for the context header. */
  today: Date;
}>;

export type BuildAgentTurnInputResult =
  | Readonly<{
      /** Full turns kept after any shrinking. */
      fullTurns: number;
      messages: readonly AgentModelMessage[];
      ok: true;
    }>
  | Readonly<{ error: Readonly<{ code: "context_too_large" }>; ok: false }>;

const stoppedMarker = "[The Member stopped this answer here.]";

/** The only way a tool result is shown to the model, live or replayed. */
export function untrustedToolResult(model: AgentJsonValue): AgentJsonValue {
  return { untrustedToolResult: model };
}

function boundedLine(value: string | null, maximum: number): string | null {
  if (value === null) return null;
  const characters = Array.from(value);
  return characters.length <= maximum
    ? value
    : characters.slice(0, maximum).join("");
}

function header(
  context: AgentTurnContext,
  options: BuildAgentTurnInputOptions,
): AgentModelMessage {
  const { conversation, member } = context;
  return {
    role: "user",
    text: JSON.stringify({
      untrustedContext: {
        date: options.today.toISOString().slice(0, 10),
        focus: {
          companyId: conversation.companyId,
          companyName: boundedLine(conversation.companyName, 120),
          roleId: conversation.roleId,
          roleTitle: boundedLine(conversation.roleTitle, 120),
        },
        member: { displayName: boundedLine(member.displayName, 80) },
        openGates: [...options.openGates],
      },
    }),
  };
}

/**
 * What settled while the Member was away, as the database wrote it down: one
 * wrapped message just before the Member's words, so the history before it stays
 * the same prefix from turn to turn. Nothing is sent when nothing settled.
 */
function systemNotes(context: AgentTurnContext): readonly AgentModelMessage[] {
  if (context.systemNotes.length === 0) return [];
  return [
    {
      role: "user",
      text: JSON.stringify({
        untrustedContext: {
          systemNotes: context.systemNotes.map((note) => note.text),
        },
      }),
    },
  ];
}

type StepGroup = {
  readonly calls: AgentTurnContextToolCall[];
  readonly message: AgentTurnContextMessage | null;
};

/** A step message opens a group; the tool calls after it belong to it. */
function groupSteps(
  items: AgentTurnContextHistoryTurn["items"],
): readonly StepGroup[] {
  const groups: StepGroup[] = [];
  for (const item of items) {
    if (item.kind === "message") {
      groups.push({ calls: [], message: item });
    } else {
      const last = groups.at(-1);
      if (last === undefined) groups.push({ calls: [item], message: null });
      else last.calls.push(item);
    }
  }
  return groups;
}

function replayedInput(call: AgentTurnContextToolCall): AgentJsonValue {
  return call.input ?? {};
}

/** The model projection a settled call showed, or why none can be replayed. */
function replayedOutput(call: AgentTurnContextToolCall): AgentJsonValue {
  if (call.modelResult !== null) return untrustedToolResult(call.modelResult);
  if (call.status === "ok" || call.status === "proposed") {
    return untrustedToolResult({ status: "redacted" });
  }
  return untrustedToolResult({
    reason: call.outcomeReason,
    status: call.status,
  });
}

function fullTurnMessages(
  turn: AgentTurnContextHistoryTurn,
): readonly AgentModelMessage[] {
  const messages: AgentModelMessage[] = [
    { role: "user", text: turn.memberText },
  ];
  if (turn.status === "succeeded") {
    for (const group of groupSteps(turn.items)) {
      const toolCalls: AgentModelToolCall[] = group.calls.map((call) => ({
        callId: call.providerCallId,
        input: replayedInput(call),
        toolName: call.toolName,
      }));
      // Encrypted reasoning is replayed only inside the turn that produced it:
      // an earlier turn keeps its text, calls and projections, never its state.
      messages.push({
        providerState: null,
        role: "assistant",
        text: group.message?.text ?? "",
        toolCalls,
      });
      if (group.calls.length > 0) {
        const results: AgentModelToolResult[] = group.calls.map((call) => ({
          callId: call.providerCallId,
          output: replayedOutput(call),
          toolName: call.toolName,
        }));
        messages.push({ results, role: "tool" });
      }
    }
    return messages;
  }
  if (turn.status === "cancelled") {
    const partial = assistantTexts(turn).join("\n\n");
    messages.push({
      providerState: null,
      role: "assistant",
      text: partial === "" ? stoppedMarker : `${partial}\n${stoppedMarker}`,
      toolCalls: [],
    });
  }
  return messages;
}

function assistantTexts(turn: AgentTurnContextHistoryTurn): string[] {
  return turn.items
    .filter(
      (item): item is AgentTurnContextMessage =>
        item.kind === "message" && item.text !== "",
    )
    .map((item) => item.text);
}

function stubLine(
  call: AgentTurnContextToolCall,
  reloadableTools: ReadonlySet<string>,
): string {
  const outcome = `${call.toolName} → ${call.resultKind ?? call.status}`;
  return reloadableTools.has(call.toolName)
    ? `[earlier: ${outcome}; call ${call.toolName} to reload]`
    : `[earlier: ${outcome}]`;
}

/** An older turn: the words, the answer text and one stub per tool call. */
function stubTurnMessages(
  turn: AgentTurnContextHistoryTurn,
  reloadableTools: ReadonlySet<string>,
): readonly AgentModelMessage[] {
  const messages: AgentModelMessage[] = [
    { role: "user", text: turn.memberText },
  ];
  if (turn.status === "failed" || turn.status === "interrupted") {
    return messages;
  }
  const stubs =
    turn.status === "succeeded"
      ? turn.items
          .filter(
            (item): item is AgentTurnContextToolCall =>
              item.kind === "tool_call",
          )
          .map((call) => stubLine(call, reloadableTools))
      : [];
  const lines = [
    ...assistantTexts(turn),
    ...stubs,
    ...(turn.status === "cancelled" ? [stoppedMarker] : []),
  ];
  if (lines.length > 0) {
    messages.push({
      providerState: null,
      role: "assistant",
      text: lines.join("\n"),
      toolCalls: [],
    });
  }
  return messages;
}

function estimatedTokens(messages: readonly AgentModelMessage[]): number {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

/**
 * Header, then the history oldest first, then what settled meanwhile, then the
 * Member's current words. The
 * newest `fullTurns` earlier turns replay in full, older ones as stubs. Over
 * budget, the oldest stubs go first, then the oldest full turns, down to
 * `minimumTurns`; past that the turn cannot run.
 */
export function buildAgentTurnInput(
  context: AgentTurnContext,
  options: BuildAgentTurnInputOptions,
): BuildAgentTurnInputResult {
  const newestFirst = [...context.history].sort(
    (left, right) => right.sequence - left.sequence,
  );
  const full = newestFirst.filter((turn) => turn.full);
  const stubs = newestFirst.filter((turn) => !turn.full);
  const assemble = (
    fullCount: number,
    stubCount: number,
  ): readonly AgentModelMessage[] => {
    const kept = [
      ...stubs.slice(0, stubCount).map((turn) => ({ stub: true, turn })),
      ...full.slice(0, fullCount).map((turn) => ({ stub: false, turn })),
    ].sort((left, right) => left.turn.sequence - right.turn.sequence);
    return [
      header(context, options),
      ...kept.flatMap(({ stub, turn }) =>
        stub
          ? stubTurnMessages(turn, options.reloadableTools)
          : fullTurnMessages(turn),
      ),
      ...systemNotes(context),
      { role: "user", text: context.turn.memberText },
    ];
  };

  const startFull = Math.min(options.fullTurns, full.length);
  for (let stubCount = stubs.length; stubCount >= 0; stubCount -= 1) {
    const messages = assemble(startFull, stubCount);
    if (estimatedTokens(messages) <= options.budgetTokens)
      return Object.freeze({ fullTurns: startFull, messages, ok: true });
  }
  for (
    let fullCount = startFull - 1;
    fullCount >= Math.min(options.minimumTurns, startFull);
    fullCount -= 1
  ) {
    const messages = assemble(fullCount, 0);
    if (estimatedTokens(messages) <= options.budgetTokens)
      return Object.freeze({ fullTurns: fullCount, messages, ok: true });
  }
  return Object.freeze({
    error: Object.freeze({ code: "context_too_large" as const }),
    ok: false as const,
  });
}
