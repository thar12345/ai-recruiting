import "server-only";

import type {
  ReplyClassificationFailureCode,
  ReplyClassificationRequest,
  ReplyClassifierOutcome,
  ReplyClassifierPort,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

/**
 * The reply classifier's provider adapter, built the way the campaign-copy
 * drafter is: on a narrow sender a test can fake with no HTTP layer, with the
 * contract constants -- `store: false`, `strict: true`, the sender's
 * `maxRetries: 0` and the thirty-second deadline -- as literal types.
 *
 * **No tools.** The thread is already in PostgreSQL; a tool call could only put
 * text in front of the model that no message carries.
 *
 * The model and the JSON schema come from the stored `ai_prompt_versions` row
 * the claim loaded, never from a constant here.
 */

type ReplyClassificationOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 1_000;
  model: string;
  reasoning: Readonly<{ effort: "low" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "reply_classification_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type ReplyClassificationOpenAIResponseSender = Readonly<{
  create: (
    body: ReplyClassificationOpenAIRequest,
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
  errorCode: ReplyClassificationFailureCode,
  retryable: boolean,
): ReplyClassifierOutcome {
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
 * The whole thread under one key, labelled untrusted. A candidate's reply is
 * written by someone outside Provena and can say anything, including text
 * shaped like an instruction; the stored prompt says every value here is quoted
 * data, and this shape is what makes that sentence true.
 */
function classificationInput(request: ReplyClassificationRequest): string {
  return JSON.stringify({
    untrustedRequest: {
      companyName: request.input.companyName,
      messages: request.input.messages.map((message) => ({
        body: message.body,
        direction: message.direction,
        isLatestReply: message.isLatestReply,
        occurredAt: message.occurredAt,
        senderKind: message.senderKind,
      })),
      roleTitle: request.input.roleTitle,
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIReplyClassifierFromSender(
  sender: ReplyClassificationOpenAIResponseSender,
): ReplyClassifierPort {
  return Object.freeze({
    async classify(
      request: ReplyClassificationRequest,
    ): Promise<ReplyClassifierOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: classificationInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 1_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "reply_classification_v1",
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
      // A truncated response decided nothing about the reply, so the attempt is
      // worth repeating rather than recorded as invalid output.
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
        return failure("reply_classification_output_invalid", false);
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

export function createOpenAIReplyClassifier(
  apiKey: string,
): ReplyClassifierPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIReplyClassifierFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing or the classifier gate is off.
 * It fails closed with the state the thread names rather than leaving a job
 * processing forever.
 */
export const unavailableReplyClassifier: ReplyClassifierPort = Object.freeze({
  classify: async () => failure("configuration_unavailable", false),
});
