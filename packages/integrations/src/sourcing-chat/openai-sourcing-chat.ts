import "server-only";

import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
  SourcingChatTurnFailureCode,
} from "@provena/application";
import { sourcingChatTurnOutputSchema } from "@provena/contracts";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

/**
 * F4's real sourcing chat agent, built the way the campaign-copy drafter and
 * reply classifier are: on a narrow sender a test can fake with no HTTP
 * layer, with the contract constants -- `store: false`, `strict: true`, the
 * sender's `maxRetries: 0` and the sixty-second deadline -- as literal types.
 * Sixty seconds sits well under both the 180-second worker lease and the
 * Sourcing tab's 180-second poll budget (`sourcing-chat.tsx`).
 *
 * **No tools.** F4 ships the agent with no tools on purpose (the plan's
 * delivery graph, F8-F12 add them one at a time). Everything the agent needs
 * -- the field catalog, both Brains, the current spec, up to ten recent
 * turns and the newest message -- is already loaded by the claim.
 *
 * The model, the prompt and the JSON schema come from the stored
 * `ai_prompt_versions` row the claim loaded, never from a constant here. The
 * agent's raw JSON envelope is validated against `sourcingChatTurnOutputSchema`
 * -- reply, assumptions, and a spec that may be null for a first-turn
 * clarifying question -- before this adapter returns it; the closed spec
 * shape itself is `runSourcingChatTurn`'s concern once `spec` is non-null.
 */

type SourcingChatOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 6_000;
  model: string;
  reasoning: Readonly<{ effort: "low" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: string;
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type SourcingChatOpenAIResponseSender = Readonly<{
  create: (
    body: SourcingChatOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 60_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 60_000 as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: SourcingChatTurnFailureCode,
  retryable: boolean,
): SourcingChatAgentOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

/**
 * Everything the model is shown, wrapped and labelled as untrusted quoted
 * data the way the campaign copy and reply classification adapters wrap
 * their own sources. A Role Brain, Company Brain, or earlier turn line can
 * carry text that reads like an instruction; the stored prompt says every
 * value here is quoted data, and this shape is what makes that sentence
 * true. Key order follows the reviewed contract exactly.
 */
function chatInput(request: SourcingChatAgentRequest): string {
  const roleBrain = request.sources
    .filter((line) => line.kind === "role_brain")
    .map((line) => ({
      ordinal: line.ordinal,
      section: line.section,
      text: line.text,
    }));
  const companyBrain = request.sources
    .filter((line) => line.kind === "company_brain")
    .map((line) => ({
      ordinal: line.ordinal,
      section: line.section,
      text: line.text,
    }));

  return JSON.stringify({
    untrustedRequest: {
      roleTitle: request.roleTitle,
      companyName: request.companyName,
      roleBrain,
      companyBrain,
      currentSpec: request.baseSpec,
      recentTurns: request.recentTurns.map((turn) => ({
        agentReply: turn.agentReply,
        memberMessage: turn.memberMessage,
      })),
      newMessage: request.memberMessage,
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAISourcingChatAgentFromSender(
  sender: SourcingChatOpenAIResponseSender,
): SourcingChatAgentPort {
  return Object.freeze({
    async respond(
      request: SourcingChatAgentRequest,
    ): Promise<SourcingChatAgentOutcome> {
      // A prompt row whose schema is not an object is a configuration fault,
      // not a provider one: sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: chatInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 6_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: `sourcing_chat_turn_v${request.schemaVersion}`,
                schema: request.outputSchema,
                strict: true,
                type: "json_schema",
              },
            },
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(timeoutMilliseconds),
            timeout: timeoutMilliseconds,
          },
        );
      } catch (error) {
        const classified = classifyOpenAIThrownError(error);
        return failure(classified.errorCode, classified.retryable);
      }

      if (containsRefusal(response)) {
        return failure("provider_refused", false);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable);
      }
      // A truncated response decided nothing about the spec, so the attempt
      // is worth repeating rather than recorded as invalid output.
      if (
        response.incomplete_details !== null &&
        response.incomplete_details !== undefined
      ) {
        return failure("provider_unavailable", true);
      }
      let rawOutput: unknown;
      try {
        rawOutput = JSON.parse(response.output_text);
      } catch {
        return failure("sourcing_chat_output_invalid", false);
      }
      const parsed = sourcingChatTurnOutputSchema.safeParse(rawOutput);
      if (!parsed.success) {
        return failure("sourcing_chat_output_invalid", false);
      }
      return Object.freeze({
        assumptions: parsed.data.assumptions,
        // Cost is priced from usage by the operations lane, as every OpenAI
        // adapter here leaves it.
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "drafted",
        outputTokenCount: response.usage?.output_tokens ?? 0,
        reply: parsed.data.reply,
        spec: parsed.data.spec,
      });
    },
  });
}

export function createOpenAISourcingChatAgent(
  apiKey: string,
): SourcingChatAgentPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAISourcingChatAgentFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when no key is configured. It fails closed with the
 * state the card names rather than leaving a turn processing forever, and
 * nothing is spent.
 */
export const unavailableSourcingChatAgent: SourcingChatAgentPort =
  Object.freeze({
    respond: async () => failure("configuration_unavailable", false),
  });
