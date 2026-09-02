import "server-only";

import type {
  RoleBrainExtractorOutcome,
  RoleBrainExtractorPort,
} from "@provena/application";
import OpenAI, { APIConnectionTimeoutError, APIError } from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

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
  if (
    error instanceof APIConnectionTimeoutError ||
    (error instanceof Error && error.name === "AbortError")
  ) {
    return failure("provider_timeout", true);
  }
  const status =
    error instanceof APIError
      ? error.status
      : isRecord(error) && typeof error.status === "number"
        ? error.status
        : undefined;
  if (status === 401 || status === 403) {
    return failure("provider_authentication_failed", false);
  }
  if (status === 408) return failure("provider_timeout", true);
  if (status === 429) return failure("provider_rate_limited", true);
  if (status !== undefined && status >= 500) {
    return failure("provider_unavailable", true);
  }
  return failure("provider_unknown_failure", status === undefined);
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
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: transcriptInput(request.transcriptLines),
            instructions: request.promptTemplate,
            max_output_tokens: 8_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            text: {
              format: {
                name: `role_brain_generation_v${request.schemaVersion}`,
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
        return classifyError(error);
      }

      if (containsRefusal(response)) {
        return failure("provider_refused", false);
      }
      if (response.error !== null || response.incomplete_details !== null) {
        return failure("provider_unavailable", true);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("role_brain_output_invalid", false);
      }
      return Object.freeze({
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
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
