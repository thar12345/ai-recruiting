import type { ChatPart } from "@/features/chat/chat-part-contract";

/** One thing the assistant said or did in a turn, with a key that is stable across renders. */
export type ConversationBlock = Readonly<{ key: string; part: ChatPart }>;

/** Blank lines separate paragraphs; the text component draws one `<p>` for each. */
export function textBlock(key: string, text: string): ConversationBlock | null {
  const paragraphs = text
    .split(/\n\s*\n/u)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
  return paragraphs.length === 0
    ? null
    : {
        key,
        part: { component: { kind: "text", paragraphs }, type: "display" },
      };
}
