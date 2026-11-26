import "server-only";

import type {
  MarketNewsResearchFailureCode,
  MarketNewsResearchMeasured,
  MarketNewsResearchOutcome,
  MarketNewsResearchPort,
  MarketNewsResearchRequest,
} from "@provena/application";
import {
  marketNewsResearchDatePattern,
  type MarketNewsResearchInput,
} from "@provena/contracts";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage } from "../openai-usage.ts";
import {
  hasCompletedSearch,
  searchReturnedSourceUrls,
} from "../openai-web-search-sources.ts";

/**
 * The market news research's provider adapter. It is its own request, not an extension of Company
 * Brain's: hosted web search the model must use, at most four searches, a strict JSON answer,
 * `store: false`, a sender with `maxRetries: 0` and a deadline, all as literal types so a test can
 * fake the sender with no HTTP layer.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the stored
 * `ai_prompt_versions` row, never from a constant here. The industry label, and a company's name
 * and domain, reach the model as quoted JSON under an `untrusted_` key and the stored prompt says
 * they are data; the research window is two days written by code.
 *
 * The request asks for the sources of every search (`include`), because the answer's events may
 * cite only a page a search returned. Search is what makes this call worth paying for, so a
 * response that did not complete one is a failure, not an answer from memory. The pages the search
 * returned leave this adapter, and nothing of what they said does.
 */

type MarketNewsOpenAIRequest = Readonly<{
  background: false;
  include: ["web_search_call.action.sources"];
  input: string;
  instructions: string;
  // Twenty events with a kind, a company and an address each, and the reasoning tokens this
  // budget also pays for.
  max_output_tokens: 12_000;
  max_tool_calls: 4;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "market_news_research_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
  tool_choice: "required";
  tools: [Readonly<{ external_web_access: true; type: "web_search" }>];
}>;

export type MarketNewsOpenAIResponseSender = Readonly<{
  create: (
    body: MarketNewsOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 300_000;
    }>,
  ) => Promise<Response>;
}>;

// One attempt runs in its own step, which the worker's function limit and the task's claim lease
// both have to outlast.
const timeoutMilliseconds = 300_000 as const;
const maximumToolCalls = 4 as const;
// OpenAI does not run hosted web search at minimal reasoning effort.
const reasoningEfforts = ["low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): MarketNewsOpenAIRequest["reasoning"]["effort"] | null {
  if (value === null) return "medium";
  return (reasoningEfforts as readonly string[]).includes(value)
    ? (value as MarketNewsOpenAIRequest["reasoning"]["effort"])
    : null;
}

function failure(
  errorCode: MarketNewsResearchFailureCode,
  retryable: boolean,
  measured?: MarketNewsResearchMeasured,
): MarketNewsResearchOutcome {
  return Object.freeze({
    ...(measured ?? {}),
    errorCode,
    outcome: "failed",
    retryable,
  });
}

function measure(response: Response): MarketNewsResearchMeasured {
  const usage = readResponsesUsage(response);
  const providerResponseId =
    typeof response.id === "string" &&
    response.id.trim() === response.id &&
    response.id.length >= 1 &&
    response.id.length <= 255
      ? response.id
      : null;
  return Object.freeze({
    inputTokenCount: usage?.inputTokens ?? 0,
    outputTokenCount: usage?.outputTokens ?? 0,
    providerResponseId,
    toolCallCount: Array.isArray(response.output)
      ? response.output.filter(
          (item) => isRecord(item) && item.type === "web_search_call",
        ).length
      : 0,
    usage,
  });
}

/**
 * True for a refusal, false for an answer, null for an output whose shape this code does not
 * know: an unknown shape is never read as an answer.
 */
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

/**
 * The whole input as one JSON document. The industry label and the company's name and domain are
 * the only text a person outside Provena wrote, and each sits under an `untrusted_` key. Every
 * field is named: the input object is never spread.
 */
function marketNewsInput(input: MarketNewsResearchInput): string {
  const researchWindow = {
    from: input.researchWindow.from,
    to: input.researchWindow.to,
  };
  if (input.subject.scope === "industry") {
    return JSON.stringify({
      research_window: researchWindow,
      scope: "industry",
      untrusted_industry: input.subject.industry,
    });
  }
  return JSON.stringify({
    research_window: researchWindow,
    scope: "company",
    untrusted_company: {
      domain: input.subject.company.domain,
      name: input.subject.company.name,
    },
  });
}

function windowIsWellFormed(input: MarketNewsResearchInput): boolean {
  return (
    marketNewsResearchDatePattern.test(input.researchWindow.from) &&
    marketNewsResearchDatePattern.test(input.researchWindow.to)
  );
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIMarketNewsResearchFromSender(
  sender: MarketNewsOpenAIResponseSender,
): MarketNewsResearchPort {
  return Object.freeze({
    async research(
      request: MarketNewsResearchRequest,
    ): Promise<MarketNewsResearchOutcome> {
      // A prompt row whose schema is not an object, or whose effort cannot run with web search, is
      // a configuration fault: sending it would ask OpenAI to validate nothing, or fail after the
      // spend. A window that is not two days is a fault of the request builder.
      if (!isRecord(request.jsonSchema) || !windowIsWellFormed(request.input)) {
        return failure("configuration_unavailable", false);
      }
      const effort = reasoningEffortOf(request.reasoningEffort);
      if (effort === null) {
        return failure("configuration_unavailable", false);
      }

      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            include: ["web_search_call.action.sources"],
            input: marketNewsInput(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: 12_000,
            max_tool_calls: maximumToolCalls,
            model: request.model,
            reasoning: { effort },
            store: false,
            stream: false,
            text: {
              format: {
                name: "market_news_research_v1",
                schema: request.jsonSchema,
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
        const classified = classifyOpenAIThrownError(error);
        return failure(classified.errorCode, classified.retryable);
      }

      // From here the provider answered, so the call was paid for whatever it said.
      const measured = measure(response);
      const refused = hasRefusal(response);
      if (refused === null) {
        return failure("market_news_output_invalid", false, measured);
      }
      if (refused) {
        return failure("provider_refused", false, measured);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable, measured);
      }
      // A cut-off response decided nothing about the news. It is not worth repeating blindly: it
      // ran into the same limits a second call would.
      if (
        response.status !== "completed" ||
        (response.incomplete_details !== null &&
          response.incomplete_details !== undefined)
      ) {
        return failure("provider_incomplete", false, measured);
      }
      if (!hasCompletedSearch(response)) {
        return failure("market_news_search_missing", false, measured);
      }
      const returnedSourceUrls = searchReturnedSourceUrls(
        response,
        maximumToolCalls,
      );
      if (returnedSourceUrls === null) {
        return failure("market_news_sources_invalid", false, measured);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("market_news_output_invalid", false, measured);
      }
      return Object.freeze({
        ...measured,
        outcome: "succeeded",
        output,
        returnedSourceUrls,
      });
    },
  });
}

export function createOpenAIMarketNewsResearch(
  apiKey: string,
): MarketNewsResearchPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIMarketNewsResearchFromSender({
    // Receive headers before long research completes, then validate one final response.
    create: (body, options) =>
      client.responses
        .stream({ ...body, stream: true }, options)
        .finalResponse(),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code that ends the
 * task, rather than answering the news some other way.
 */
export const unavailableMarketNewsResearch: MarketNewsResearchPort =
  Object.freeze({
    research: async () => failure("configuration_unavailable", false),
  });
