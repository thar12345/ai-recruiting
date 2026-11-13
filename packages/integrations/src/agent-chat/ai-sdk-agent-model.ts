import "server-only";

import {
  createOpenAI,
  type OpenAILanguageModelResponsesOptions,
} from "@ai-sdk/openai";
import type {
  AgentJsonValue,
  AgentModelEvent,
  AgentModelMessage,
  AgentModelPort,
  AgentModelStepRequest,
  AgentModelToolSpec,
  AgentTurnErrorCode,
} from "@provena/application";
import { isModelUsage, type ModelUsage } from "@provena/domain";
import {
  jsonSchema,
  streamText,
  tool,
  type AssistantContent,
  type JSONSchema7,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { z } from "zod";

/**
 * The agent chat model over the Vercel AI SDK and the OpenAI Responses API.
 * One `streamText` call is one model step: the tools carry no `execute`, so the
 * runner in `@provena/application` owns every tool call, the step cap and the
 * deadline. Requests are stateless (`store: false`) and ask for encrypted
 * reasoning, which the adapter hands back as `providerState` and replays on the
 * next step of the same turn. Thrown and returned values carry closed codes only: never a
 * provider message, request or response body, or any text of the conversation.
 */

/** A step that outlives this is a timeout; the runner's own deadline is longer. */
const stepTimeoutMilliseconds = 120_000 as const;
const maximumOutputTokens = 8_000 as const;
/** The same cap the database puts on one step's provider state. */
const providerStateMaximumBytes = 64 * 1024;
const reasoningEfforts = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
]);
const encoder = new TextEncoder();

export type AgentChatFailure = Readonly<{
  errorCode: AgentTurnErrorCode;
  retryable: boolean;
}>;

function failure(
  errorCode: AgentTurnErrorCode,
  retryable: boolean,
): AgentChatFailure {
  return Object.freeze({ errorCode, retryable });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const creditErrorCodes = new Set([
  "credit_balance_exhausted",
  "insufficient_quota",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
]);
const contextErrorCodes = new Set([
  "context_length_exceeded",
  "string_above_max_length",
]);
const aiSdkErrorNames = new Map<string, AgentChatFailure>([
  ["AI_InvalidResponseDataError", failure("model_output_invalid", false)],
  ["AI_JSONParseError", failure("model_output_invalid", false)],
  ["AI_NoContentGeneratedError", failure("model_output_invalid", false)],
  ["AI_NoOutputGeneratedError", failure("model_output_invalid", false)],
  ["AI_TypeValidationError", failure("model_output_invalid", false)],
  ["AI_EmptyResponseBodyError", failure("provider_unavailable", true)],
  ["AI_LoadAPIKeyError", failure("configuration_unavailable", false)],
  ["AI_LoadSettingError", failure("configuration_unavailable", false)],
]);

/** The provider's own error code, only when it is a short allowlisted token. */
function providerCode(error: Record<string, unknown>): string | null {
  const candidates: unknown[] = [error.code];
  const data = error.data;
  if (isRecord(data)) {
    candidates.push(data.code);
    if (isRecord(data.error)) candidates.push(data.error.code);
  }
  for (const candidate of candidates) {
    if (
      typeof candidate === "string" &&
      /^[a-z][a-z0-9_]{0,63}$/u.test(candidate)
    )
      return candidate;
  }
  return null;
}

/**
 * Classify anything the SDK throws or reports into a closed code. Only the
 * class name, the HTTP status and an allowlisted provider code are read, so the
 * message and the bodies, which can echo the request, are never touched.
 */
export function classifyAgentChatError(error: unknown): AgentChatFailure {
  if (!isRecord(error) && !(error instanceof Error))
    return failure("provider_unknown_failure", false);
  const record = error as unknown as Record<string, unknown>;
  const name = typeof record.name === "string" ? record.name : "";
  if (name === "AbortError" || name === "TimeoutError")
    return failure("provider_timeout", true);
  const known = aiSdkErrorNames.get(name);
  if (known !== undefined) return known;

  const status =
    typeof record.statusCode === "number" ? record.statusCode : undefined;
  const code = providerCode(record);
  if (code !== null && creditErrorCodes.has(code))
    return failure("provider_unavailable", false);
  if (code !== null && contextErrorCodes.has(code))
    return failure("context_too_large", false);
  if (status === 401 || status === 403)
    return failure("provider_authentication_failed", false);
  if (status === 408) return failure("provider_timeout", true);
  if (status === 409) return failure("provider_unavailable", true);
  if (status === 429) return failure("provider_rate_limited", true);
  if (status !== undefined && status >= 500)
    return failure("provider_unavailable", true);
  if (code === "rate_limit_exceeded" || code === "slow_down")
    return failure("provider_rate_limited", true);
  if (code === "server_error" || code === "server_is_overloaded")
    return failure("provider_unavailable", true);
  if (code === "invalid_api_key")
    return failure("provider_authentication_failed", false);
  if (name === "AI_APICallError" && record.isRetryable === true)
    return failure("provider_unavailable", true);
  return failure("provider_unknown_failure", false);
}

const providerStateSchema = z.strictObject({
  reasoning: z
    .array(
      z.strictObject({
        encryptedContent: z.string().min(1),
        itemId: z.string().min(1),
      }),
    )
    .max(16),
  version: z.literal(1),
});

type ReasoningItem = { encryptedContent?: string; itemId?: string };

function openAiMetadata(metadata: unknown): Record<string, unknown> | null {
  return isRecord(metadata) && isRecord(metadata.openai)
    ? metadata.openai
    : null;
}

/**
 * The reasoning items to replay: only those with encrypted content, because a
 * stateless request cannot refer to one by id. Over the database's cap the
 * state is dropped and the next step simply reasons again.
 */
function providerStateOf(
  items: ReadonlyMap<string, ReasoningItem>,
): AgentJsonValue | null {
  const reasoning = [...items.values()].flatMap((item) =>
    item.itemId !== undefined && item.encryptedContent !== undefined
      ? [{ encryptedContent: item.encryptedContent, itemId: item.itemId }]
      : [],
  );
  if (reasoning.length === 0) return null;
  const state = { reasoning, version: 1 } as const;
  return encoder.encode(JSON.stringify(state)).length <=
    providerStateMaximumBytes
    ? state
    : null;
}

function toModelMessages(
  messages: readonly AgentModelMessage[],
): ModelMessage[] {
  const converted: ModelMessage[] = [];
  for (const message of messages) {
    if (message.role === "user") {
      converted.push({ content: message.text, role: "user" });
    } else if (message.role === "assistant") {
      const state = providerStateSchema.safeParse(message.providerState);
      const content: Exclude<AssistantContent, string> = [];
      if (state.success) {
        for (const item of state.data.reasoning) {
          content.push({
            providerOptions: {
              openai: {
                itemId: item.itemId,
                reasoningEncryptedContent: item.encryptedContent,
              },
            },
            text: "",
            type: "reasoning",
          });
        }
      }
      if (message.text !== "")
        content.push({ text: message.text, type: "text" });
      for (const call of message.toolCalls) {
        content.push({
          input: call.input,
          toolCallId: call.callId,
          toolName: call.toolName,
          type: "tool-call",
        });
      }
      if (content.length > 0) converted.push({ content, role: "assistant" });
    } else {
      converted.push({
        content: message.results.map((result) => ({
          output: { type: "json" as const, value: result.output },
          toolCallId: result.callId,
          toolName: result.toolName,
          type: "tool-result" as const,
        })),
        role: "tool",
      });
    }
  }
  return converted;
}

function toToolSet(tools: readonly AgentModelToolSpec[]): ToolSet {
  return Object.fromEntries(
    tools.map((spec) => [
      spec.name,
      tool({
        description: spec.description,
        inputSchema: jsonSchema(spec.parameters as JSONSchema7),
        strict: true,
      }),
    ]),
  );
}

function providerOptions(reasoningEffort: string | null): {
  openai: OpenAILanguageModelResponsesOptions;
} {
  return {
    openai: {
      include: ["reasoning.encrypted_content"],
      store: false,
      ...(reasoningEffort !== null && reasoningEfforts.has(reasoningEffort)
        ? { reasoningEffort: reasoningEffort as "low" }
        : {}),
    },
  };
}

function failed(error: AgentChatFailure): AgentModelEvent {
  return {
    errorCode: error.errorCode,
    retryable: error.retryable,
    type: "failed",
  };
}

/**
 * What the SDK reported for one step, or null when it reported no input or
 * output count: a step that did not say is unmeasured, never a free step. The
 * SDK's input count includes cached tokens and its output count includes
 * reasoning tokens, as the Responses API's do. The agent offers no hosted tool.
 */
function modelUsageOf(
  usage: Readonly<{
    inputTokenDetails?: Readonly<{ cacheReadTokens?: number | undefined }>;
    inputTokens: number | undefined;
    outputTokenDetails?: Readonly<{ reasoningTokens?: number | undefined }>;
    outputTokens: number | undefined;
  }>,
): ModelUsage | null {
  if (usage.inputTokens === undefined || usage.outputTokens === undefined)
    return null;
  const reading = {
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
    webSearchCalls: 0,
  };
  return isModelUsage(reading) ? Object.freeze(reading) : null;
}

async function* streamStep(
  languageModel: (modelId: string) => LanguageModel,
  request: AgentModelStepRequest,
): AsyncGenerator<AgentModelEvent> {
  if (request.signal.aborted) return;
  const reasoning = new Map<string, ReasoningItem>();
  let usage: ModelUsage | null = null;
  let finishReason: string | undefined;
  try {
    const result = streamText({
      abortSignal: request.signal,
      instructions: request.instructions,
      maxOutputTokens: maximumOutputTokens,
      maxRetries: 0,
      messages: toModelMessages(request.messages),
      model: languageModel(request.model),
      // The SDK logs a stream error, message and all, unless told otherwise.
      onError: () => undefined,
      providerOptions: providerOptions(request.reasoningEffort),
      telemetry: { isEnabled: false },
      timeout: { stepMs: stepTimeoutMilliseconds },
      toolChoice: request.toolChoice,
      tools: toToolSet(request.tools),
    });
    for await (const part of result.stream) {
      if (part.type === "text-delta") {
        if (part.text !== "") yield { text: part.text, type: "text_delta" };
      } else if (
        part.type === "reasoning-start" ||
        part.type === "reasoning-delta" ||
        part.type === "reasoning-end"
      ) {
        const metadata = openAiMetadata(part.providerMetadata);
        if (metadata !== null) {
          const item = reasoning.get(part.id) ?? {};
          if (typeof metadata.itemId === "string")
            item.itemId = metadata.itemId;
          if (
            typeof metadata.reasoningEncryptedContent === "string" &&
            metadata.reasoningEncryptedContent !== ""
          )
            item.encryptedContent = metadata.reasoningEncryptedContent;
          reasoning.set(part.id, item);
        }
      } else if (part.type === "tool-call") {
        if ("invalid" in part && part.invalid === true) {
          yield failed(failure("model_output_invalid", false));
          return;
        }
        yield {
          callId: part.toolCallId,
          input: part.input,
          toolName: part.toolName,
          type: "tool_call",
        };
      } else if (part.type === "finish-step") {
        usage = modelUsageOf(part.usage);
        finishReason = part.finishReason;
      } else if (part.type === "error") {
        if (request.signal.aborted) return;
        yield failed(classifyAgentChatError(part.error));
        return;
      } else if (part.type === "abort") {
        return;
      }
    }
  } catch (error) {
    if (request.signal.aborted) return;
    yield failed(classifyAgentChatError(error));
    return;
  }
  if (request.signal.aborted) return;
  if (finishReason === "content-filter")
    yield failed(failure("provider_refused", false));
  else if (finishReason === "length")
    yield failed(failure("model_output_invalid", false));
  else if (finishReason === "interrupted")
    yield failed(failure("provider_unavailable", true));
  else if (finishReason === "error" || finishReason === undefined)
    yield failed(failure("provider_unknown_failure", false));
  else
    yield {
      providerState: providerStateOf(reasoning),
      type: "finish",
      usage,
    };
}

/** A model port over any AI SDK language model; tests pass a mock. */
export function createAgentChatModelFromLanguageModel(
  languageModel: (modelId: string) => LanguageModel,
): AgentModelPort {
  return Object.freeze({
    streamStep: (request: AgentModelStepRequest) =>
      streamStep(languageModel, request),
  });
}

/** The OpenAI Responses model for the prompt row's model id. */
export function createAgentChatModel(
  options: Readonly<{ apiKey: string }>,
): AgentModelPort {
  if (options.apiKey.trim() === "") return unavailableAgentChatModel;
  const provider = createOpenAI({ apiKey: options.apiKey });
  return createAgentChatModelFromLanguageModel((modelId) =>
    provider.responses(modelId),
  );
}

/** Fails closed when no key is configured, without a provider call. */
export const unavailableAgentChatModel: AgentModelPort = Object.freeze({
  streamStep: () =>
    (async function* (): AsyncGenerator<AgentModelEvent> {
      yield failed(failure("configuration_unavailable", false));
    })(),
});
