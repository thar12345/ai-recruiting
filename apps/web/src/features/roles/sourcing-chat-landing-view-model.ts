import type { Route } from "next";

import type { RoleChatConversationData } from "@/features/roles/role-chat-conversation-data";

/**
 * What the Sourcing tab offers a Member who gets the chat: carry on with their
 * newest chat about the Role, start one with the Role preselected, or neither
 * because the Role is archived.
 */
export type SourcingChatLandingView =
  | Readonly<{ href: Route; kind: "continue" }>
  | Readonly<{
      href: Route;
      kind: "start";
      /** The look for an earlier chat failed, which the card says. */
      lookupFailed: boolean;
    }>
  | Readonly<{ kind: "archived" }>;

export function toSourcingChatLandingView({
  archived,
  conversation,
  roleId,
}: Readonly<{
  archived: boolean;
  /** Not found never reaches here: the page answers it with a 404. */
  conversation: Exclude<RoleChatConversationData, { status: "not_found" }>;
  roleId: string;
}>): SourcingChatLandingView {
  if (archived) return Object.freeze({ kind: "archived" });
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
