import "server-only";

import {
  sourcingCandidateScoringModel,
  type CandidateScorer,
  type CandidateScoringErrorCode,
  type CandidateScoringInvocationMetadata,
  type CandidateScoringOutcome,
  type CandidateScoringRequest,
} from "@provena/application";
import {
  sourcingEvaluationInputSchema,
  sourcingEvaluationModelOutputJsonSchema,
  sourcingEvaluationModelOutputSchema,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  sourcingEvaluationInputMaximumUtf8Bytes,
  sourcingEvaluationOutputTokenMaximum,
} from "@provena/domain";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { openAIJsonSchemasEqual } from "../strategy/openai-strategy-shared.ts";

export const candidateScoringOpenAIMaxOutputTokens =
  sourcingEvaluationOutputTokenMaximum;
const timeoutMilliseconds = 30_000 as const;
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;

export type OpenAICandidateScoringResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const unknownMetadata = Object.freeze({
  inputTokenCount: null,
  outputTokenCount: null,
  providerResponseId: null,
  usageMeasurementStatus: "unknown" as const,
} satisfies CandidateScoringInvocationMetadata);

function failure(
  errorCode: CandidateScoringErrorCode,
  dispatched: boolean,
  metadata: CandidateScoringInvocationMetadata = unknownMetadata,
  invalidOutput?: unknown,
): CandidateScoringOutcome {
  return Object.freeze({
    ...metadata,
    dispatched,
    errorCode,
    ...(invalidOutput === undefined ? {} : { invalidOutput }),
    outcome: "failed" as const,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invocationMetadata(
  response: Response,
): CandidateScoringInvocationMetadata {
  const providerResponseId =
    typeof response.id === "string" &&
    response.id.trim() === response.id &&
    response.id.length >= 1 &&
    response.id.length <= 255
      ? response.id
      : null;
  const inputTokenCount = response.usage?.input_tokens;
  const outputTokenCount = response.usage?.output_tokens;
  const measured =
    Number.isSafeInteger(inputTokenCount) &&
    (inputTokenCount ?? -1) >= 0 &&
    (inputTokenCount ?? maximumPersistedTokenCount + 1) <=
      maximumPersistedTokenCount &&
    Number.isSafeInteger(outputTokenCount) &&
    (outputTokenCount ?? -1) >= 0 &&
    (outputTokenCount ?? maximumPersistedTokenCount + 1) <=
      maximumPersistedTokenCount &&
    (inputTokenCount ?? maximumPostgresInteger) +
      (outputTokenCount ?? maximumPostgresInteger) <=
      maximumPostgresInteger;
  return Object.freeze({
    inputTokenCount: measured ? (inputTokenCount ?? 0) : null,
    outputTokenCount: measured ? (outputTokenCount ?? 0) : null,
    providerResponseId,
    usageMeasurementStatus: measured ? "measured" : "unknown",
  });
}

function outputDisposition(
  response: Response,
): "invalid" | "refused" | "structured" {
  if (!Array.isArray(response.output)) return "invalid";
  let messageCount = 0;
  let outputTextCount = 0;
  for (const item of response.output) {
    if (!isRecord(item) || typeof item.type !== "string") return "invalid";
    if (item.type === "reasoning") continue;
    if (item.type !== "message" || !Array.isArray(item.content))
      return "invalid";
    messageCount += 1;
    for (const content of item.content) {
      if (!isRecord(content) || typeof content.type !== "string")
        return "invalid";
      if (content.type === "refusal") return "refused";
      if (content.type !== "output_text") return "invalid";
      outputTextCount += 1;
    }
  }
  return messageCount === 1 && outputTextCount === 1 ? "structured" : "invalid";
}

function responseFailure(
  response: Response,
  metadata: CandidateScoringInvocationMetadata,
): CandidateScoringOutcome | null {
  if (response.error !== null && response.error !== undefined) {
    const classified = classifyOpenAIResponseError(response.error);
    return failure(classified.errorCode, true, metadata);
  }
  if (
    response.status === "incomplete" ||
    (response.incomplete_details !== null &&
      response.incomplete_details !== undefined)
  )
    return failure("provider_incomplete", true, metadata);
  if (response.status !== "completed")
    return failure("provider_unknown_failure", true, metadata);
  const disposition = outputDisposition(response);
  if (disposition === "refused")
    return failure("provider_refused", true, metadata);
  if (disposition === "invalid")
    return failure("sourcing_scoring_output_invalid", true, metadata);
  return null;
}

function reviewedRequest(request: CandidateScoringRequest): boolean {
  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(request.inputCanonicalJson);
  } catch {
    return false;
  }
  return (
    Number.isSafeInteger(request.completeEnvelopeUtf8ByteCount) &&
    request.completeEnvelopeUtf8ByteCount > 0 &&
    request.completeEnvelopeUtf8ByteCount <=
      sourcingEvaluationInputMaximumUtf8Bytes &&
    request.prompt.model === sourcingCandidateScoringModel &&
    request.prompt.schemaVersion === 1 &&
    request.prompt.template.length > 0 &&
    request.prompt.template ===
      request.prompt.template.trim().normalize("NFC") &&
    openAIJsonSchemasEqual(
      request.prompt.outputSchema,
      sourcingEvaluationModelOutputJsonSchema,
    ) &&
    sourcingEvaluationInputSchema.safeParse(parsedInput).success &&
    canonicalStrategyJson(parsedInput) === request.inputCanonicalJson &&
    new TextEncoder().encode(
      request.prompt.template + request.inputCanonicalJson,
    ).length <= request.completeEnvelopeUtf8ByteCount
  );
}

/** Build the A5 scorer around an injected Responses sender. */
export function createOpenAICandidateScorerFromSender(
  sender: OpenAICandidateScoringResponseSender,
): CandidateScorer {
  return Object.freeze({
    configured: true,
    provider: "openai" as const,
    async score(request: CandidateScoringRequest) {
      if (!reviewedRequest(request))
        return failure("provider_not_configured", false);
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            input: request.inputCanonicalJson,
            instructions: request.prompt.template,
            max_output_tokens: candidateScoringOpenAIMaxOutputTokens,
            model: request.prompt.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "candidate_scoring_v1",
                schema: sourcingEvaluationModelOutputJsonSchema,
                strict: true,
                type: "json_schema",
              },
            },
            tool_choice: "none",
            tools: [],
            truncation: "disabled",
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(timeoutMilliseconds),
            timeout: timeoutMilliseconds,
          },
        );
      } catch (error) {
        return failure(classifyOpenAIThrownError(error).errorCode, true);
      }

      const metadata = invocationMetadata(response);
      const failed = responseFailure(response, metadata);
      if (failed !== null) return failed;
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(response.output_text);
      } catch {
        return failure("sourcing_scoring_output_invalid", true, metadata);
      }
      const parsed = sourcingEvaluationModelOutputSchema.safeParse(parsedJson);
      if (!parsed.success)
        return failure(
          "sourcing_scoring_output_invalid",
          true,
          metadata,
          parsedJson,
        );
      return Object.freeze({
        ...metadata,
        dispatched: true as const,
        outcome: "succeeded" as const,
        output: parsed.data,
      });
    },
  });
}

/** Construct the production OpenAI client only at the server composition root. */
export function createOpenAICandidateScorer(apiKey: string): CandidateScorer {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAICandidateScorerFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}
