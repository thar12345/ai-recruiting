import "server-only";

import type {
  RoleBrainDiffExtractorOutcome,
  RoleBrainDiffExtractorPort,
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
    RoleBrainDiffExtractorOutcome,
    { outcome: "failed" }
  >["errorCode"],
  retryable: boolean,
): RoleBrainDiffExtractorOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function classifyError(error: unknown): RoleBrainDiffExtractorOutcome {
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

function diffInput(
  request: Parameters<RoleBrainDiffExtractorPort["extractDiff"]>[0],
): string {
  const bySection = new Map<
    string,
    Array<(typeof request.baseItems)[number]>
  >();
  for (const item of request.baseItems) {
    const existing = bySection.get(item.section) ?? [];
    bySection.set(item.section, [...existing, item]);
  }
  return JSON.stringify({
    currentRoleBrain: Array.from(bySection.entries()).map(
      ([section, items]) => ({
        items: items
          .slice()
          .sort((left, right) => left.ordinal - right.ordinal)
          .map((item, index) => ({
            displayText: item.displayText,
            targetOrdinal: index + 1,
          })),
        section,
      }),
    ),
    untrustedWeeklyTranscriptLines: request.transcriptLines.map((line) => ({
      lineNumber: line.lineNumber,
      speakerLabel: line.speakerLabel,
      text: line.text,
    })),
  });
}

/** Build the OpenAI-independent weekly diff port around a narrow sender. */
export function createOpenAIRoleBrainDiffExtractorFromSender(
  sender: OpenAIResponseSender,
): RoleBrainDiffExtractorPort {
  return Object.freeze({
    async extractDiff(
      request: Parameters<RoleBrainDiffExtractorPort["extractDiff"]>[0],
    ): Promise<RoleBrainDiffExtractorOutcome> {
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: diffInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 8_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            text: {
              format: {
                name: `role_brain_weekly_diff_v${request.schemaVersion}`,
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
        return failure("role_brain_diff_output_invalid", false);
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

export function createOpenAIRoleBrainDiffExtractor(
  apiKey: string,
): RoleBrainDiffExtractorPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIRoleBrainDiffExtractorFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

export const unavailableRoleBrainDiffExtractor: RoleBrainDiffExtractorPort =
  Object.freeze({
    extractDiff: async () => failure("configuration_unavailable", false),
  });
