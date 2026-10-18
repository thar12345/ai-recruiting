import "server-only";

import type {
  CompanyBrainInvocationMetadata,
  CompanyBrainResearchOutcome,
  CompanyBrainResearchPort,
} from "@provena/application";
import { normalizeCompanyBrainSourceUrl } from "@provena/domain";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { parseNativeCompanyBrainResearch } from "./native-company-brain-research.ts";

type CompanyBrainOpenAIRequest = Readonly<{
  background: false;
  include: ["web_search_call.action.sources"];
  input: string;
  instructions: string;
  max_output_tokens: 4_000 | 32_000;
  max_tool_calls: 4 | 16;
  model: string;
  reasoning: Readonly<{ effort: "low" | "medium" | "high" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format:
      | Readonly<{
          name: string;
          schema: Record<string, unknown>;
          strict: true;
          type: "json_schema";
        }>
      | Readonly<{ type: "text" }>;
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
      timeout: 30_000 | 480_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 480_000 as const;
const unknownMetadata = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  toolCallCount: 0,
  usageMeasurementStatus: "unknown",
} as const satisfies CompanyBrainInvocationMetadata);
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

function classifyError(error: unknown): CompanyBrainResearchOutcome {
  const classified = classifyOpenAIThrownError(error);
  return failure(classified.errorCode, classified.retryable);
}

function classifyResponseError(
  error: unknown,
  metadata: CompanyBrainInvocationMetadata,
): CompanyBrainResearchOutcome {
  const classified = classifyOpenAIResponseError(error);
  return failure(classified.errorCode, classified.retryable, metadata);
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
  includeDeepResearchSources: boolean,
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
    (!includeDeepResearchSources &&
      (calls.length > 4 ||
        calls.some(
          (call) => call.status !== "completed" || !isRecord(call.action),
        )))
  ) {
    return null;
  }

  const sources: Array<Readonly<{ title: null; url: string }>> = [];
  let completedSearch = false;
  for (const call of calls) {
    // A completed response can retain an unfinished exploratory tool record.
    // Only completed provider actions contribute citation authority.
    if (call.status !== "completed") continue;
    const action = call.action;
    if (!isRecord(action)) return null;
    if (action.type === "search") {
      if (
        !Array.isArray(action.sources) ||
        (!includeDeepResearchSources && action.sources.length < 1)
      ) {
        return null;
      }
      completedSearch = true;
      for (const source of action.sources) {
        if (!isRecord(source) || typeof source.url !== "string") return null;
        sources.push(Object.freeze({ title: null, url: source.url }));
      }
    } else if (action.type === "open_page") {
      if (
        action.url !== undefined &&
        action.url !== null &&
        typeof action.url !== "string"
      ) {
        return null;
      }
      if (includeDeepResearchSources && typeof action.url === "string") {
        sources.push(Object.freeze({ title: null, url: action.url }));
      }
    } else if (action.type === "find_in_page") {
      if (typeof action.url !== "string") return null;
      if (includeDeepResearchSources) {
        sources.push(Object.freeze({ title: null, url: action.url }));
      }
    } else {
      return null;
    }
  }
  // Native annotations are provider metadata; JSON source_urls never extend this set.
  if (includeDeepResearchSources && completedSearch) {
    for (const item of response.output) {
      if (
        !isRecord(item) ||
        item.type !== "message" ||
        item.status !== "completed"
      )
        continue;
      if (!Array.isArray(item.content)) return null;
      for (const content of item.content) {
        if (!isRecord(content) || content.type !== "output_text") continue;
        if (content.annotations === undefined) continue;
        if (
          !Array.isArray(content.annotations) ||
          typeof content.text !== "string"
        )
          return null;
        for (const annotation of content.annotations) {
          if (!isRecord(annotation) || typeof annotation.type !== "string")
            return null;
          if (annotation.type !== "url_citation") continue;
          if (
            typeof annotation.url !== "string" ||
            normalizeCompanyBrainSourceUrl(annotation.url) === null ||
            typeof annotation.title !== "string" ||
            typeof annotation.start_index !== "number" ||
            typeof annotation.end_index !== "number" ||
            !Number.isSafeInteger(annotation.start_index) ||
            !Number.isSafeInteger(annotation.end_index) ||
            annotation.start_index < 0 ||
            annotation.end_index < annotation.start_index ||
            annotation.end_index > content.text.length
          )
            return null;
          sources.push(Object.freeze({ title: null, url: annotation.url }));
        }
      }
    }
  }
  return sources.length < 1 && !(includeDeepResearchSources && completedSearch)
    ? null
    : Object.freeze(sources);
}

function companyInput(
  request: Parameters<CompanyBrainResearchPort["research"]>[0],
  nativeCitations: boolean,
): string {
  return JSON.stringify({
    requested_sections: nativeCitations
      ? request.requestedSections.map((section) =>
          section === "competitor"
            ? "competitors"
            : section === "selling_point"
              ? "selling_points"
              : section === "talent_source"
                ? "talent_sources"
                : section,
        )
      : request.requestedSections,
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
      if (!isRecord(request.outputSchema))
        return failure("configuration_unavailable", false);
      const wireFormat = request.outputSchema["x-provena-wire-format"];
      if (
        wireFormat !== undefined &&
        (wireFormat !== "native-cited-sections-v1" ||
          request.schemaVersion !== 3)
      )
        return failure("configuration_unavailable", false);
      const nativeCitations = wireFormat === "native-cited-sections-v1";
      const providerSchema = projectProviderSchema(request.outputSchema);
      if (providerSchema === null) {
        return failure("configuration_unavailable", false);
      }

      const deepResearch = request.schemaVersion === 3;
      const invocationTimeout = deepResearch ? timeoutMilliseconds : 30_000;
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            include: ["web_search_call.action.sources"],
            input: companyInput(request, nativeCitations),
            instructions: request.promptTemplate,
            max_output_tokens: deepResearch ? 32_000 : 4_000,
            max_tool_calls: deepResearch ? 16 : 4,
            model: request.model,
            reasoning: {
              effort: deepResearch ? request.reasoningEffort : "low",
            },
            store: false,
            stream: false,
            text: {
              format: nativeCitations
                ? { type: "text" }
                : {
                    name: `company_brain_generation_v${request.schemaVersion}`,
                    schema: providerSchema,
                    strict: true,
                    type: "json_schema",
                  },
            },
            tool_choice: "required",
            tools: [{ external_web_access: true, type: "web_search" }],
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(invocationTimeout),
            timeout: invocationTimeout,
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
      if (nativeCitations) {
        const parsed = parseNativeCompanyBrainResearch(response);
        if (!parsed.ok) return failure(parsed.errorCode, false, metadata);
        return Object.freeze({
          ...metadata,
          consultedSources: parsed.consultedSources,
          outcome: "succeeded" as const,
          output: parsed.output,
        });
      }
      const sources = consultedSources(response, deepResearch);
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
    // Receive headers before long research completes, then validate one final response.
    create: (body, options) =>
      client.responses
        .stream({ ...body, stream: true }, options)
        .finalResponse(),
  });
}

export const unavailableCompanyBrainResearch: CompanyBrainResearchPort =
  Object.freeze({
    research: async () => failure("configuration_unavailable", false),
  });
