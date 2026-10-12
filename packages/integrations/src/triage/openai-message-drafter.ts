import "server-only";

import type {
  MessageDraftFailureCode,
  MessageDraftInput,
  MessageDraftRegeneration,
  MessageDraftRequest,
  MessageDrafterOutcome,
  MessageDrafterPort,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

/**
 * The Triage drafting agent's provider adapter, built as the reply classifier
 * is: on a narrow sender a test can fake with no HTTP layer, with the contract
 * constants -- `store: false`, `strict: true`, the sender's `maxRetries: 0` and
 * the thirty-second deadline -- as literal types.
 *
 * **No tools.** Every source is already in PostgreSQL and was reloaded inside
 * the claim; a tool call could only put text in front of the model that the
 * grounding validators never see.
 *
 * The model, prompt and JSON schema come from the stored `ai_prompt_versions`
 * row the claim loaded, never from a constant here. One adapter serves both
 * draft kinds; the kind travels in the input and selected the prompt.
 */

type MessageDraftOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  // A draft is at most 4,000 characters; the rest of the budget is reasoning.
  max_output_tokens: 4_000;
  model: string;
  reasoning: Readonly<{ effort: "low" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "message_draft_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type MessageDraftOpenAIResponseSender = Readonly<{
  create: (
    body: MessageDraftOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 30_000 as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: MessageDraftFailureCode,
  retryable: boolean,
): MessageDrafterOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

function regenerationInput(regeneration: MessageDraftRegeneration | null) {
  if (regeneration === null) return null;
  return {
    complaint: {
      complaints: regeneration.complaint.structuredFeedback.complaints,
      text: regeneration.complaint.text,
      wantedInstead: regeneration.complaint.structuredFeedback.wantedInstead,
    },
    previousDraftText: regeneration.previousDraftText,
  };
}

function kindInput(input: MessageDraftInput) {
  if (input.draftKind === "submission_note") {
    return {
      candidateMessages: input.candidateMessages,
      companyName: input.companyName,
      draftKind: input.draftKind,
      profileSnapshotText: input.profileSnapshotText,
      regeneration: regenerationInput(input.regeneration),
      roleBrainText: input.roleBrainText ?? null,
      roleTitle: input.roleTitle,
    };
  }
  return {
    companyBrainSummary: input.companyBrainSummary,
    companyDomain: input.companyDomain,
    companyName: input.companyName,
    draftKind: input.draftKind,
    messages: input.messages.map((message) => ({
      body: message.body,
      direction: message.direction,
      isLatestReply: message.isLatestReply,
      occurredAt: message.occurredAt,
      senderKind: message.senderKind,
    })),
    regeneration: regenerationInput(input.regeneration),
    roleBrainSellingPoints: input.roleBrainSellingPoints,
    roleTitle: input.roleTitle,
    schedulingUrl: input.schedulingUrl,
    sender: {
      firstName: input.sender.firstName,
      lastName: input.sender.lastName,
      title: input.sender.title,
    },
  };
}

/**
 * Every source under one key, labelled untrusted. A candidate's reply, a
 * profile and a CPL's complaint are all text someone else wrote and can say
 * anything, including text shaped like an instruction; the stored prompt says
 * every value here is quoted data, and this shape is what makes that sentence
 * true.
 */
function draftInput(request: MessageDraftRequest): string {
  return JSON.stringify({ untrustedRequest: kindInput(request.input) });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIMessageDrafterFromSender(
  sender: MessageDraftOpenAIResponseSender,
): MessageDrafterPort {
  return Object.freeze({
    async draft(request: MessageDraftRequest): Promise<MessageDrafterOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: draftInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 4_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "message_draft_v1",
                schema: request.jsonSchema,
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
      // A truncated response is a draft cut mid-sentence, not a bad draft, so
      // the attempt is worth repeating rather than recorded as invalid output.
      if (
        response.incomplete_details !== null &&
        response.incomplete_details !== undefined
      ) {
        return failure("provider_unavailable", true);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("message_draft_output_invalid", false);
      }
      return Object.freeze({
        // Cost is priced from usage by the operations lane, as every OpenAI
        // adapter leaves it.
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
      });
    },
  });
}

export function createOpenAIMessageDrafter(apiKey: string): MessageDrafterPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIMessageDrafterFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing or the classifier gate, which
 * also governs drafting, is off. It fails closed with the state the Submit
 * dialog names rather than leaving a job drafting forever.
 */
export const unavailableMessageDrafter: MessageDrafterPort = Object.freeze({
  draft: async () => failure("configuration_unavailable", false),
});
