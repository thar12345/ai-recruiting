import type { UIMessage } from "ai";
import { z } from "zod";

import { parseToolCallPart } from "@/features/chat/tool-result-view-model";
import {
  textBlock,
  type ConversationBlock,
} from "@/features/chat/conversation-blocks";

/** A turn as it streams in. It is the screen's, not the database's: a refresh replaces it with the saved turn. */
export type LiveTurn = Readonly<{
  blocks: readonly ConversationBlock[];
  conversationId: string;
  errorCode: string | null;
  /** The words this tab sent for the turn; the stream carries none, so it is null until the tab fills it in. */
  memberText: string | null;
  sequence: number;
  status: "cancelled" | "failed" | "interrupted" | "running" | "succeeded";
  turnId: string;
}>;

const turnData = z.strictObject({
  conversationId: z.uuid(),
  errorCode: z.string().nullable().optional(),
  sequence: z.int().min(1),
  status: z.enum([
    "running",
    "succeeded",
    "failed",
    "cancelled",
    "interrupted",
  ]),
  turnId: z.uuid(),
});

const toolCallData = z.strictObject({
  kind: z.string(),
  state: z.unknown(),
  toolCallId: z.string().min(1).max(128),
});

const unsupportedBlock = (key: string): ConversationBlock => ({
  key,
  part: { type: "unsupported" },
});

function toolBlock(fallbackKey: string, data: unknown): ConversationBlock {
  const parsed = toolCallData.safeParse(data);
  if (!parsed.success) return unsupportedBlock(fallbackKey);
  const { kind, state, toolCallId } = parsed.data;
  const key = `tool-${toolCallId}`;
  // The stream sends a running state and then the tool's own result; cancelled
  // and redacted come only from storage.
  if (
    typeof state === "object" &&
    state !== null &&
    "status" in state &&
    (state.status === "cancelled" || state.status === "redacted")
  )
    return unsupportedBlock(key);
  return { key, part: parseToolCallPart({ kind, state, toolCallId }) };
}

/**
 * The turn a streamed message holds so far, in the order its parts arrived, or
 * null before the turn's own first part. A tool part that fails its checks is
 * drawn as unsupported and never printed.
 */
export function liveTurnFromMessage(message: UIMessage): LiveTurn | null {
  let turn: z.infer<typeof turnData> | null = null;
  const blocks: ConversationBlock[] = [];
  message.parts.forEach((part, index) => {
    if (part.type === "text") {
      const block = textBlock(`words-${String(index)}`, part.text);
      if (block !== null) blocks.push(block);
    } else if (part.type === "data-agent-turn") {
      const parsed = turnData.safeParse(part.data);
      if (parsed.success) turn = parsed.data;
    } else if (part.type === "data-agent-tool-call") {
      blocks.push(toolBlock(`tool-${String(index)}`, part.data));
    }
  });
  const read = turn as z.infer<typeof turnData> | null;
  if (read === null) return null;
  return {
    blocks,
    conversationId: read.conversationId,
    errorCode: read.errorCode ?? null,
    memberText: null,
    sequence: read.sequence,
    status: read.status,
    turnId: read.turnId,
  };
}
