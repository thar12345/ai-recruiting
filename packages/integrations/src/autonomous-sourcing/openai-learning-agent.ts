import "server-only";

import type {
  AutonomousSourcingLearningAgentFailureCode,
  AutonomousSourcingLearningAgentOutcome,
  AutonomousSourcingLearningAgentPort,
  AutonomousSourcingLearningAgentRequest,
  AutonomousSourcingLearningInput,
  AutonomousSourcingPersonaLearningInput,
} from "@provena/application";
import type { ModelUsage } from "@provena/domain";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage } from "../openai-usage.ts";

/**
 * The learning agent's provider adapter, built the way the persona agent is: on a
 * narrow sender a test can fake with no HTTP layer, with the contract constants
 * -- `store: false`, `strict: true`, the sender's `maxRetries: 0` and the
 * two-minute deadline -- as literal types.
 *
 * **No tools.** Every decision, note and line the agent may read is already in
 * PostgreSQL and was masked and screened by the request builder in
 * `@provena/application`; a tool call could only put text in front of the model
 * that no stored row carries.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the
 * stored `ai_prompt_versions` row the begin door loaded, never from a constant
 * here. Every value in the input is untrusted: notes and lines are written by
 * Members and by an earlier model, so the input travels as quoted JSON under one
 * key and the stored prompt says it is data.
 */

type LearningAgentOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  // Fifteen lines of at most 300 characters with their citations, ten examples,
  // and the reasoning tokens this budget also pays for.
  max_output_tokens: 16_000;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" | "minimal" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name:
        "autonomous_sourcing_learning_v1" | "autonomous_sourcing_learning_v2";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type AutonomousSourcingLearningOpenAIResponseSender = Readonly<{
  create: (
    body: LearningAgentOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 120_000;
    }>,
  ) => Promise<Response>;
}>;

// One attempt runs in its own step and must settle inside the claim's lease.
const timeoutMilliseconds = 120_000 as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): LearningAgentOpenAIRequest["reasoning"]["effort"] {
  return (reasoningEfforts as readonly string[]).includes(value ?? "")
    ? (value as LearningAgentOpenAIRequest["reasoning"]["effort"])
    : "medium";
}

type Measured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  usage: ModelUsage | null;
}>;

function failure(
  errorCode: AutonomousSourcingLearningAgentFailureCode,
  retryable: boolean,
  measured?: Measured,
): AutonomousSourcingLearningAgentOutcome {
  return Object.freeze({
    ...(measured ?? {}),
    errorCode,
    outcome: "failed",
    retryable,
  });
}

function measure(response: Response): Measured {
  const usage = readResponsesUsage(response);
  return Object.freeze({
    inputTokenCount: usage?.inputTokens ?? 0,
    outputTokenCount: usage?.outputTokens ?? 0,
    usage,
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

/** The first version's input under one key, labelled untrusted. */
function learningInputV1(input: AutonomousSourcingLearningInput): string {
  return JSON.stringify({
    untrustedRequest: {
      currentLines: input.currentLines.map((line) => ({
        origin: line.origin,
        ref: line.ref,
        text: line.text,
      })),
      decisions: input.decisions.map((decision) => ({
        judgeVerdict: decision.judgeVerdict,
        kind: decision.kind,
        note: decision.note,
        outcome: decision.outcome,
        quickPicks: decision.quickPicks,
        ref: decision.ref,
        targetCompany:
          decision.targetCompany === null
            ? null
            : {
                group: decision.targetCompany.group,
                name: decision.targetCompany.name,
              },
      })),
      dismissedLines: input.dismissedLines,
      limits: {
        maxExamples: input.limits.maxExamples,
        maxLines: input.limits.maxLines,
      },
      roleBrain: {
        antiPatterns: input.roleBrain.antiPatterns,
        locationRule: input.roleBrain.locationRule,
        mustHaves: input.roleBrain.mustHaves,
        niceToHaves: input.roleBrain.niceToHaves,
        seniority: input.roleBrain.seniority,
        targetBackgrounds: input.roleBrain.targetBackgrounds,
      },
    },
  });
}

/**
 * The persona-aware input under one key, labelled untrusted, as an explicit allowlist: a field added
 * to the request type is not sent until it is named here. There is no profile, title, judge reason,
 * willingness read or name to send, and the personas and the facts of each decision are quoted data.
 */
function learningInputV2(
  input: AutonomousSourcingPersonaLearningInput,
): string {
  return JSON.stringify({
    untrustedRequest: {
      currentLines: input.currentLines.map((line) => ({
        origin: line.origin,
        ref: line.ref,
        text: line.text,
      })),
      decisions: input.decisions.map((decision) => ({
        inferredMustHaves: decision.inferredMustHaves,
        judgeVerdict: decision.judgeVerdict,
        kind: decision.kind,
        note: decision.note,
        outcome: decision.outcome,
        persona: decision.persona,
        personaLabel: decision.personaLabel,
        quickPicks: decision.quickPicks,
        ref: decision.ref,
        source: decision.source,
        targetCompany:
          decision.targetCompany === null
            ? null
            : {
                group: decision.targetCompany.group,
                name: decision.targetCompany.name,
              },
      })),
      dismissedLines: input.dismissedLines,
      limits: { maxLines: input.limits.maxLines },
      personas: input.personas.map((persona) => ({
        active: persona.active,
        label: persona.label,
        ref: persona.ref,
      })),
      roleBrain: {
        antiPatterns: input.roleBrain.antiPatterns,
        locationRule: input.roleBrain.locationRule,
        mustHaves: input.roleBrain.mustHaves,
        niceToHaves: input.roleBrain.niceToHaves,
        seniority: input.roleBrain.seniority,
        targetBackgrounds: input.roleBrain.targetBackgrounds,
      },
    },
  });
}

/** What the request's input version says to send, and the name of the structured output it asks for. */
function learningRequestBody(
  request: AutonomousSourcingLearningAgentRequest,
): Readonly<{
  formatName: LearningAgentOpenAIRequest["text"]["format"]["name"];
  input: string;
}> {
  return request.inputVersion === 2
    ? {
        formatName: "autonomous_sourcing_learning_v2",
        input: learningInputV2(request.input),
      }
    : {
        formatName: "autonomous_sourcing_learning_v1",
        input: learningInputV1(request.input),
      };
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousSourcingLearningAgentFromSender(
  sender: AutonomousSourcingLearningOpenAIResponseSender,
): AutonomousSourcingLearningAgentPort {
  return Object.freeze({
    async draftLearnings(
      request: AutonomousSourcingLearningAgentRequest,
    ): Promise<AutonomousSourcingLearningAgentOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        const body = learningRequestBody(request);
        response = await sender.create(
          {
            input: body.input,
            instructions: request.promptTemplate,
            max_output_tokens: 16_000,
            model: request.model,
            reasoning: { effort: reasoningEffortOf(request.reasoningEffort) },
            store: false,
            stream: false,
            text: {
              format: {
                name: body.formatName,
                schema: request.jsonSchema,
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
        const classified = classifyOpenAIThrownError(error);
        return failure(classified.errorCode, classified.retryable);
      }

      // From here the provider answered, so the call was paid for whatever it said.
      const measured = measure(response);
      const refused = hasRefusal(response);
      if (refused === null) {
        return failure("learning_output_invalid", false, measured);
      }
      if (refused) {
        return failure("provider_refused", false, measured);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable, measured);
      }
      // A cut-off response decided nothing about the learnings, and a second call
      // would run into the same limits.
      if (
        response.status !== "completed" ||
        (response.incomplete_details !== null &&
          response.incomplete_details !== undefined)
      ) {
        return failure("provider_incomplete", false, measured);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("learning_output_invalid", false, measured);
      }
      return Object.freeze({ ...measured, outcome: "succeeded", output });
    },
  });
}

export function createOpenAIAutonomousSourcingLearningAgent(
  apiKey: string,
): AutonomousSourcingLearningAgentPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousSourcingLearningAgentFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code
 * that ends the run at no cost to learn from, rather than writing learnings some
 * other way.
 */
export const unavailableAutonomousSourcingLearningAgent: AutonomousSourcingLearningAgentPort =
  Object.freeze({
    draftLearnings: async () => failure("configuration_unavailable", false),
  });
