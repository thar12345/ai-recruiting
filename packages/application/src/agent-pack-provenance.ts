/**
 * Pack provenance: whether the chat's own record shows a candidate pack at a
 * tool call. A decision made in the pack side panel stores the conversation,
 * turn and tool call it was opened from, and the panel's place is a URL the
 * Member can edit, so a stored context is only true when this holds: the tool
 * call is in that conversation, belongs to that turn, and its stored result
 * names the pack (a `sourcing_get_pack` result for it, or a `sourcing_list_packs`
 * result listing it), or it is the proposal whose finished job watch is that
 * run. It reads the owner's conversation page and job watches through their
 * doors and writes nothing; any doubt is `unbound`.
 */

import { toolResultSchemas } from "@provena/contracts";

import {
  agentConversationLimits,
  isActor,
  isUuid,
  type AgentConversationActor,
  type AgentConversationPort,
  type AgentConversationToolCallItem,
} from "./agent-conversation.ts";
import type { AgentJobWatchPort } from "./agent-job-watch.ts";

export type VerifyAgentPackProvenanceCommand = AgentConversationActor &
  Readonly<{
    conversationId: string;
    packId: string;
    roleId: string;
    toolCallId: string;
    /** The turn the decision names, or null to check only the call and the pack. */
    turnId: string | null;
  }>;

export type VerifyAgentPackProvenanceResult = Readonly<{
  outcome: "actor_forbidden" | "bound" | "invalid_request" | "unbound";
}>;

export type AgentPackProvenancePort = Pick<
  AgentConversationPort,
  "loadAgentConversation"
> &
  Pick<AgentJobWatchPort, "loadAgentJobWatches">;

const invalid = Object.freeze({ outcome: "invalid_request" as const });
const bound = Object.freeze({ outcome: "bound" as const });
const unbound = Object.freeze({ outcome: "unbound" as const });
const forbidden = Object.freeze({ outcome: "actor_forbidden" as const });

/** Whether the call's stored read result names this pack of this Role. */
function resultNamesPack(
  item: AgentConversationToolCallItem,
  packId: string,
  roleId: string,
): boolean {
  if (item.status !== "ok" || item.redactedAt !== null) return false;
  if (item.toolName === "sourcing_get_pack") {
    const parsed = toolResultSchemas.sourcing_pack.safeParse(item.result);
    return (
      parsed.success &&
      parsed.data.status === "ok" &&
      parsed.data.data.packId.toLowerCase() === packId &&
      parsed.data.data.roleId.toLowerCase() === roleId
    );
  }
  if (item.toolName === "sourcing_list_packs") {
    const parsed = toolResultSchemas.sourcing_pack_list.safeParse(item.result);
    return (
      parsed.success &&
      parsed.data.status === "ok" &&
      parsed.data.data.roleId.toLowerCase() === roleId &&
      parsed.data.data.packs.some(
        (pack) => pack.packId.toLowerCase() === packId,
      )
    );
  }
  return false;
}

export async function verifyAgentPackProvenance(
  port: AgentPackProvenancePort,
  command: VerifyAgentPackProvenanceCommand,
): Promise<VerifyAgentPackProvenanceResult> {
  if (
    !isActor(command) ||
    !isUuid(command.conversationId) ||
    !isUuid(command.packId) ||
    !isUuid(command.roleId) ||
    !isUuid(command.toolCallId) ||
    (command.turnId !== null && !isUuid(command.turnId))
  )
    return invalid;
  const packId = command.packId.toLowerCase();
  const roleId = command.roleId.toLowerCase();
  const toolCallId = command.toolCallId.toLowerCase();
  const turnId = command.turnId?.toLowerCase() ?? null;
  const actor = {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
  };

  // The newest page is what the chat draws, so a card the Member could open is
  // on it; a call older than that is not shown here and is not bound.
  const read = await port.loadAgentConversation({
    ...actor,
    beforeOrdinal: null,
    conversationId: command.conversationId,
    limit: agentConversationLimits.loadPageMaximum,
  });
  if (read.outcome === "actor_forbidden") return forbidden;
  if (read.outcome !== "loaded") return unbound;
  const call = read.page.items.find(
    (item): item is AgentConversationToolCallItem =>
      item.kind === "tool_call" && item.id.toLowerCase() === toolCallId,
  );
  if (
    call === undefined ||
    (turnId !== null && call.turnId.toLowerCase() !== turnId)
  )
    return unbound;
  if (resultNamesPack(call, packId, roleId)) return bound;

  const watches = await port.loadAgentJobWatches({
    ...actor,
    conversationId: command.conversationId,
  });
  if (watches.outcome === "actor_forbidden") return forbidden;
  if (watches.outcome !== "loaded") return unbound;
  return watches.watches.some(
    (watch) =>
      watch.state === "done" &&
      watch.toolCallId.toLowerCase() === toolCallId &&
      watch.runId.toLowerCase() === packId &&
      watch.roleId?.toLowerCase() === roleId,
  )
    ? bound
    : unbound;
}
