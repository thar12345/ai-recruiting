import type { ChatConversation } from "./chat-engine";

/**
 * The chats the history lists: this session's, newest first, then the sample
 * chats in their own order. A chat with no messages is not listed. A search
 * keeps the titles that contain the text, ignoring case and outer spaces.
 */
export function historyConversations(
  conversations: readonly ChatConversation[],
  query = "",
): readonly ChatConversation[] {
  const needle = query.trim().toLowerCase();
  const listed = conversations.filter(({ messages }) => messages.length > 0);
  const ordered = [
    ...listed.filter(({ source }) => source === "session").reverse(),
    ...listed.filter(({ source }) => source === "sample"),
  ];

  return needle === ""
    ? ordered
    : ordered.filter(({ title }) => title.toLowerCase().includes(needle));
}
