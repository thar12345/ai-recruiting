/**
 * What a change to a conversation tells the Chat shell. It sits apart from
 * `conversation-actions.ts` so a client component can import the union without
 * pulling that module's `server-only` imports into the browser bundle.
 */

export type ConversationActionCode =
  "busy" | "conflict" | "forbidden" | "invalid" | "not_found" | "unavailable";

export type ConversationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success" }>
  | Readonly<{ code: ConversationActionCode; status: "error" }>;

export const idleConversationAction: ConversationActionState = Object.freeze({
  status: "idle",
});
