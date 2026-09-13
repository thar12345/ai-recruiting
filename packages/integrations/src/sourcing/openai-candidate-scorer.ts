import "server-only";

import {
  sourcingCandidateScoringModel,
  type CandidateScorer,
  type CandidateScoringErrorCode,
  type CandidateScoringFailureCause,
  type CandidateScoringInvocationMetadata,
  type CandidateScoringOutcome,
  type CandidateScoringRequest,
} from "@provena/application";
import {
  sourcingEvaluationInputSchema,
  sourcingEvaluationInputV2Schema,
  sourcingEvaluationModelOutputJsonSchema,
  sourcingEvaluationModelOutputSchema,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  sourcingEvaluationInputMaximumUtf8Bytes,
  sourcingEvaluationOutputTokenMaximum,
  sourcingEvaluationProfessionalEvidenceMaximum,
  sourcingScoringRequestLimits,
  type SourcingEvaluationInput,
  type SourcingEvaluationModelOutput,
} from "@provena/domain";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
  classifyOpenAIUnavailableCause,
} from "../openai-provider-failure.ts";
import { openAIJsonSchemasEqual } from "../strategy/openai-strategy-shared.ts";

export const candidateScoringOpenAIMaxOutputTokens =
  sourcingEvaluationOutputTokenMaximum;
const timeoutMilliseconds = 30_000 as const;
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;

export type OpenAICandidateScoringResponseSender = Readonly<{
  create: (
    body: ResponseCreateParamsNonStreaming,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: number;
    }>,
  ) => Promise<Response>;
}>;

const unknownMetadata = Object.freeze({
  inputTokenCount: null,
  outputTokenCount: null,
  providerResponseId: null,
  usageMeasurementStatus: "unknown" as const,
} satisfies CandidateScoringInvocationMetadata);

function failure(
  errorCode: CandidateScoringErrorCode,
  dispatched: boolean,
  metadata: CandidateScoringInvocationMetadata = unknownMetadata,
  invalidOutput?: unknown,
  failureCause?: CandidateScoringFailureCause,
): CandidateScoringOutcome {
  return Object.freeze({
    ...metadata,
    dispatched,
    errorCode,
    ...(failureCause === undefined ? {} : { failureCause }),
    ...(invalidOutput === undefined ? {} : { invalidOutput }),
    outcome: "failed" as const,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invocationMetadata(
  response: Response,
): CandidateScoringInvocationMetadata {
  const providerResponseId =
    typeof response.id === "string" &&
    response.id.trim() === response.id &&
    response.id.length >= 1 &&
    response.id.length <= 255
      ? response.id
      : null;
  const inputTokenCount = response.usage?.input_tokens;
  const outputTokenCount = response.usage?.output_tokens;
  const measured =
    Number.isSafeInteger(inputTokenCount) &&
    (inputTokenCount ?? -1) >= 0 &&
    (inputTokenCount ?? maximumPersistedTokenCount + 1) <=
      maximumPersistedTokenCount &&
    Number.isSafeInteger(outputTokenCount) &&
    (outputTokenCount ?? -1) >= 0 &&
    (outputTokenCount ?? maximumPersistedTokenCount + 1) <=
      maximumPersistedTokenCount &&
    (inputTokenCount ?? maximumPostgresInteger) +
      (outputTokenCount ?? maximumPostgresInteger) <=
      maximumPostgresInteger;
  return Object.freeze({
    inputTokenCount: measured ? (inputTokenCount ?? 0) : null,
    outputTokenCount: measured ? (outputTokenCount ?? 0) : null,
    providerResponseId,
    usageMeasurementStatus: measured ? "measured" : "unknown",
  });
}

function outputDisposition(
  response: Response,
): "invalid" | "refused" | "structured" {
  if (!Array.isArray(response.output)) return "invalid";
  let messageCount = 0;
  let outputTextCount = 0;
  for (const item of response.output) {
    if (!isRecord(item) || typeof item.type !== "string") return "invalid";
    if (item.type === "reasoning") continue;
    if (item.type !== "message" || !Array.isArray(item.content))
      return "invalid";
    messageCount += 1;
    for (const content of item.content) {
      if (!isRecord(content) || typeof content.type !== "string")
        return "invalid";
      if (content.type === "refusal") return "refused";
      if (content.type !== "output_text") return "invalid";
      outputTextCount += 1;
    }
  }
  return messageCount === 1 && outputTextCount === 1 ? "structured" : "invalid";
}

function responseFailure(
  response: Response,
  metadata: CandidateScoringInvocationMetadata,
): CandidateScoringOutcome | null {
  if (response.error !== null && response.error !== undefined) {
    const classified = classifyOpenAIResponseError(response.error);
    // A fulfilled response may already carry usage, so its server error is
    // never treated as the definite, unbilled answer a retry needs.
    return failure(
      classified.errorCode,
      true,
      metadata,
      undefined,
      classified.errorCode === "provider_unavailable"
        ? "provider_response_server_error"
        : undefined,
    );
  }
  if (
    response.status === "incomplete" ||
    (response.incomplete_details !== null &&
      response.incomplete_details !== undefined)
  )
    return failure(
      "provider_incomplete",
      true,
      metadata,
      undefined,
      response.incomplete_details?.reason === "max_output_tokens"
        ? "provider_output_token_limit"
        : undefined,
    );
  if (response.status !== "completed")
    return failure("provider_unknown_failure", true, metadata);
  const disposition = outputDisposition(response);
  if (disposition === "refused")
    return failure("provider_refused", true, metadata);
  if (disposition === "invalid")
    return failure(
      "sourcing_scoring_output_invalid",
      true,
      metadata,
      undefined,
      "sourcing_scoring_output_shape_invalid",
    );
  return null;
}

/**
 * The exact reviewed evaluation input: schema 1 under scoring policy 1, or
 * schema 2 (pinned evidence scope and derived tenure) under scoring policy 2.
 */
function reviewedEvaluationInput(
  value: unknown,
): SourcingEvaluationInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const version = (value as { schemaVersion?: unknown }).schemaVersion;
  const parsed =
    version === 2
      ? sourcingEvaluationInputV2Schema.safeParse(value)
      : sourcingEvaluationInputSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * A request past a bound it is measured against: the complete envelope, the
 * provider request (instructions plus input) or the reviewed evidence-field
 * count. It is its own closed failure, never missing configuration.
 */
function exceedsRequestBounds(
  request: CandidateScoringRequest,
  parsedInput: unknown,
): boolean {
  const evidence = isRecord(parsedInput)
    ? parsedInput.professionalEvidence
    : undefined;
  return (
    request.completeEnvelopeUtf8ByteCount >
      sourcingEvaluationInputMaximumUtf8Bytes ||
    new TextEncoder().encode(
      request.prompt.template + request.inputCanonicalJson,
    ).length > sourcingEvaluationInputMaximumUtf8Bytes ||
    (Array.isArray(evidence) &&
      evidence.length > sourcingEvaluationProfessionalEvidenceMaximum)
  );
}

function reviewRequest(
  request: CandidateScoringRequest,
): "input_too_large" | "reviewed" | "unreviewed" {
  let parsedInput: unknown;
  try {
    parsedInput = JSON.parse(request.inputCanonicalJson);
  } catch {
    return "unreviewed";
  }
  if (
    !Number.isSafeInteger(request.completeEnvelopeUtf8ByteCount) ||
    request.completeEnvelopeUtf8ByteCount <= 0
  )
    return "unreviewed";
  if (exceedsRequestBounds(request, parsedInput)) return "input_too_large";
  const limits = sourcingScoringRequestLimits(
    request.limits.maximumOutputTokens,
    request.limits.requestTimeoutMilliseconds,
  );
  return limits !== null &&
    limits.claimLeaseSeconds === request.limits.claimLeaseSeconds &&
    request.prompt.model === sourcingCandidateScoringModel &&
    request.prompt.schemaVersion === 1 &&
    request.prompt.template.length > 0 &&
    request.prompt.template ===
      request.prompt.template.trim().normalize("NFC") &&
    openAIJsonSchemasEqual(
      request.prompt.outputSchema,
      sourcingEvaluationModelOutputJsonSchema,
    ) &&
    reviewedEvaluationInput(parsedInput) !== null &&
    canonicalStrategyJson(parsedInput) === request.inputCanonicalJson &&
    new TextEncoder().encode(
      request.prompt.template + request.inputCanonicalJson,
    ).length <= request.completeEnvelopeUtf8ByteCount
    ? "reviewed"
    : "unreviewed";
}

/** Unknown positive findings require an application-owned evidence caveat. */
function withLimitedEvidenceCaveat(
  input: SourcingEvaluationInput,
  output: SourcingEvaluationModelOutput,
): SourcingEvaluationModelOutput {
  const positiveIds = new Set(
    input.criteria
      .filter((criterion) => criterion.effect === "positive")
      .map((criterion) => criterion.id),
  );
  if (
    !output.assessments.some(
      (assessment) =>
        positiveIds.has(assessment.criterionId) &&
        assessment.outcome === "unknown",
    ) ||
    /(?:insufficient|limited) evidence|manual review/iu.test(output.reason.text)
  )
    return output;

  // Preserve every finding, citation and substantive word. The ordinary schema
  // and domain checks still decide acceptance, including the sentence budget.
  const normalized = sourcingEvaluationModelOutputSchema.safeParse({
    ...output,
    reason: {
      ...output.reason,
      text: `${output.reason.text.replace(/[.!?]$/u, "")}; limited evidence.`,
    },
  });
  return normalized.success ? normalized.data : output;
}

/** Build the A5 scorer around an injected Responses sender. */
export function createOpenAICandidateScorerFromSender(
  sender: OpenAICandidateScoringResponseSender,
): CandidateScorer {
  return Object.freeze({
    configured: true,
    provider: "openai" as const,
    async score(request: CandidateScoringRequest) {
      const review = reviewRequest(request);
      if (review === "input_too_large")
        return failure("input_too_large", false);
      if (review !== "reviewed")
        return failure("provider_not_configured", false);
      const limits = request.limits;
      let response: Response;
      try {
        response = await sender.create(
          {
            background: false,
            input: request.inputCanonicalJson,
            instructions: request.prompt.template,
            max_output_tokens: limits.maximumOutputTokens,
            model: request.prompt.model,
            reasoning: { effort: "low" },
            store: false,
            stream: false,
            text: {
              format: {
                name: "candidate_scoring_v1",
                schema: sourcingEvaluationModelOutputJsonSchema,
                strict: true,
                type: "json_schema",
              },
            },
            tool_choice: "none",
            tools: [],
            truncation: "disabled",
          },
          {
            maxRetries: 0,
            signal: AbortSignal.timeout(limits.requestTimeoutMilliseconds),
            timeout: limits.requestTimeoutMilliseconds,
          },
        );
      } catch (error) {
        const errorCode = classifyOpenAIThrownError(error).errorCode;
        // The SDK raises a connection error only when fetch rejects before any
        // response header, so a lost connection carries no usage or response
        // id. An elapsed deadline follows dispatch and stays ambiguous.
        const cause =
          errorCode === "provider_timeout"
            ? "provider_deadline_exceeded"
            : classifyOpenAIUnavailableCause(error);
        return failure(
          errorCode,
          cause !== "provider_connection_not_established",
          unknownMetadata,
          undefined,
          cause ?? undefined,
        );
      }

      const metadata = invocationMetadata(response);
      const failed = responseFailure(response, metadata);
      if (failed !== null) return failed;
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(response.output_text);
      } catch {
        return failure(
          "sourcing_scoring_output_invalid",
          true,
          metadata,
          undefined,
          "sourcing_scoring_output_not_json",
        );
      }
      const parsed = sourcingEvaluationModelOutputSchema.safeParse(parsedJson);
      if (!parsed.success)
        return failure(
          "sourcing_scoring_output_invalid",
          true,
          metadata,
          parsedJson,
          "sourcing_scoring_output_schema_invalid",
        );
      // reviewedRequest already proved this exact schema 1 or 2 input; never
      // throw after a dispatched, billed call.
      const input = reviewedEvaluationInput(
        JSON.parse(request.inputCanonicalJson),
      );
      return Object.freeze({
        ...metadata,
        dispatched: true as const,
        outcome: "succeeded" as const,
        output:
          input === null
            ? parsed.data
            : withLimitedEvidenceCaveat(input, parsed.data),
      });
    },
  });
}

/** The production Responses sender, with SDK retries disabled. */
export function createOpenAICandidateScoringResponseSender(
  apiKey: string,
): OpenAICandidateScoringResponseSender {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: timeoutMilliseconds,
  });
  return Object.freeze({
    create: (body, options) => client.responses.create(body, options),
  });
}

/** Construct the production OpenAI client only at the server composition root. */
export function createOpenAICandidateScorer(apiKey: string): CandidateScorer {
  return createOpenAICandidateScorerFromSender(
    createOpenAICandidateScoringResponseSender(apiKey),
  );
}
