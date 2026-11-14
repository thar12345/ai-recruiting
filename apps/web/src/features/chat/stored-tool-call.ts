import { agentToolCatalogue } from "@provena/agent-tools";
import type { AgentConversationToolCallItem } from "@provena/application";
import { isToolResultKind } from "@provena/contracts";

import type { AnyChatToolCall } from "@/features/chat/chat-part-contract";
import { parseToolCallPart } from "@/features/chat/tool-result-view-model";

/**
 * A stored call has a result kind only once it settled. A call still running,
 * stopped before it settled, or redacted while it never closed has none, and is
 * named by its tool.
 */
function kindOf(item: AgentConversationToolCallItem): string | null {
  return (
    item.resultKind ??
    agentToolCatalogue.find((tool) => tool.name === item.toolName)
      ?.resultKind ??
    null
  );
}

/** The state a stored call is in, before any schema reads it. */
function storedState(item: AgentConversationToolCallItem): unknown {
  if (item.redactedAt !== null) return { status: "redacted" };
  if (item.status === "running") return { status: "running" };
  if (item.status === "cancelled") return { status: "cancelled" };
  return item.result;
}

/**
 * A stored tool call, as the chat draws it. Retention comes first: a redacted
 * call is `redacted` whatever its status, and its payload is never read. Then a
 * running or cancelled call keeps its state; it has no result kind, so its tool
 * names the kind. A finished one is read by `parseToolCallPart` against the
 * whole envelope of its result kind, and its status must be the row's.
 *
 * Null when this build cannot draw the call: a tool or result kind it does not
 * know, or a result that does not parse. The caller turns it into an
 * `unsupported` part and never prints the raw data.
 *
 * `checkedPersonIds` and `suppressedPersonIds` are passed through exactly as the
 * read reported them.
 */
export function toChatToolCall(
  item: AgentConversationToolCallItem,
): AnyChatToolCall | null {
  const kind = kindOf(item);
  if (kind === null || !isToolResultKind(kind)) return null;
  const part = parseToolCallPart({
    kind,
    state: storedState(item),
    toolCallId: item.id,
  });
  if (part.type !== "tool") return null;
  const { call } = part;
  const expected = item.redactedAt === null ? item.status : "redacted";
  if (call.state.status !== expected) return null;
  return {
    ...call,
    checkedPersonIds: item.checkedPersonIds,
    suppressedPersonIds: item.suppressedPersonIds,
  };
}
