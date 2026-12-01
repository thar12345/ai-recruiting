import "server-only";

import type {
  ContextBrainCompositionCallErrorCode,
  ContextBrainComposerOutcome,
  ContextBrainComposerPort,
} from "@provena/application";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage } from "../openai-usage.ts";

type OpenAIResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: number;
      signal: AbortSignal;
      timeout: number;
    }>,
  ) => Promise<Response>;
}>;

/** One call carries at most 120000 characters of input; the build step runs the calls of a Company's sections in parallel inside 600 s. */
const timeoutMilliseconds = 180_000;
const maxOutputTokens = 32_000;
const efforts = ["low", "medium", "high"] as const;
type Effort = (typeof efforts)[number];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function omitUnsupportedSchemaKeywords(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(value.map(omitUnsupportedSchemaKeywords));
  }
  if (!isRecord(value)) return value;

  return Object.freeze(
    Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== "uniqueItems")
        .map(([key, child]) => [key, omitUnsupportedSchemaKeywords(child)]),
    ),
  );
}

/** Keep the immutable prompt row's schema while omitting a keyword OpenAI does not take. */
function projectProviderSchema(
  schema: unknown,
): Readonly<Record<string, unknown>> | null {
  if (!isRecord(schema)) return null;
  return omitUnsupportedSchemaKeywords(schema) as Readonly<
    Record<string, unknown>
  >;
}

function isEffort(value: unknown): value is Effort {
  return (efforts as readonly unknown[]).includes(value);
}

function failure(
  errorCode: ContextBrainCompositionCallErrorCode,
  retryable: boolean,
): ContextBrainComposerOutcome {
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
 * Build the OpenAI-independent port around a narrow Responses sender. The model, the effort, the
 * template and the schema are the prompt row's, never constants here, and the schema is named for
 * the scope of the input (company or role). The facts, web text, selling points and earlier items
 * go in `input` under keys that start with `untrusted`, and the template says what they are;
 * nothing about them reaches `instructions`. Storage is off and nothing is retried inside
 * the SDK: the build decides whether a failed call is made again.
 */
export function createOpenAIContextBrainComposerFromSender(
  sender: OpenAIResponseSender,
): ContextBrainComposerPort {
  return Object.freeze({
    async compose(
      request: Parameters<ContextBrainComposerPort["compose"]>[0],
    ): Promise<ContextBrainComposerOutcome> {
      const providerSchema = projectProviderSchema(request.outputSchema);
      if (providerSchema === null || !isEffort(request.reasoningEffort)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            input: JSON.stringify(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: maxOutputTokens,
            model: request.model,
            reasoning: { effort: request.reasoningEffort },
            store: false,
            stream: false,
            text: {
              format: {
                name: `${request.input.scope}_context_brain_composition_v${request.schemaVersion}`,
                schema: providerSchema,
                strict: true,
                type: "json_schema",
              },
            },
            truncation: "disabled",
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
      if (
        response.status === "incomplete" ||
        (response.incomplete_details !== null &&
          response.incomplete_details !== undefined)
      ) {
        return failure("provider_incomplete", false);
      }
      if (response.status !== undefined && response.status !== "completed") {
        return failure("provider_unknown_failure", false);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("context_brain_composition_output_invalid", false);
      }
      return Object.freeze({
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
        providerResponseId:
          typeof response.id === "string" && response.id !== ""
            ? response.id
            : null,
        usage: readResponsesUsage(response),
      });
    },
  });
}

export function createOpenAIContextBrainComposer(
  apiKey: string,
): ContextBrainComposerPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIContextBrainComposerFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/** Chosen when there is no key, so every call fails closed as a configuration failure. */
export const unavailableContextBrainComposer: ContextBrainComposerPort =
  Object.freeze({
    compose: async () => failure("configuration_unavailable", false),
  });
