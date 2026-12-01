import "server-only";

import type {
  AutonomousSourcingFitJudgeFailureCode,
  AutonomousSourcingFitJudgeInput,
  AutonomousSourcingFitJudgeOutcome,
  AutonomousSourcingFitJudgePort,
  AutonomousSourcingFitJudgeRequest,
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
 * The fit judge's provider adapter, built the way the batch judge's is: on a narrow sender a test can
 * fake with no HTTP layer, with the contract constants -- `store: false`, `strict: true`, the sender's
 * `maxRetries: 0` and the 150 second deadline -- as literal types.
 *
 * **One profile a call, no tools.** The brief, the persona, the lessons and the profile the judge
 * needs are already in the request; a tool call could only put text in front of the model that no
 * stored row carries.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the stored
 * `ai_prompt_versions` row the begin door loaded, never from a constant here. Every value in the
 * input is untrusted: a profile is written by someone outside Provena, and the brief and the persona
 * by Members and earlier models, so the input travels as quoted JSON under one key and the stored
 * prompt says it is data. The second turn of an attempt replays the first turn's input and answer
 * and adds one message of codes and ids that code generated; nothing here adds a name, a link or an
 * identifier to either.
 */

type FitJudgeMessage = Readonly<{
  content: string;
  role: "assistant" | "user";
}>;

type FitJudgeOpenAIRequest = Readonly<{
  input: string | FitJudgeMessage[];
  instructions: string;
  // One profile, a reading and quotes for every must-have and nice-to-have, plus the reasoning
  // tokens this budget also pays for at high effort.
  max_output_tokens: 16_000;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" | "minimal" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "autonomous_sourcing_fit_judge_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type AutonomousSourcingFitJudgeOpenAIResponseSender = Readonly<{
  create: (
    body: FitJudgeOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 150_000;
    }>,
  ) => Promise<Response>;
}>;

// One call runs inside a step and must settle inside the claim's lease.
const timeoutMilliseconds = 150_000 as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): FitJudgeOpenAIRequest["reasoning"]["effort"] {
  return (reasoningEfforts as readonly string[]).includes(value ?? "")
    ? (value as FitJudgeOpenAIRequest["reasoning"]["effort"])
    : "high";
}

type Measured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  usage: ModelUsage | null;
}>;

function failure(
  errorCode: AutonomousSourcingFitJudgeFailureCode,
  retryable: boolean,
  measured?: Measured,
): AutonomousSourcingFitJudgeOutcome {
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
 * The whole input under one key, labelled untrusted. The ids a brief item goes by here (`m1`, `n1`,
 * `a1`) are the only handles the model has.
 */
function firstTurnInput(input: AutonomousSourcingFitJudgeInput): string {
  return JSON.stringify({
    untrustedRequest: {
      brief: {
        antiPatterns: input.brief.antiPatterns.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        company: {
          sellsTo: input.brief.company.sellsTo,
          stageAndFunding: input.brief.company.stageAndFunding,
          whatTheyDo: input.brief.company.whatTheyDo,
        },
        locationRule: input.brief.locationRule,
        mustHaves: input.brief.mustHaves.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        niceToHaves: input.brief.niceToHaves.map((item) => ({
          id: item.id,
          text: item.text,
        })),
        seniority: input.brief.seniority,
        targetBackgrounds: input.brief.targetBackgrounds,
      },
      examples: input.examples.map((example) => ({
        outcome: example.outcome,
        profile: example.profile,
        rejectReasons: example.rejectReasons,
      })),
      learnings: input.learnings,
      persona: input.persona,
      profile: input.profile,
      role: { title: input.role.title },
    },
  });
}

/**
 * The second turn: the first turn's input, the answer code could not use as it stood, and one message
 * of what code rejected, by code and id only, under one key. No quote and no profile text is in the
 * repair message, because the rejections hold none.
 */
function repairTurnInput(
  input: AutonomousSourcingFitJudgeInput,
  repair: NonNullable<AutonomousSourcingFitJudgeRequest["repair"]>,
): FitJudgeMessage[] {
  return [
    { content: firstTurnInput(input), role: "user" },
    { content: JSON.stringify(repair.previousOutput), role: "assistant" },
    {
      content: JSON.stringify({
        repairRequest: {
          rejections: repair.rejections.map((rejection) => ({
            code: rejection.code,
            id: rejection.id,
            quote: rejection.quote,
            section: rejection.section,
          })),
        },
      }),
      role: "user",
    },
  ];
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousSourcingFitJudgeFromSender(
  sender: AutonomousSourcingFitJudgeOpenAIResponseSender,
): AutonomousSourcingFitJudgePort {
  return Object.freeze({
    async judge(
      request: AutonomousSourcingFitJudgeRequest,
    ): Promise<AutonomousSourcingFitJudgeOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input:
              request.repair === null
                ? firstTurnInput(request.input)
                : repairTurnInput(request.input, request.repair),
            instructions: request.promptTemplate,
            max_output_tokens: 16_000,
            model: request.model,
            reasoning: { effort: reasoningEffortOf(request.reasoningEffort) },
            store: false,
            stream: false,
            text: {
              format: {
                name: "autonomous_sourcing_fit_judge_v1",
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
      // A truncated response decided nothing about the profile, so the call is worth repeating
      // rather than recorded as invalid output.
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
          "autonomous_sourcing_fit_judge_output_invalid",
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

export function createOpenAIAutonomousSourcingFitJudge(
  apiKey: string,
): AutonomousSourcingFitJudgePort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousSourcingFitJudgeFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code that makes the stage
 * stop and leave the profiles waiting, rather than judging them some other way.
 */
export const unavailableAutonomousSourcingFitJudge: AutonomousSourcingFitJudgePort =
  Object.freeze({
    judge: async () => failure("configuration_unavailable", false),
  });
