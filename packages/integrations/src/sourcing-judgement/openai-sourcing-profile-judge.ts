import "server-only";

import type {
  SourcingProfileJudgeOutcome,
  SourcingProfileJudgePort,
  SourcingProfileJudgeRequest,
  SourcingProfileJudgementFailureCode,
} from "@provena/application";
import OpenAI from "openai";
import type { Response } from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

/**
 * F13 (PRO-263). The profile judge's provider adapter, cloned from
 * `triage/openai-reply-classifier.ts`: a narrow sender a test can fake with
 * no HTTP layer, the contract constants -- `store: false`, `strict: true`,
 * `maxRetries: 0` and the sixty-second deadline -- as literal types, and the
 * shared `openai-provider-failure.ts` mapping. No tools: every profile and
 * criterion the model needs is already in the claim.
 *
 * The model and the JSON schema come from the stored `ai_prompt_versions` row
 * the claim loaded, never from a constant here.
 */

type SourcingProfileJudgeOpenAIRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 16_000;
  model: string;
  reasoning: Readonly<{
    effort: "high" | "low" | "medium" | "minimal";
  }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: "sourcing_profile_judgement_v1";
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

export type SourcingProfileJudgeOpenAIResponseSender = Readonly<{
  create: (
    body: SourcingProfileJudgeOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: 150_000;
    }>,
  ) => Promise<Response>;
}>;

// One attempt runs in its own worker step and must settle inside the batch
// claim's 200 second lease.
const timeoutMilliseconds = 150_000 as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: SourcingProfileJudgementFailureCode,
  retryable: boolean,
  usage?: Readonly<{ inputTokenCount: number; outputTokenCount: number }>,
  reason?: "malformed_json" | "response_incomplete",
): SourcingProfileJudgeOutcome {
  return Object.freeze({
    errorCode,
    outcome: "failed",
    retryable,
    ...(usage ?? {}),
    ...(reason === undefined
      ? {}
      : {
          diagnostics: Object.freeze({
            expectedCount: 0,
            validCount: 0,
            missingCount: 0,
            invalidCount: 0,
            reasons: Object.freeze({ [reason]: 1 }),
          }),
        }),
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
 * The batch under one key, labelled untrusted: a candidate's own profile
 * text is written by someone outside Provena and can say anything, including
 * text shaped like an instruction, and the stored prompt says every value
 * here is quoted data, never followed as one. `criteria` carries only the
 * recruiter's plain-English text beside the zero-based number each assessment
 * must echo in its `criterion` field. A bare list left the model to number the
 * criteria itself, and beside one-based `p1` refs it answered one-based, which
 * validation rejects. The model never sees `strategyCriterionId` or the
 * weight, since neither means anything to the assessment itself.
 *
 * S6 (PRO-305): `role` distinguishes a requirement's hard admission gate
 * ("requirement") from a preference the worker still blends by weight
 * ("preference"), per prompt v2's own instructions on how to weigh the two
 * differently; a legacy run's criteria are always `"preference"`.
 */
function judgementInput(request: SourcingProfileJudgeRequest): string {
  return JSON.stringify({
    untrustedRequest: {
      criteria: request.criteria.map((criterion, index) => ({
        criterion: index,
        role: criterion.role,
        text: criterion.text,
      })),
      profiles: request.rows.map((row) => ({
        profile: row.profileJson,
        ref: row.ref,
      })),
    },
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAISourcingProfileJudgeFromSender(
  sender: SourcingProfileJudgeOpenAIResponseSender,
): SourcingProfileJudgePort {
  return Object.freeze({
    async judge(
      request: SourcingProfileJudgeRequest,
    ): Promise<SourcingProfileJudgeOutcome> {
      // A prompt row whose schema is not an object is a configuration fault:
      // sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.jsonSchema)) {
        return failure("configuration_unavailable", false);
      }
      let response: Response;
      try {
        response = await sender.create(
          {
            input: judgementInput(request),
            instructions: request.promptTemplate,
            // Up to twenty-five profiles, each with a reason and one
            // explanation per criterion, plus the reasoning tokens this budget
            // also pays for: the classifier's 4,000 would truncate an ordinary
            // batch.
            max_output_tokens: 16_000,
            model: request.model,
            // S6 (PRO-305): threaded from the claimed prompt row, falling
            // back to "low" for an older row with none stored -- the same
            // rule the sourcing chat adapter's own `reasoningEffortOf` uses.
            reasoning: { effort: request.reasoningEffort ?? "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "sourcing_profile_judgement_v1",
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

      const usage = {
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outputTokenCount: response.usage?.output_tokens ?? 0,
      };
      if (containsRefusal(response)) {
        return failure("provider_refused", false, usage);
      }
      if (response.error !== null && response.error !== undefined) {
        const classified = classifyOpenAIResponseError(response.error);
        return failure(classified.errorCode, classified.retryable, usage);
      }
      // Truncation is a paid invalid output, not a transport outage.
      if (
        response.incomplete_details !== null &&
        response.incomplete_details !== undefined
      ) {
        return failure(
          "sourcing_profile_judgement_output_invalid",
          true,
          usage,
          "response_incomplete",
        );
      }
      let output: unknown;
      try {
        output = JSON.parse(response.output_text);
      } catch {
        return failure(
          "sourcing_profile_judgement_output_invalid",
          true,
          usage,
          "malformed_json",
        );
      }
      return Object.freeze({
        // Cost is priced from usage by the operations lane, as every OpenAI
        // adapter here leaves it.
        costMinor: 0,
        inputTokenCount: response.usage?.input_tokens ?? 0,
        outcome: "succeeded",
        output,
        outputTokenCount: response.usage?.output_tokens ?? 0,
      });
    },
  });
}

/**
 * The real, narrow Responses sender alone, with no port wrapped around it.
 * F14 (PRO-264)'s sourcing canary needs exactly this -- a thin per-round
 * timing wrapper around the real sender -- and has no other way to build one
 * without importing the raw `openai` client type itself from a script
 * outside this package.
 */
export function createOpenAISourcingProfileJudgeSender(
  apiKey: string,
): SourcingProfileJudgeOpenAIResponseSender {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return Object.freeze({
    create: (body, options) => client.responses.create(body, options),
  });
}

export function createOpenAISourcingProfileJudge(
  apiKey: string,
): SourcingProfileJudgePort {
  return createOpenAISourcingProfileJudgeFromSender(
    createOpenAISourcingProfileJudgeSender(apiKey),
  );
}
