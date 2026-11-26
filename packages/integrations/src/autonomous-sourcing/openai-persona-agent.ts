import "server-only";

import type {
  AutonomousSourcingPersonaAgentInput,
  AutonomousSourcingPersonaAgentOutcome,
  AutonomousSourcingPersonaAgentPort,
  AutonomousSourcingPersonaFailureCode,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage } from "../openai-usage.ts";

/**
 * The persona agent's provider adapter, built the way the reply classifier is:
 * on a narrow sender a test can fake with no HTTP layer, with the contract
 * constants -- `store: false`, `strict: true`, the sender's `maxRetries: 0` and
 * the thirty-second deadline -- as literal types.
 *
 * **No tools.** The Role Brain text is already in PostgreSQL and the company is
 * already identified; a tool call could only put text in front of the model that
 * no stored row carries.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the
 * stored `ai_prompt_versions` row the begin door loaded, never from a constant
 * here. Every value in the input is untrusted: the Role Brain is written by
 * Members and by an earlier model, so the input travels as quoted JSON under one
 * key and the stored prompt says it is data.
 */

type PersonaAgentOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 2_000;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" | "minimal" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "autonomous_sourcing_persona_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type AutonomousSourcingPersonaOpenAIResponseSender = Readonly<{
  create: (
    body: PersonaAgentOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 30_000 as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): PersonaAgentOpenAIRequest["reasoning"]["effort"] {
  return (reasoningEfforts as readonly string[]).includes(value ?? "")
    ? (value as PersonaAgentOpenAIRequest["reasoning"]["effort"])
    : "low";
}

function failure(
  errorCode: AutonomousSourcingPersonaFailureCode,
  retryable: boolean,
): AutonomousSourcingPersonaAgentOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

/**
 * The feedback goes under the same key only when there is some: the previous
 * persona, the clusters of rejects with the persona fields each points at, and
 * the learnings lines. A request without any is the request the first prompt was
 * written for, byte for byte.
 */
function feedbackOf(
  feedback: AutonomousSourcingPersonaAgentInput["feedback"],
): Readonly<{ feedback: unknown }> | Readonly<Record<string, never>> {
  if (
    feedback.previousPersona === null &&
    feedback.rejectClusters.length === 0 &&
    feedback.learnings.length === 0
  ) {
    return {};
  }
  return {
    feedback: {
      learnings: feedback.learnings,
      previousPersona: feedback.previousPersona,
      rejectClusters: feedback.rejectClusters.map((cluster) => ({
        direction: cluster.direction,
        fields: cluster.fields,
        ofRejects: cluster.ofRejects,
        reason: cluster.reason,
        rejects: cluster.rejects,
      })),
    },
  };
}

/** The whole input under one key, labelled untrusted. */
function personaInput(input: AutonomousSourcingPersonaAgentInput): string {
  const items = (
    list: AutonomousSourcingPersonaAgentInput["roleBrain"]["mustHave"],
  ) => list.map((item) => ({ itemId: item.itemId, text: item.text }));
  return JSON.stringify({
    untrustedRequest: {
      ...feedbackOf(input.feedback),
      roleBrain: {
        locationRule: items(input.roleBrain.locationRule),
        mustHave: items(input.roleBrain.mustHave),
        seniority: items(input.roleBrain.seniority),
        targetBackground: items(input.roleBrain.targetBackground),
      },
      roleTitle: input.roleTitle,
      targetCompany: {
        domain: input.targetCompany.domain,
        name: input.targetCompany.name,
      },
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousSourcingPersonaAgentFromSender(
  sender: AutonomousSourcingPersonaOpenAIResponseSender,
): AutonomousSourcingPersonaAgentPort {
  const agent: AutonomousSourcingPersonaAgentPort = {
    async draftPersona(
      request,
    ): Promise<AutonomousSourcingPersonaAgentOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: personaInput(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: 2_000,
            model: request.model,
            reasoning: { effort: reasoningEffortOf(request.reasoningEffort) },
            store: false,
            stream: false,
            text: {
              format: {
                name: "autonomous_sourcing_persona_v1",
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

      if (containsRefusal(response)) {
        return failure("provider_refused", false);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable);
      }
      // A truncated response decided nothing about the persona, so the attempt
      // is worth repeating rather than recorded as invalid output.
      if (
        response.incomplete_details !== null &&
        response.incomplete_details !== undefined
      ) {
        return failure("provider_unavailable", true);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("persona_output_invalid", false);
      }
      return Object.freeze({
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
        usage: readResponsesUsage(response),
      });
    },
  };
  return Object.freeze(agent);
}

export function createOpenAIAutonomousSourcingPersonaAgent(
  apiKey: string,
): AutonomousSourcingPersonaAgentPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousSourcingPersonaAgentFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code
 * that makes the stage stop and leave the companies waiting, rather than
 * writing a persona some other way.
 */
export const unavailableAutonomousSourcingPersonaAgent: AutonomousSourcingPersonaAgentPort =
  Object.freeze({
    draftPersona: async () => failure("configuration_unavailable", false),
  });
