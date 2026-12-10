import "server-only";

import type {
  CompensationModelOutcome,
  CompensationModelPort,
  CompensationModelRequest,
} from "@provena/application";
import { candidateCompensationModelOutputSchema } from "@provena/contracts";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import { readResponsesUsage } from "../openai-usage.ts";

type CompensationOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 4_000;
  model: string;
  reasoning: Readonly<{ effort: CompensationModelRequest["reasoningEffort"] }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "candidate_compensation_v1";
      schema: Readonly<Record<string, unknown>>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type CompensationOpenAIResponseSender = Readonly<{
  create: (
    body: CompensationOpenAIRequest,
    options: Readonly<{ maxRetries: 0; signal: AbortSignal; timeout: 90_000 }>,
  ) => Promise<Response>;
}>;

const unavailable = (): CompensationModelOutcome => ({
  outcome: "failed",
  code: "provider_unavailable",
});

/** One admitted paid attempt with no SDK retries. The caller settles a failure durably. */
export function createOpenAICompensationEstimatorFromSender(
  sender: CompensationOpenAIResponseSender,
): CompensationModelPort {
  return {
    async estimate(
      request: CompensationModelRequest,
    ): Promise<CompensationModelOutcome> {
      let response: Response;
      try {
        response = await sender.create(
          {
            input: JSON.stringify({
              asOfUtc: request.asOfUtc,
              untrustedProfile: request.profile,
            }),
            instructions: request.promptTemplate,
            max_output_tokens: 4_000,
            model: request.model,
            reasoning: { effort: request.reasoningEffort },
            store: false,
            stream: false,
            text: {
              format: {
                name: "candidate_compensation_v1",
                schema: request.jsonSchema,
                strict: true,
                type: "json_schema",
              },
            },
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(90_000),
            timeout: 90_000,
          },
        );
      } catch {
        return unavailable();
      }
      const usage = readResponsesUsage(response);
      if (
        response.error ||
        response.incomplete_details ||
        response.output.some(
          (item) =>
            item.type === "message" &&
            item.content.some((content) => content.type === "refusal"),
        )
      ) {
        return { outcome: "failed", code: "provider_unavailable", usage };
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return { outcome: "failed", code: "output_invalid", usage };
      }
      const parsed = candidateCompensationModelOutputSchema.safeParse(output);
      if (!parsed.success)
        return { outcome: "failed", code: "output_invalid", usage };
      return parsed.data.estimate === null
        ? { outcome: "unavailable", usage }
        : { outcome: "estimated", estimate: parsed.data.estimate, usage };
    },
  };
}

export function createOpenAICompensationEstimator(
  apiKey: string,
): CompensationModelPort {
  const client = new OpenAI({ apiKey, maxRetries: 0, timeout: 90_000 });
  return createOpenAICompensationEstimatorFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

export const unavailableCompensationEstimator: CompensationModelPort = {
  estimate: async () => ({
    outcome: "failed",
    code: "provider_unavailable",
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      reasoningTokens: 0,
      webSearchCalls: 0,
    },
  }),
};
