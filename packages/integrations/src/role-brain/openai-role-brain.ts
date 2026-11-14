import "server-only";

import type {
  RoleBrainExtractorOutcome,
  RoleBrainExtractorPort,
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

const timeoutMilliseconds = 30_000;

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

/** Keep the immutable job pin while omitting an unsupported OpenAI keyword. */
function projectProviderSchema(
  schema: unknown,
): Readonly<Record<string, unknown>> | null {
  if (!isRecord(schema)) return null;
  return omitUnsupportedSchemaKeywords(schema) as Readonly<
    Record<string, unknown>
  >;
}

function failure(
  errorCode: Extract<
    RoleBrainExtractorOutcome,
    { outcome: "failed" }
  >["errorCode"],
  retryable: boolean,
): RoleBrainExtractorOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function classifyError(error: unknown): RoleBrainExtractorOutcome {
  const classified = classifyOpenAIThrownError(error);
  return failure(classified.errorCode, classified.retryable);
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

function transcriptInput(
  lines: Parameters<RoleBrainExtractorPort["extract"]>[0]["transcriptLines"],
): string {
  return JSON.stringify({
    untrustedTranscriptLines: lines.map((line) => ({
      lineNumber: line.lineNumber,
      speakerLabel: line.speakerLabel,
      text: line.text,
    })),
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIRoleBrainExtractorFromSender(
  sender: OpenAIResponseSender,
): RoleBrainExtractorPort {
  return Object.freeze({
    async extract(
      request: Parameters<RoleBrainExtractorPort["extract"]>[0],
    ): Promise<RoleBrainExtractorOutcome> {
      const providerSchema = projectProviderSchema(request.outputSchema);
      if (providerSchema === null) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            input: transcriptInput(request.transcriptLines),
            instructions: request.promptTemplate,
            max_output_tokens: 8_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: `role_brain_generation_v${request.schemaVersion}`,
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
        return classifyError(error);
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
        return failure("role_brain_output_invalid", false);
      }
      return Object.freeze({
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
        usage: readResponsesUsage(response),
      });
    },
  });
}

export function createOpenAIRoleBrainExtractor(
  apiKey: string,
): RoleBrainExtractorPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIRoleBrainExtractorFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

export const unavailableRoleBrainExtractor: RoleBrainExtractorPort =
  Object.freeze({
    extract: async () => failure("configuration_unavailable", false),
  });
