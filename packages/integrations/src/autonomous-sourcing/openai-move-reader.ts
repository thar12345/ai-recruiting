import "server-only";

import type {
  AutonomousSourcingMoveReadFailureCode,
  AutonomousSourcingMoveReadInput,
  AutonomousSourcingMoveReadOutcome,
  AutonomousSourcingMoveReaderPort,
  AutonomousSourcingMoveReadRequest,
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
 * The willingness reader's provider adapter, built the way the fit judge's is: on a narrow sender a
 * test can fake with no HTTP layer, with the contract constants -- `store: false`, `strict: true`, the
 * sender's `maxRetries: 0` and the 90 second deadline -- as literal types.
 *
 * **Facts only, no tools.** The model is given a closed list of facts with short ids and nothing of
 * the person or the Role: no name, link, photo, profile text, verdict or brief. A tool call could
 * only put text in front of the model that no stored row carries.
 *
 * The model, the template, the JSON schema and the reasoning effort come from the stored
 * `ai_prompt_versions` row the begin door loaded, never from a constant here. The input travels as
 * quoted JSON under one key and the stored prompt says it is data.
 */

type MoveReadOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  // A score, five one-line factors and a summary, plus the reasoning tokens this budget also pays for.
  max_output_tokens: 4_000;
  model: string;
  reasoning: Readonly<{ effort: "high" | "low" | "medium" | "minimal" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "autonomous_sourcing_move_read_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type AutonomousSourcingMoveReadOpenAIResponseSender = Readonly<{
  create: (
    body: MoveReadOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 90_000;
    }>,
  ) => Promise<Response>;
}>;

// One call runs inside a step of several and must settle well inside the claim's lease.
const timeoutMilliseconds = 90_000 as const;
const reasoningEfforts = ["minimal", "low", "medium", "high"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reasoningEffortOf(
  value: string | null,
): MoveReadOpenAIRequest["reasoning"]["effort"] {
  return (reasoningEfforts as readonly string[]).includes(value ?? "")
    ? (value as MoveReadOpenAIRequest["reasoning"]["effort"])
    : "medium";
}

type Measured = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  usage: ModelUsage | null;
}>;

function failure(
  errorCode: AutonomousSourcingMoveReadFailureCode,
  retryable: boolean,
  measured?: Measured,
): AutonomousSourcingMoveReadOutcome {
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

/** The whole input under one key, labelled untrusted. The ids of the facts are the model's only handles. */
function requestInput(input: AutonomousSourcingMoveReadInput): string {
  return JSON.stringify({ untrustedRequest: { facts: input.facts } });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAIAutonomousSourcingMoveReaderFromSender(
  sender: AutonomousSourcingMoveReadOpenAIResponseSender,
): AutonomousSourcingMoveReaderPort {
  return Object.freeze({
    async read(
      request: AutonomousSourcingMoveReadRequest,
    ): Promise<AutonomousSourcingMoveReadOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: requestInput(request.input),
            instructions: request.promptTemplate,
            max_output_tokens: 4_000,
            model: request.model,
            reasoning: { effort: reasoningEffortOf(request.reasoningEffort) },
            store: false,
            stream: false,
            text: {
              format: {
                name: "autonomous_sourcing_move_read_v1",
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
      // A truncated response decided nothing about the person, so the call is worth repeating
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
          "autonomous_sourcing_move_read_output_invalid",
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

export function createOpenAIAutonomousSourcingMoveReader(
  apiKey: string,
): AutonomousSourcingMoveReaderPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAIAutonomousSourcingMoveReaderFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when the key is missing. It fails closed with the code that makes the stage
 * stop and leave the results to the close, rather than reading them some other way.
 */
export const unavailableAutonomousSourcingMoveReader: AutonomousSourcingMoveReaderPort =
  Object.freeze({
    read: async () => failure("configuration_unavailable", false),
  });
