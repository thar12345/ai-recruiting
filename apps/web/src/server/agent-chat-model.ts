import "server-only";

import {
  createAgentChatModel,
  unavailableAgentChatModel,
} from "@provena/integrations/agent-chat/ai-sdk";
import type { AgentModelPort } from "@provena/application";

/**
 * The model port for an agent chat turn: the AI SDK adapter when the key is
 * configured, else one that fails closed. This is the only file in the web app
 * that reaches the model adapter.
 */
export function agentChatModelFor(apiKey: string | undefined): AgentModelPort {
  return apiKey === undefined
    ? unavailableAgentChatModel
    : createAgentChatModel({ apiKey });
}
