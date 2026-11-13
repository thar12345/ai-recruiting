import {
  parseJsonEventStream,
  readUIMessageStream,
  uiMessageChunkSchema,
  type UIMessageChunk,
} from "ai";

import { liveTurnFromMessage, type LiveTurn } from "./live-turn";

/** The closed codes `POST /api/chat/turns` refuses with. */
export const turnRefusalCodes = [
  "actor_forbidden",
  "configuration_unavailable",
  "conversation_archived",
  "cross_origin",
  "focus_not_found",
  "idempotency_conflict",
  "invalid_request",
  "member_rate_limited",
  "member_turn_limit",
  "not_found",
  "payload_too_large",
  "prompt_unavailable",
  "replayed",
  "retry_not_allowed",
  "turn_in_progress",
  "unauthenticated",
  "unavailable",
  "unsupported_media_type",
] as const;
export type TurnRefusalCode = (typeof turnRefusalCodes)[number];

export type TurnBody = Readonly<{
  conversationId: string | null;
  focus: Readonly<{ companyId: string; roleId: string | null }> | null;
  idempotencyKey: string;
  message: string | null;
  retryOfTurnId: string | null;
}>;

export type TurnClientResult =
  /** The stream ended. `turn` is the last the stream showed; still running means the connection dropped. */
  | Readonly<{ kind: "finished"; turn: LiveTurn | null }>
  | Readonly<{
      code: TurnRefusalCode;
      /** Set for a replayed key: the conversation the first request started. */
      conversationId: string | null;
      kind: "refused";
    }>
  /** No answer came at all; the same key can be sent again. */
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "aborted" }>;

function isRefusalCode(value: unknown): value is TurnRefusalCode {
  return (
    typeof value === "string" &&
    (turnRefusalCodes as readonly string[]).includes(value)
  );
}

async function readRefusal(response: Response): Promise<TurnClientResult> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A body that is not JSON is read from its status alone, below.
  }
  const record =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>)
      : {};
  const code = isRefusalCode(record.code)
    ? record.code
    : response.status === 401
      ? "unauthenticated"
      : response.status === 403
        ? "actor_forbidden"
        : "unavailable";
  return {
    code,
    conversationId:
      code === "replayed" && typeof record.conversationId === "string"
        ? record.conversationId
        : null,
    kind: "refused",
  };
}

function chunksOf(
  body: ReadableStream<Uint8Array>,
): ReadableStream<UIMessageChunk> {
  return parseJsonEventStream({
    schema: uiMessageChunkSchema,
    stream: body,
  }).pipeThrough(
    new TransformStream({
      transform(result, controller) {
        // A chunk the contract does not describe ends the read; what was saved stays saved.
        if (result.success) controller.enqueue(result.value);
        else controller.error(result.error);
      },
    }),
  );
}

/**
 * Sends one turn and reads its stream. The server runs the turn whether or not
 * this reader stays, so a dropped connection loses only the live view: the
 * saved turn is read again from the page.
 */
export async function postTurn(
  input: Readonly<{
    body: TurnBody;
    fetch: typeof fetch;
    onTurn: (turn: LiveTurn) => void;
    signal: AbortSignal;
  }>,
): Promise<TurnClientResult> {
  let response: Response;
  try {
    response = await input.fetch("/api/chat/turns", {
      body: JSON.stringify(input.body),
      cache: "no-store",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      method: "POST",
      signal: input.signal,
    });
  } catch {
    return input.signal.aborted ? { kind: "aborted" } : { kind: "unavailable" };
  }
  if (!response.ok) return readRefusal(response);
  if (response.body === null) return { kind: "unavailable" };

  let last: LiveTurn | null = null;
  try {
    for await (const message of readUIMessageStream({
      stream: chunksOf(response.body),
    })) {
      const turn = liveTurnFromMessage(message);
      if (turn === null) continue;
      last = turn;
      input.onTurn(turn);
    }
  } catch {
    if (input.signal.aborted) return { kind: "aborted" };
  }
  if (input.signal.aborted && (last === null || last.status === "running"))
    return { kind: "aborted" };
  return { kind: "finished", turn: last };
}
