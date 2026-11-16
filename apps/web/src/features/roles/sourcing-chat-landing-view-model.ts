import type { Route } from "next";

import type { RoleChatConversationData } from "@/features/roles/role-chat-conversation-data";

/**
 * What the Sourcing tab offers a Member who gets the chat: carry on with their
 * newest chat about the Role, start one with the Role preselected, or neither
 * because the Role is archived or its Sourcing tab is still locked.
 */
export type SourcingChatLandingView =
  | Readonly<{ href: Route; kind: "continue" }>
  | Readonly<{
      href: Route;
      kind: "start";
      /** The look for an earlier chat failed, which the card says. */
      lookupFailed: boolean;
    }>
  | Readonly<{ kind: "archived" }>
  | Readonly<{ kind: "locked" }>;

export function toSourcingChatLandingView({
  archived,
  conversation,
  locked,
  roleId,
}: Readonly<{
  archived: boolean;
  /** Not found never reaches here: the page answers it with a 404. */
  conversation: Exclude<RoleChatConversationData, { status: "not_found" }>;
  /** The Role Brain is not approved, the requirement that unlocks the tab. */
  locked: boolean;
  roleId: string;
}>): SourcingChatLandingView {
  if (archived) return Object.freeze({ kind: "archived" });
  if (locked) return Object.freeze({ kind: "locked" });
  if (conversation.status === "ready" && conversation.conversationId !== null) {
    return Object.freeze({
      href: `/chat/${encodeURIComponent(conversation.conversationId)}` as Route,
      kind: "continue",
    });
  }
  return Object.freeze({
    href: `/chat?role=${encodeURIComponent(roleId)}` as Route,
    kind: "start",
    lookupFailed: conversation.status === "unavailable",
  });
}
