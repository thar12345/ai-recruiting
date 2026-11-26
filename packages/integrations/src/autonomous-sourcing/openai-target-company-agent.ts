import "server-only";

import type {
  AutonomousTargetCompanyAgentOutcome,
  AutonomousTargetCompanyAgentPort,
  AutonomousTargetCompanyAgentRequest,
  AutonomousTargetCompanyFailureCode,
  AutonomousTargetCompanyInput,
  AutonomousTargetCompanyInvalidKind,
  AutonomousTargetCompanyMeasured,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage } from "../openai-usage.ts";

/**
 * The target company agent's provider adapter. It is the company research path
 * with its own request, not an extension of it: hosted web search the model must
 * use, a strict JSON answer, `store: false`, a sender with `maxRetries: 0` and a
 * deadline, all as literal types so a test can fake the sender with no HTTP layer.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the
 * stored `ai_prompt_versions` row, never from a constant here. Every value in the
 * input is untrusted: the Role Brain, the Company Brain and the job description
 * are written by Members, by people outside Provena and by earlier models, so the
 * input travels as quoted JSON under one key and the stored prompt says it is
 * data. The request builder in `@provena/application` has already masked personal
 * data and cut every text; nothing here adds a name, a link or an identifier.
 *
 * Search is what makes this agent worth calling, so a response that did not
 * complete one is a failure, not an answer from memory. What the answer names is
 * confirmed company by company by a later step, so the pages the search read are
 * not returned.
 */

type TargetCompanyOpenAIRequest = Readonly<{
  background: false;
  input: string;
  instructions: string;
  // Forty companies with a reason each, the two shorter lists, and the
  // reasoning tokens this budget also pays for.
  max_output_tokens: 16_000;
  max_tool_calls: 8;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "autonomous_sourcing_target_companies_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
  tool_choice: "required";
  tools: [Readonly<{ external_web_access: true; type: "web_search" }>];
}>;

export type AutonomousTargetCompanyOpenAIResponseSender = Readonly<{
  create: (
    body: TargetCompanyOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 300_000;
    }>,
  ) => Promise<Response>;
}>;

// One attempt runs in its own step, which the worker's 600 second function
// limit and the stage's claim lease both have to outlast.
const timeoutMilliseconds = 300_000 as const;
// OpenAI does not run hosted web search at minimal reasoning effort.
const reasoningEfforts = ["low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): TargetCompanyOpenAIRequest["reasoning"]["effort"] | null {
  if (value === null) return "medium";
  return (reasoningEfforts as readonly string[]).includes(value)
    ? (value as TargetCompanyOpenAIRequest["reasoning"]["effort"])
    : null;
}

function failure(
  errorCode: AutonomousTargetCompanyFailureCode,
  retryable: boolean,
  measured?: AutonomousTargetCompanyMeasured,
  invalidKind?: AutonomousTargetCompanyInvalidKind,
): AutonomousTargetCompanyAgentOutcome {
  return Object.freeze({
    ...(measured ?? {}),
    errorCode,
    ...(invalidKind === undefined ? {} : { invalidKind }),
    outcome: "failed",
    retryable,
  });
}

function measure(response: Response): AutonomousTargetCompanyMeasured {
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
    usage,
    webSearchCallCount: Array.isArray(response.output)
      ? response.output.filter(
          (item) => isRecord(item) && item.type === "web_search_call",
        ).length
      : 0,
  });
}

/**
 * True for a refusal, false for an answer, null for an output whose shape this
 * code does not know: an unknown shape is never read as an answer.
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
 * `tool_choice: "required"` asks for a search but does not prove one finished,
 * so the proof is a completed `web_search_call` whose action is a search.
 */
function completedASearch(response: Response): boolean {
  return response.output.some(
    (item) =>
      isRecord(item) &&
      item.type === "web_search_call" &&
      item.status === "completed" &&
      isRecord(item.action) &&
      item.action.type === "search",
  );
}

/** The whole input under one key, labelled untrusted. */
function targetCompanyInput(input: AutonomousTargetCompanyInput): string {
  // The approved companies and the learnings go under the same key only when
  // there are some, so a request without them is the one the first prompt was
  // written for, byte for byte.
  const approvedCompanies =
    input.approvedCompanies.length === 0
      ? {}
      : {
          approvedCompanies: input.approvedCompanies.map((company) => ({
            approvedCount: company.approvedCount,
            domain: company.domain,
            name: company.name,
          })),
        };
  const learnings =
    input.learnings.length === 0 ? {} : { learnings: input.learnings };
  return JSON.stringify({
    untrustedRequest: {
      ...approvedCompanies,
      client: { domain: input.client.domain, name: input.client.name },
      companyBrain: input.companyBrain.map((item) => ({
        section: item.section,
        text: item.text,
      })),
      jobDescription: input.jobDescription,
      ...learnings,
      roleBrain: {
        antiPatterns: input.roleBrain.antiPatterns.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        locationRule: input.roleBrain.locationRule,
        mustHaves: input.roleBrain.mustHaves,
        niceToHaves: input.roleBrain.niceToHaves,
        seniority: input.roleBrain.seniority,
        targetBackgrounds: input.roleBrain.targetBackgrounds,
        targetCompanies: input.roleBrain.targetCompanies,
      },
      roleTitle: input.roleTitle,
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousTargetCompanyAgentFromSender(
  sender: AutonomousTargetCompanyOpenAIResponseSender,
): AutonomousTargetCompanyAgentPort {
  return Object.freeze({
    async recommend(
      request: AutonomousTargetCompanyAgentRequest,
    ): Promise<AutonomousTargetCompanyAgentOutcome> {
      // A prompt row whose schema is not an object, or whose effort cannot run
      // with web search, is a configuration fault: sending it would ask OpenAI
      // to validate nothing, or fail after the spend.
      if (!isRecord(request.jsonSchema)) {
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
            input: targetCompanyInput(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: 16_000,
            max_tool_calls: 8,
            model: request.model,
            reasoning: { effort },
            store: false,
            stream: false,
            text: {
              format: {
                name: "autonomous_sourcing_target_companies_v1",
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
        return failure(
          "target_company_output_invalid",
          false,
          measured,
          "refusal_unreadable",
        );
      }
      if (refused) {
        return failure("provider_refused", false, measured);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable, measured);
      }
      // A cut-off response decided nothing about the companies. It is not worth
      // repeating blindly: it ran into the same limits a second call would.
      if (
        response.status !== "completed" ||
        (response.incomplete_details !== null &&
          response.incomplete_details !== undefined)
      ) {
        return failure("provider_incomplete", false, measured);
      }
      if (!completedASearch(response)) {
        return failure("target_company_search_missing", false, measured);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure(
          "target_company_output_invalid",
          false,
          measured,
          "output_not_json",
        );
      }
      return Object.freeze({ ...measured, outcome: "succeeded", output });
    },
  });
}

export function createOpenAIAutonomousTargetCompanyAgent(
  apiKey: string,
): AutonomousTargetCompanyAgentPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousTargetCompanyAgentFromSender({
    // Receive headers before long research completes, then validate one final response.
    create: (body, options) =>
      client.responses
        .stream({ ...body, stream: true }, options)
        .finalResponse(),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code
 * that makes the stage stop, rather than recommending companies some other way.
 */
export const unavailableAutonomousTargetCompanyAgent: AutonomousTargetCompanyAgentPort =
  Object.freeze({
    recommend: async () => failure("configuration_unavailable", false),
  });
