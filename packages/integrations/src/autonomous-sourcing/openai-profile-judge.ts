import "server-only";

import type {
  AutonomousSourcingJudgeInput,
  AutonomousSourcingJudgementFailureCode,
  AutonomousSourcingProfileJudgeOutcome,
  AutonomousSourcingProfileJudgePort,
  AutonomousSourcingProfileJudgeRequest,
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
 * The autonomous sourcing judge's provider adapter, built the way the persona
 * agent and the reply classifier are: on a narrow sender a test can fake with no
 * HTTP layer, with the contract constants -- `store: false`, `strict: true`, the
 * sender's `maxRetries: 0` and the 150 second deadline -- as literal types.
 *
 * **No tools.** The Role Brain and every profile the judge needs are already in
 * the request; a tool call could only put text in front of the model that no
 * stored row carries.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the
 * stored `ai_prompt_versions` row the begin door loaded, never from a constant
 * here. Every value in the input is untrusted: a profile is written by someone
 * outside Provena and the Role Brain by Members and an earlier model, so the input
 * travels as quoted JSON under one key and the stored prompt says it is data.
 * Nothing here adds a name, a link or an identifier to it.
 */

type JudgeOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  // Up to eight profiles, each with a reading and an excerpt for up to twenty
  // must-haves, plus the reasoning tokens this budget also pays for.
  max_output_tokens: 16_000;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" | "minimal" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "autonomous_sourcing_judgement_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type AutonomousSourcingJudgeOpenAIResponseSender = Readonly<{
  create: (
    body: JudgeOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 150_000;
    }>,
  ) => Promise<Response>;
}>;

// One attempt runs in its own step and must settle inside the claim's lease.
const timeoutMilliseconds = 150_000 as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): JudgeOpenAIRequest["reasoning"]["effort"] {
  return (reasoningEfforts as readonly string[]).includes(value ?? "")
    ? (value as JudgeOpenAIRequest["reasoning"]["effort"])
    : "medium";
}

type Measured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  usage: ModelUsage | null;
}>;

function failure(
  errorCode: AutonomousSourcingJudgementFailureCode,
  retryable: boolean,
  measured?: Measured,
): AutonomousSourcingProfileJudgeOutcome {
  return Object.freeze({
    errorCode,
    outcome: "failed",
    retryable,
    ...(measured ?? {}),
  });
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

/**
 * The whole input under one key, labelled untrusted. The ids a Role Brain item
 * and a profile go by here (`m1`, `a1`, `p1`) are the only handles the model has.
 */
function judgeInput(input: AutonomousSourcingJudgeInput): string {
  return JSON.stringify({
    untrustedRequest: {
      examples: input.examples,
      learnings: input.learnings,
      profiles: input.profiles.map((profile) => ({
        profile: profile.profile,
        ref: profile.ref,
      })),
      roleBrain: {
        antiPatterns: input.roleBrain.antiPatterns.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        locationRule: input.roleBrain.locationRule,
        mustHaves: input.roleBrain.mustHaves.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        niceToHaves: input.roleBrain.niceToHaves,
        seniority: input.roleBrain.seniority,
        targetBackgrounds: input.roleBrain.targetBackgrounds,
      },
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousSourcingProfileJudgeFromSender(
  sender: AutonomousSourcingJudgeOpenAIResponseSender,
): AutonomousSourcingProfileJudgePort {
  return Object.freeze({
    async judge(
      request: AutonomousSourcingProfileJudgeRequest,
    ): Promise<AutonomousSourcingProfileJudgeOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: judgeInput(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: 16_000,
            model: request.model,
            reasoning: { effort: reasoningEffortOf(request.reasoningEffort) },
            store: false,
            stream: false,
            text: {
              format: {
                name: "autonomous_sourcing_judgement_v1",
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
      const measured: Measured = {
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outputTokenCount: response.usage?.output_tokens ?? 0,
        usage: readResponsesUsage(response),
      };
      if (containsRefusal(response)) {
        return failure("provider_refused", false, measured);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable, measured);
      }
      // A truncated response decided nothing about the profiles, so the attempt
      // is worth repeating rather than recorded as invalid output.
      if (
        response.incomplete_details !== null &&
        response.incomplete_details !== undefined
      ) {
        return failure("provider_unavailable", true, measured);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure(
          "autonomous_sourcing_judgement_output_invalid",
          false,
          measured,
        );
      }
      return Object.freeze({
        ...measured,
        outcome: "succeeded",
        output,
      });
    },
  });
}

export function createOpenAIAutonomousSourcingProfileJudge(
  apiKey: string,
): AutonomousSourcingProfileJudgePort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousSourcingProfileJudgeFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code
 * that makes the stage stop and leave the profiles waiting, rather than judging
 * them some other way.
 */
export const unavailableAutonomousSourcingProfileJudge: AutonomousSourcingProfileJudgePort =
  Object.freeze({
    judge: async () => failure("configuration_unavailable", false),
  });
