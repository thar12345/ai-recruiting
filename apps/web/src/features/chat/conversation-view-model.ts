import type {
  AgentConversationPage,
  AgentConversationToolCallItem,
  AgentConversationVisibility,
  AgentTurnErrorCode,
  AgentTurnStatus,
} from "@provena/application";

import {
  textBlock,
  type ConversationBlock,
} from "@/features/chat/conversation-blocks";
import type { ConversationFocusNames } from "@/features/chat/conversation-data";
import { toChatToolCall } from "@/features/chat/stored-tool-call";

export type ConversationTurnView = Readonly<{
  /** The assistant's side of the turn, in the order it happened. */
  blocks: readonly ConversationBlock[];
  errorCode: AgentTurnErrorCode | null;
  /** The Member's words for this turn. A retry has none: it answers the first turn's. */
  memberText: string | null;
  /** A later turn retried this one, so its own notice and Retry are not shown. */
  retried: boolean;
  sequence: number;
  status: AgentTurnStatus;
  turnId: string;
}>;

export type ConversationView = Readonly<{
  archived: boolean;
  focus: Readonly<{
    companyId: string | null;
    companyName: string | null;
    roleId: string | null;
    roleName: string | null;
  }>;
  /** Older items exist than the page holds. */
  hasMore: boolean;
  id: string;
  isOwner: boolean;
  latestTurn: Readonly<{ id: string; status: AgentTurnStatus }> | null;
  lockVersion: string;
  title: string | null;
  turns: readonly ConversationTurnView[];
  visibility: AgentConversationVisibility;
}>;

function toolBlock(item: AgentConversationToolCallItem): ConversationBlock {
  const call = toChatToolCall(item);
  return {
    key: `tool-${item.id}`,
    part: call === null ? { type: "unsupported" } : { call, type: "tool" },
  };
}

/**
 * Stored items to what the conversation draws. Items arrive in ordinal order
 * across turns; a turn keeps the Member's message, then the assistant's text
 * and tool calls as they happened. System messages are never drawn.
 */
export function toConversationView(
  page: AgentConversationPage,
  focusNames: ConversationFocusNames,
): ConversationView {
  const { conversation } = page;
  const turns = [...page.turns].sort(
    (left, right) => left.sequence - right.sequence,
  );
  const retriedIds = new Set(
    turns.flatMap((turn) =>
      turn.retryOfTurnId === null ? [] : [turn.retryOfTurnId],
    ),
  );

  const views = turns.map((turn): ConversationTurnView => {
    let memberText: string | null = null;
    const blocks: ConversationBlock[] = [];
    for (const item of page.items) {
      if (item.turnId !== turn.id) continue;
      if (item.kind === "tool_call") {
        blocks.push(toolBlock(item));
      } else if (item.author === "member") {
        memberText = item.text;
      } else if (item.author === "assistant") {
        const block = textBlock(`message-${item.id}`, item.text);
        if (block !== null) blocks.push(block);
      }
    }
    return {
      blocks,
      errorCode: turn.errorCode,
      memberText,
      retried: retriedIds.has(turn.id),
      sequence: turn.sequence,
      status: turn.status,
      turnId: turn.id,
    };
  });

  const latest = turns.at(-1);
  return {
    archived: conversation.archivedAt !== null,
    focus: {
      companyId: conversation.companyId,
      companyName: focusNames.company,
      roleId: conversation.roleId,
      roleName: focusNames.role,
    },
    hasMore: page.hasMore,
    id: conversation.id,
    isOwner: conversation.isOwner,
    latestTurn:
      latest === undefined ? null : { id: latest.id, status: latest.status },
    lockVersion: conversation.lockVersion,
    title: conversation.title,
    turns: views,
    visibility: conversation.visibility,
  };
}
