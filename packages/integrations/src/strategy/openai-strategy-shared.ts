import "server-only";

import type {
  StrategyGenerationErrorCode,
  StrategyGenerationInvocationMetadata,
  StrategyGeneratorOutcome,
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

export type OpenAIStrategyResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000 | 90_000;
    }>,
  ) => Promise<Response>;
}>;

export type OpenAIStrategyRequest = Readonly<{
  input: string;
  instructions: string;
  maxOutputTokens: number;
  model: string;
  outputSchema: Record<string, unknown>;
  schemaName: string;
  timeoutMilliseconds: 30_000 | 90_000;
}>;

const timeoutMilliseconds = 30_000 as const;
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;
export const unknownStrategyInvocationMetadata = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  usageMeasurementStatus: "unknown",
} as const satisfies StrategyGenerationInvocationMetadata);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function canonicalJsonValue(
  value: unknown,
  ancestors: Set<object>,
): unknown | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value !== "object" || ancestors.has(value)) return undefined;
  ancestors.add(value);
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    for (const item of value) {
      const canonical = canonicalJsonValue(item, ancestors);
      if (canonical === undefined) return undefined;
      result.push(canonical);
    }
    ancestors.delete(value);
    return result;
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    const canonical = canonicalJsonValue(
      (value as Record<string, unknown>)[key],
      ancestors,
    );
    if (canonical === undefined) return undefined;
    result[key] = canonical;
  }
  ancestors.delete(value);
  return result;
}

/** Compare JSON schemas by value, independent of object-key insertion order. */
export function openAIJsonSchemasEqual(
  actual: unknown,
  expected: Record<string, unknown>,
): actual is Record<string, unknown> {
  const canonicalActual = canonicalJsonValue(actual, new Set());
  const canonicalExpected = canonicalJsonValue(expected, new Set());
  return (
    canonicalActual !== undefined &&
    canonicalExpected !== undefined &&
    JSON.stringify(canonicalActual) === JSON.stringify(canonicalExpected)
  );
}

export function strategyProviderFailure(
  errorCode: StrategyGenerationErrorCode,
  metadata: StrategyGenerationInvocationMetadata = unknownStrategyInvocationMetadata,
): StrategyGeneratorOutcome {
  return Object.freeze({
    errorCode,
    inputTokenCount: metadata.inputTokenCount,
    outcome: "failed" as const,
    outputTokenCount: metadata.outputTokenCount,
    providerResponseId: metadata.providerResponseId,
    usageMeasurementStatus: metadata.usageMeasurementStatus,
  });
}

function classifyThrownError(error: unknown): StrategyGeneratorOutcome {
  const classified = classifyOpenAIThrownError(error);
  return strategyProviderFailure(classified.errorCode);
}

function invocationMetadata(
  response: Response,
): StrategyGenerationInvocationMetadata {
  const providerResponseId =
    typeof response.id === "string" &&
    response.id.trim() === response.id &&
    response.id.length >= 1 &&
    response.id.length <= 255
      ? response.id
      : null;
  const inputTokenCount = response.usage?.input_tokens;
  const outputTokenCount = response.usage?.output_tokens;
  const hasValidUsage =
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
    inputTokenCount: hasValidUsage ? (inputTokenCount ?? 0) : 0,
    outputTokenCount: hasValidUsage ? (outputTokenCount ?? 0) : 0,
    providerResponseId,
    usageMeasurementStatus: hasValidUsage ? "reported" : "unknown",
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
    if (item.type !== "message" || !Array.isArray(item.content)) {
      return "invalid";
    }
    messageCount += 1;
    for (const content of item.content) {
      if (!isRecord(content) || typeof content.type !== "string") {
        return "invalid";
      }
      if (content.type === "refusal") return "refused";
      if (content.type !== "output_text") return "invalid";
      outputTextCount += 1;
    }
  }
  return messageCount === 1 && outputTextCount === 1 ? "structured" : "invalid";
}

function classifyResponseError(
  response: Response,
  metadata: StrategyGenerationInvocationMetadata,
): StrategyGeneratorOutcome | null {
  if (response.error !== null && response.error !== undefined) {
    const classified = classifyOpenAIResponseError(response.error);
    return strategyProviderFailure(classified.errorCode, metadata);
  }
  if (
    response.status === "incomplete" ||
    (response.incomplete_details !== null &&
      response.incomplete_details !== undefined)
  ) {
    return strategyProviderFailure("provider_incomplete", metadata);
  }
  if (response.status !== "completed") {
    return strategyProviderFailure("provider_unknown_failure", metadata);
  }
  const disposition = outputDisposition(response);
  if (disposition === "refused") {
    return strategyProviderFailure("provider_refused", metadata);
  }
  if (disposition === "invalid") {
    return strategyProviderFailure("strategy_output_invalid", metadata);
  }
  return null;
}

/** Execute exactly one foreground, stateless Structured Outputs request. */
export async function invokeOpenAIStrategyResponse(
  sender: OpenAIStrategyResponseSender,
  request: OpenAIStrategyRequest,
): Promise<StrategyGeneratorOutcome> {
  let response: Response;
  try {
    response = await sender.create(
      {
        background: false,
        input: request.input,
        instructions: request.instructions,
        max_output_tokens: request.maxOutputTokens,
        model: request.model,
        reasoning: { effort: "low" },
        store: false,
        stream: false,
        text: {
          format: {
            name: request.schemaName,
            schema: request.outputSchema,
            strict: true,
            type: "json_schema",
          },
        },
        tool_choice: "none",
        tools: [],
      },
      {
        maxRetries: 0,
        signal: AbortSignal.timeout(request.timeoutMilliseconds),
        timeout: request.timeoutMilliseconds,
      },
    );
  } catch (error) {
    return classifyThrownError(error);
  }

  const metadata = invocationMetadata(response);
  const responseFailure = classifyResponseError(response, metadata);
  if (responseFailure !== null) return responseFailure;

  let output: unknown;
  try {
    output = JSON.parse(response.output_text);
  } catch {
    return strategyProviderFailure("strategy_output_invalid", metadata);
  }
  return Object.freeze({ ...metadata, outcome: "succeeded" as const, output });
}

/** Construct the SDK only at the server composition boundary. */
export function createOpenAIStrategyResponseSender(
  apiKey: string,
): OpenAIStrategyResponseSender {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return Object.freeze({
    create: (body, options) => client.responses.create(body, options),
  });
}
