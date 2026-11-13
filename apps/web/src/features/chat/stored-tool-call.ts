import { agentToolCatalogue } from "@provena/agent-tools";
import type { AgentConversationToolCallItem } from "@provena/application";
import { isToolResultKind } from "@provena/contracts";

import type { AnyChatToolCall } from "@/features/chat/chat-part-contract";
import { parseToolCallPart } from "@/features/chat/tool-result-view-model";

/**
 * A stored call has its kind only once it settled with a result. A call still
 * running, or one stopped before it settled, is named by its tool.
 */
function kindOf(item: AgentConversationToolCallItem): string | null {
  return (
    item.resultKind ??
    agentToolCatalogue.find((tool) => tool.name === item.toolName)
      ?.resultKind ??
    null
  );
}

/**
 * A stored tool call as the chat draws it, or null when this build cannot: the
 * caller shows an unsupported part. A running or cancelled call has no result
 * to read; every other call is read from its result envelope against the whole
 * result schema of its kind.
 */
export function toChatToolCall(
  item: AgentConversationToolCallItem,
): AnyChatToolCall | null {
  const kind = kindOf(item);
  if (kind === null || !isToolResultKind(kind)) return null;
  // A call still running, or stopped before it settled, has no result to read.
  const state =
    item.status === "running" || item.status === "cancelled"
      ? { status: item.status }
      : item.result;
  const part = parseToolCallPart({ kind, state, toolCallId: item.id });
  return part.type === "tool" && part.call.state.status === item.status
    ? part.call
    : null;
}
