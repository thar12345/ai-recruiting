/**
 * Template lifted and trimmed from
 * packages/integrations/src/triage/openai-reply-classifier.ts.
 *
 * Replace every `Example` name, keep the shape: a narrow sender, literal
 * contract constants, untrusted text under one key, error classification
 * through the shared module, and three exports (createXFromSender, createX,
 * unavailableX). Real file location: packages/integrations/src/<provider>/.
 * Copy the exports map entry into packages/integrations/package.json.
 */
import "server-only";

import type {
  ExampleFailureCode,
  ExampleOutcome,
  ExamplePort,
  ExampleRequest,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

/**
 * Contract constants are literal types, so a test and the compiler both see
 * them. The model and the JSON schema come from the stored prompt row the
 * claim loaded (request.model, request.jsonSchema), never from a constant.
 */
type ExampleOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 1_000;
  model: string;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "example_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type ExampleOpenAIResponseSender = Readonly<{
  create: (
    body: ExampleOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 30_000 as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: ExampleFailureCode,
  retryable: boolean,
): ExampleOutcome {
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
 * Everything a person outside Provena wrote goes under one key. The stored
 * prompt says every value here is quoted data, and this shape makes that true.
 */
function exampleInput(request: ExampleRequest): string {
  return JSON.stringify({
    untrustedRequest: {
      // Name each field. Never spread the request object.
      text: request.input.text,
    },
  });
}

/** 1. Narrow sender: a test fakes `create` with no HTTP layer. */
export function createExampleFromSender(
  sender: ExampleOpenAIResponseSender,
): ExamplePort {
  return Object.freeze({
    async run(request: ExampleRequest): Promise<ExampleOutcome> {
      // A schema that is not an object is a configuration fault. Sending it
      // would ask the provider to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: exampleInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 1_000,
            model: request.model,
            store: false,
            stream: false,
            text: {
              format: {
                name: "example_v1",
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
      // A truncated response decided nothing, so the attempt is worth
      // repeating rather than recorded as invalid output.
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
        return failure("example_output_invalid", false);
      }
      // The adapter does not validate the shape. The application runs
      // schema.safeParse(output) against the packages/contracts schema.
      return Object.freeze({
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
      });
    },
  });
}

/** 2. Real factory. The composition root passes the key; this file never reads env. */
export function createExample(apiKey: string): ExamplePort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createExampleFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/** 3. What the worker holds when the key is missing or the gate is off. */
export const unavailableExample: ExamplePort = Object.freeze({
  run: async () => failure("configuration_unavailable", false),
});
