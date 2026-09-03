import "server-only";

import type {
  CompanyBrainInvocationMetadata,
  CompanyBrainResearchOutcome,
  CompanyBrainResearchPort,
} from "@provena/application";
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from "openai";
import type { Response } from "openai/resources/responses/responses";

type CompanyBrainOpenAIRequest = Readonly<{
  background: false;
  include: ["web_search_call.action.sources"];
  input: string;
  instructions: string;
  max_output_tokens: 4_000;
  max_tool_calls: 4;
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
  tool_choice: "required";
  tools: [Readonly<{ external_web_access: true; type: "web_search" }>];
}>;

export type CompanyBrainOpenAIResponseSender = Readonly<{
  create: (
    body: CompanyBrainOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 30_000 as const;
const unknownMetadata = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  toolCallCount: 0,
  usageMeasurementStatus: "unknown",
} as const satisfies CompanyBrainInvocationMetadata);
const creditErrorCodes = new Set([
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
]);
const rateErrorCodes = new Set([
  "rate_limit_exceeded",
  "request_rate_limit_exceeded",
  "requests_rate_limit_exceeded",
  "slow_down",
  "token_rate_limit_exceeded",
  "tokens_rate_limit_exceeded",
]);
const authenticationErrorCodes = new Set(["invalid_api_key"]);
const permissionErrorCodes = new Set(["permission_denied"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: Extract<
    CompanyBrainResearchOutcome,
    { outcome: "failed" }
  >["errorCode"],
  retryable: boolean,
  metadata: CompanyBrainInvocationMetadata = unknownMetadata,
): CompanyBrainResearchOutcome {
  return Object.freeze({
    ...metadata,
    errorCode,
    outcome: "failed",
    retryable,
  });
}

function nestedCode(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (typeof value.code === "string") return value.code;
  if (isRecord(value.error) && typeof value.error.code === "string") {
    return value.error.code;
  }
  if (
    isRecord(value.body) &&
    isRecord(value.body.error) &&
    typeof value.body.error.code === "string"
  ) {
    return value.body.error.code;
  }
  return null;
}

function classifyError(error: unknown): CompanyBrainResearchOutcome {
  if (
    error instanceof APIConnectionTimeoutError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  ) {
    return failure("provider_timeout", true);
  }
  if (error instanceof APIConnectionError) {
    return failure("provider_unavailable", true);
  }
  const status =
    error instanceof APIError
      ? error.status
      : isRecord(error) && typeof error.status === "number"
        ? error.status
        : undefined;
  if (status === 401) {
    return failure("provider_authentication_failed", false);
  }
  if (status === 403) return failure("provider_permission_denied", false);
  if (status === 408) return failure("provider_timeout", true);
  if (status === 429) {
    const code = nestedCode(error);
    if (code !== null && creditErrorCodes.has(code)) {
      return failure("provider_credits_exhausted", false);
    }
    if (code !== null && rateErrorCodes.has(code)) {
      return failure("provider_rate_limited", true);
    }
    return failure("provider_unknown_failure", false);
  }
  if (status !== undefined && status >= 500) {
    return failure("provider_unavailable", true);
  }
  return failure("provider_unknown_failure", false);
}

function classifyResponseError(
  error: unknown,
  metadata: CompanyBrainInvocationMetadata,
): CompanyBrainResearchOutcome {
  const code = nestedCode(error);
  if (code !== null && creditErrorCodes.has(code)) {
    return failure("provider_credits_exhausted", false, metadata);
  }
  if (code !== null && rateErrorCodes.has(code)) {
    return failure("provider_rate_limited", true, metadata);
  }
  if (code !== null && authenticationErrorCodes.has(code)) {
    return failure("provider_authentication_failed", false, metadata);
  }
  if (code !== null && permissionErrorCodes.has(code)) {
    return failure("provider_permission_denied", false, metadata);
  }
  if (code === "server_error") {
    return failure("provider_unavailable", true, metadata);
  }
  return failure("provider_unknown_failure", false, metadata);
}

function invocationMetadata(
  response: Response,
): CompanyBrainInvocationMetadata {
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
    Number.isSafeInteger(outputTokenCount) &&
    (outputTokenCount ?? -1) >= 0;
  const toolCallCount = Array.isArray(response.output)
    ? response.output.filter(
        (item) => isRecord(item) && item.type === "web_search_call",
      ).length
    : 0;
  return Object.freeze({
    inputTokenCount: hasValidUsage ? (inputTokenCount ?? 0) : 0,
    outputTokenCount: hasValidUsage ? (outputTokenCount ?? 0) : 0,
    providerResponseId,
    toolCallCount,
    usageMeasurementStatus: hasValidUsage ? "reported" : "unknown",
  });
}

function hasRefusal(response: Response): boolean | null {
  if (!Array.isArray(response.output)) return null;
  for (const item of response.output) {
    if (!isRecord(item) || typeof item.type !== "string") return null;
    if (item.type !== "message") continue;
    if (!Array.isArray(item.content)) return null;
    for (const content of item.content) {
      if (!isRecord(content) || typeof content.type !== "string") return null;
      if (content.type === "refusal") return true;
      if (content.type !== "output_text") return null;
    }
  }
  return false;
}

function consultedSources(
  response: Response,
): readonly Readonly<{ title: null; url: string }>[] | null {
  if (!Array.isArray(response.output)) return null;
  if (
    response.output.some(
      (item) =>
        !isRecord(item) ||
        (item.type !== "message" &&
          item.type !== "reasoning" &&
          item.type !== "web_search_call"),
    )
  ) {
    return null;
  }
  const calls: Record<string, unknown>[] = [];
  for (const item of response.output) {
    if (isRecord(item) && item.type === "web_search_call") calls.push(item);
  }
  if (
    calls.length < 1 ||
    calls.length > 4 ||
    calls.some((call) => call.status !== "completed" || !isRecord(call.action))
  ) {
    return null;
  }

  const sources: Array<Readonly<{ title: null; url: string }>> = [];
  for (const call of calls) {
    const action = call.action;
    if (!isRecord(action)) return null;
    if (action.type === "search") {
      if (!Array.isArray(action.sources) || action.sources.length < 1) {
        return null;
      }
      for (const source of action.sources) {
        if (!isRecord(source) || typeof source.url !== "string") return null;
        sources.push(Object.freeze({ title: null, url: source.url }));
      }
    } else if (action.type === "open_page" || action.type === "find") {
      if (typeof action.url !== "string") return null;
    } else {
      return null;
    }
  }
  return sources.length < 1 ? null : Object.freeze(sources);
}

function companyInput(
  request: Parameters<CompanyBrainResearchPort["research"]>[0],
): string {
  return JSON.stringify({
    requested_sections: request.requestedSections,
    untrusted_company_identity: {
      domain: request.company.domain,
      name: request.company.name,
    },
  });
}

/** Build the Company research port around a deterministic Responses sender. */
export function createOpenAICompanyBrainResearchFromSender(
  sender: CompanyBrainOpenAIResponseSender,
): CompanyBrainResearchPort {
  return Object.freeze({
    async research(
      request: Parameters<CompanyBrainResearchPort["research"]>[0],
    ) {
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }
      const outputSchema = request.outputSchema;

      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            include: ["web_search_call.action.sources"],
            input: companyInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 4_000,
            max_tool_calls: 4,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: `company_brain_generation_v${request.schemaVersion}`,
                schema: outputSchema,
                strict: true,
                type: "json_schema",
              },
            },
            tool_choice: "required",
            tools: [{ external_web_access: true, type: "web_search" }],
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

      const metadata = invocationMetadata(response);
      const refused = hasRefusal(response);
      if (refused === null) {
        return failure("company_brain_output_invalid", false, metadata);
      }
      if (refused) {
        return failure("provider_refused", false, metadata);
      }
      if (response.error !== null && response.error !== undefined) {
        return classifyResponseError(response.error, metadata);
      }
      if (
        response.status !== "completed" ||
        response.incomplete_details !== null
      ) {
        return failure("provider_incomplete", false, metadata);
      }
      const sources = consultedSources(response);
      if (sources === null) {
        return failure("company_brain_sources_invalid", false, metadata);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("company_brain_output_invalid", false, metadata);
      }
      return Object.freeze({
        ...metadata,
        consultedSources: sources,
        outcome: "succeeded" as const,
        output,
      });
    },
  });
}

export function createOpenAICompanyBrainResearch(
  apiKey: string,
): CompanyBrainResearchPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAICompanyBrainResearchFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

export const unavailableCompanyBrainResearch: CompanyBrainResearchPort =
  Object.freeze({
    research: async () => failure("configuration_unavailable", false),
  });
