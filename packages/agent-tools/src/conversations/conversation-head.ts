import {
  loadAgentConversationHead,
  type AgentConversationHead,
  type LoadAgentConversationHeadResult,
} from "@provena/application";

import type { ToolContext, ToolResult } from "../contract.ts";
import { failureResult, type ToolFailure } from "../outcome-map.ts";

const failures = {
  actor_forbidden: { code: "actor_forbidden", status: "refused" },
  invalid_request: { code: "invalid_input", status: "refused" },
  not_found: { code: "not_found", status: "refused" },
} as const satisfies Record<
  Exclude<LoadAgentConversationHeadResult["outcome"], "loaded">,
  ToolFailure
>;

/**
 * The conversation's lock version and fields for a compare-and-set, read with
 * no side effect. A refusal comes back as the tool result to return.
 */
export async function readConversationHead(
  ctx: ToolContext,
): Promise<
  | Readonly<{ head: AgentConversationHead; ok: true }>
  | Readonly<{ failure: ToolResult<never>; ok: false }>
> {
  const result = await loadAgentConversationHead(ctx.ports, {
    ...ctx.actor,
    conversationId: ctx.agent.conversationId,
  });
  return result.outcome === "loaded"
    ? { head: result.head, ok: true }
    : { failure: failureResult(failures, result.outcome), ok: false };
}

/** The Member changed the conversation between the read and the write. */
export function conversationConflict(
  ctx: ToolContext,
  expectedLockVersion: string,
  currentLockVersion: string,
): ToolResult<never> {
  return {
    reason: "lock_conflict",
    resource: {
      currentLockVersion,
      expectedLockVersion,
      resourceId: ctx.agent.conversationId,
      resourceType: "agent_conversation",
    },
    status: "conflict",
  };
}

/** Closed refusals of a conversation write that carry no version. */
export const conversationWriteFailures = failures;
