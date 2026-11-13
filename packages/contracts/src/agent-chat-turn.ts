import { z } from "zod";

/**
 * The agent chat turn answers in plain text, so its stored output schema is a
 * bounded string. The limit is the longest assistant step the conversation
 * tables hold. `scripts/database/agent-chat-prompt-drift.test.ts` pins the
 * schema embedded in the prompt migration to this constant.
 */
export const agentChatTurnOutputMaximumCharacters = 20_000;

export const agentChatTurnOutputSchema = z
  .string()
  .max(agentChatTurnOutputMaximumCharacters);

export const agentChatTurnOutputJsonSchema = Object.freeze({
  maxLength: agentChatTurnOutputMaximumCharacters,
  type: "string",
} as const);
