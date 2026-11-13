import type {
  AgentJsonValue,
  AgentTurnOutcome,
  AgentTurnSink,
} from "@provena/application";
import type { UIMessageChunk } from "ai";

/**
 * The live form of one agent turn: the chunks the Chat shell reads. The stream
 * carries text, typed tool calls and the turn's own status as data parts, and
 * nothing a database write depends on, so a reader that has gone changes
 * nothing. Error chunks carry a closed code, never a message.
 *
 * Contract for the readers (PRO-574, PRO-575):
 * - `start` with `messageId` equal to the turn id.
 * - `data-agent-turn`, id = turn id: `{conversationId, turnId, sequence,
 *   status: "running"}`, and the same id again at the end with the outcome and
 *   an `errorCode`.
 * - per step: `start-step`, `text-start`/`text-delta`/`text-end` (id
 *   `<turnId>:<step>`, only when the step wrote text), `finish-step`.
 * - per tool: `data-agent-tool-call`, id = tool call id, `{kind, toolCallId,
 *   state}` with state `{status: "running"}`, then the same id with the full
 *   tool result as state.
 */
export type TurnStreamIdentity = Readonly<{
  conversationId: string;
  sequence: number;
  turnId: string;
}>;

export type TurnStream = Readonly<{
  /** True once the reader has gone; nothing more is queued. */
  closed: () => boolean;
  sink: AgentTurnSink;
  stream: ReadableStream<UIMessageChunk>;
}>;

type TurnStatus = "running" | AgentTurnOutcome["status"];

export function createTurnStream(identity: TurnStreamIdentity): TurnStream {
  let controller: ReadableStreamDefaultController<UIMessageChunk> | null = null;
  let isClosed = false;
  let finished = false;
  let stepOpen = false;
  let textOpenFor: number | null = null;

  const push = (chunk: UIMessageChunk): void => {
    if (isClosed || controller === null) return;
    try {
      controller.enqueue(chunk);
    } catch {
      isClosed = true;
    }
  };
  const textId = (stepIndex: number) => `${identity.turnId}:${stepIndex}`;
  const turnPart = (
    status: TurnStatus,
    errorCode: string | null,
  ): UIMessageChunk => ({
    data: {
      conversationId: identity.conversationId,
      ...(status === "running" ? {} : { errorCode }),
      sequence: identity.sequence,
      status,
      turnId: identity.turnId,
    },
    id: identity.turnId,
    type: "data-agent-turn",
  });
  const closeStep = (): void => {
    if (textOpenFor !== null) {
      push({ id: textId(textOpenFor), type: "text-end" });
      textOpenFor = null;
    }
    if (stepOpen) {
      push({ type: "finish-step" });
      stepOpen = false;
    }
  };

  const stream = new ReadableStream<UIMessageChunk>({
    cancel() {
      isClosed = true;
    },
    start(streamController) {
      controller = streamController;
      push({ messageId: identity.turnId, type: "start" });
      push(turnPart("running", null));
    },
  });

  const sink: AgentTurnSink = {
    finished(outcome) {
      if (finished) return;
      finished = true;
      closeStep();
      push(
        turnPart(
          outcome.status,
          outcome.status === "failed" ? outcome.errorCode : null,
        ),
      );
      if (outcome.status === "failed")
        push({ errorText: outcome.errorCode, type: "error" });
      push({ type: "finish" });
      if (!isClosed) {
        isClosed = true;
        try {
          controller?.close();
        } catch {
          // The reader cancelled first.
        }
      }
    },
    stepFinished() {
      closeStep();
    },
    stepStarted() {
      closeStep();
      stepOpen = true;
      push({ type: "start-step" });
    },
    textDelta(stepIndex, text) {
      if (text === "") return;
      if (textOpenFor !== stepIndex) {
        if (textOpenFor !== null)
          push({ id: textId(textOpenFor), type: "text-end" });
        push({ id: textId(stepIndex), type: "text-start" });
        textOpenFor = stepIndex;
      }
      push({ delta: text, id: textId(stepIndex), type: "text-delta" });
    },
    toolSettled(call) {
      push(toolPart(call.toolCallId, call.resultKind, call.result));
    },
    toolStarted(call) {
      push(toolPart(call.toolCallId, call.resultKind, { status: "running" }));
    },
  };

  return Object.freeze({ closed: () => isClosed, sink, stream });
}

function toolPart(
  toolCallId: string,
  kind: string,
  state: AgentJsonValue,
): UIMessageChunk {
  return {
    data: { kind, state, toolCallId },
    id: toolCallId,
    type: "data-agent-tool-call",
  };
}
