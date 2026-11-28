import type { V2ChatAssistantMessage } from "@/features/v2/chat/parts/message";

/** An assistant answer with every optional piece left empty. */
export function v2ChatReply(
  reply: Partial<V2ChatAssistantMessage>,
): V2ChatAssistantMessage {
  return {
    checked: [],
    text: "",
    parts: [],
    openIn: [],
    followUps: [],
    ...reply,
  };
}
