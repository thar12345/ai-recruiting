import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import {
  mcpSyncPromptDescription,
  mcpSyncPromptName,
  mcpSyncPromptText,
  mcpSyncPromptTitle,
} from "@provena/contracts";

/** The prompts the server offers. A prompt takes no argument and touches no database. */
export const mcpPromptCatalogue = Object.freeze([
  Object.freeze({
    name: mcpSyncPromptName,
    title: mcpSyncPromptTitle,
    description: mcpSyncPromptDescription,
  }),
]);

/**
 * The messages of one prompt. The text is a constant of the contracts package, the same words the
 * invite page offers to copy, so no request can change it. An unknown name is a protocol error and
 * writes no call-log row, as an unknown tool does.
 */
export function getMcpPrompt(name: string) {
  const prompt = mcpPromptCatalogue.find(
    (candidate) => candidate.name === name,
  );
  if (prompt === undefined) {
    throw new ProtocolError(ProtocolErrorCode.InvalidParams, "Unknown prompt.");
  }
  return {
    description: prompt.description,
    messages: [
      {
        role: "user" as const,
        content: { type: "text" as const, text: mcpSyncPromptText },
      },
    ],
  };
}
