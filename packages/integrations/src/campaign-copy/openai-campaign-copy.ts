import "server-only";

import type {
  CampaignCopyDraftOutcome,
  CampaignCopyDraftRequest,
  CampaignCopyDrafterPort,
} from "@provena/application";
import OpenAI, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
} from "openai";
import type { Response } from "openai/resources/responses/responses";

/**
 * The drafting agent's provider adapter.
 *
 * Built on a narrow sender rather than on the SDK client so a test can inject a
 * fake with no HTTP layer, following `openai-role-brain.ts`. The request type is
 * literal where the contract is a constant -- `store: false`, `strict: true`,
 * and the sender's `maxRetries: 0` -- so a change to either is a type error
 * before it is a test failure.
 *
 * **No tools.** Unlike Company Brain research, nothing here is looked up: every
 * input is already in PostgreSQL, and the required web search that capability
 * uses is specific to it rather than a house style. A tool call here could only
 * put text into the copy that no source carries, which the grounding validator
 * would then have to catch.
 *
 * The model and the JSON schema come from the stored `ai_prompt_versions` row
 * that the claim loaded. Nothing about the prompt is a constant in this file.
 */

type CampaignCopyOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 4_000;
  model: string;
  reasoning: Readonly<{ effort: "low" }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: string;
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type CampaignCopyOpenAIResponseSender = Readonly<{
  create: (
    body: CampaignCopyOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 30_000;
    }>,
  ) => Promise<Response>;
}>;

const timeoutMilliseconds = 30_000 as const;

const creditErrorCodes = new Set([
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
]);
const rateErrorCodes = new Set([
  "rate_limit_exceeded",
  "request_rate_limit_exceeded",
  "requests_rate_limit_exceeded",
  "slow_down",
  "token_rate_limit_exceeded",
  "tokens_rate_limit_exceeded",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: Extract<
    CampaignCopyDraftOutcome,
    { outcome: "failed" }
  >["errorCode"],
  retryable: boolean,
): CampaignCopyDraftOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function nestedCode(value: unknown): string | null {
  if (!isRecord(value)) return null;
  if (typeof value.code === "string") return value.code;
  if (isRecord(value.error) && typeof value.error.code === "string") {
    return value.error.code;
  }
  if (
    isRecord(value.body) &&
    isRecord(value.body.error) &&
    typeof value.body.error.code === "string"
  ) {
    return value.body.error.code;
  }
  return null;
}

/**
 * The failure taxonomy of `architecture.md` §5.5, which follows A3's rather
 * than A2's: credit exhaustion is its own visible state and must not collapse
 * into rate limiting, because "top up the account" and "wait" are different
 * instructions to a CPL who is watching a card.
 */
function classifyError(error: unknown): CampaignCopyDraftOutcome {
  if (
    error instanceof APIConnectionTimeoutError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  ) {
    return failure("provider_timeout", true);
  }
  if (error instanceof APIConnectionError) {
    return failure("provider_unavailable", true);
  }
  const status =
    error instanceof APIError
      ? error.status
      : isRecord(error) && typeof error.status === "number"
        ? error.status
        : undefined;
  if (status === 401) {
    return failure("provider_authentication_failed", false);
  }
  if (status === 403) return failure("provider_permission_denied", false);
  if (status === 408) return failure("provider_timeout", true);
  if (status === 429) {
    const code = nestedCode(error);
    if (code !== null && creditErrorCodes.has(code)) {
      return failure("provider_credits_exhausted", false);
    }
    if (code !== null && rateErrorCodes.has(code)) {
      return failure("provider_rate_limited", true);
    }
    return failure("provider_unknown_failure", false);
  }
  if (status !== undefined && status >= 500) {
    return failure("provider_unavailable", true);
  }
  return failure("provider_unknown_failure", false);
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

/**
 * Everything the model is shown, wrapped and labelled as untrusted quoted data
 * the way `transcriptInput` wraps transcript lines. A Company Brain item can
 * carry text scraped from the public web and a job description is
 * operator-pasted, so neither may be read as instruction; the stored prompt
 * says so, and this shape is what makes that sentence true.
 *
 * The redraft complaint travels here rather than in the event, and it is the
 * CPL's own words: it is quoted under its own key so a model cannot mistake it
 * for a source that licenses a new claim.
 */
function draftInput(request: CampaignCopyDraftRequest): string {
  return JSON.stringify({
    untrustedRequest: {
      company: request.company,
      jobDescription: request.jobDescription,
      redraft:
        request.redraftFeedback === null
          ? null
          : {
              complaints: request.redraftFeedback.complaints,
              stepPosition: request.baseStepPosition,
              whatIsWrong: request.redraftFeedback.note,
              whatIsWanted: request.redraftFeedback.wanted,
            },
      requestedDayOffsets: request.requestedDayOffsets,
      roleTitle: request.roleTitle,
      scope: request.scope,
      sources: request.sources.map((line) => ({
        kind: line.kind,
        ordinal: line.ordinal,
        section: line.section,
        text: line.text,
      })),
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAICampaignCopyDrafterFromSender(
  sender: CampaignCopyOpenAIResponseSender,
): CampaignCopyDrafterPort {
  return Object.freeze({
    async draft(
      request: CampaignCopyDraftRequest,
    ): Promise<CampaignCopyDraftOutcome> {
      // A prompt row whose schema is not an object is a configuration fault,
      // not a provider one: sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: draftInput(request),
            instructions: request.promptTemplate,
            max_output_tokens: 4_000,
            model: request.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: `campaign_copy_generation_v${request.schemaVersion}`,
                schema: request.outputSchema,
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
        return classifyError(error);
      }

      if (containsRefusal(response)) {
        return failure("provider_refused", false);
      }
      if (response.error !== null) {
        const code = nestedCode(response.error);
        if (code !== null && creditErrorCodes.has(code)) {
          return failure("provider_credits_exhausted", false);
        }
        if (code !== null && rateErrorCodes.has(code)) {
          return failure("provider_rate_limited", true);
        }
        return failure("provider_unavailable", true);
      }
      // A truncated response is not invalid output: nothing was decided about
      // the copy, so the attempt is worth repeating.
      if (response.incomplete_details !== null) {
        return failure("provider_unavailable", true);
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure("campaign_copy_output_invalid", false);
      }
      return Object.freeze({
        // Cost is priced from usage by the operations lane rather than guessed
        // here, the way both Brain adapters leave it.
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
      });
    },
  });
}

export function createOpenAICampaignCopyDrafter(
  apiKey: string,
): CampaignCopyDrafterPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return createOpenAICampaignCopyDrafterFromSender({
    create: (body, options) => client.responses.create(body, options),
  });
}

/**
 * What the worker holds when no key is configured. It fails closed with the
 * state the card names, rather than leaving a draft running forever.
 */
export const unavailableCampaignCopyDrafter: CampaignCopyDrafterPort =
  Object.freeze({
    draft: async () => failure("configuration_unavailable", false),
  });
