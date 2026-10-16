import type {
  ContactEnrichmentErrorCode,
  ContactEnrichmentOutcome,
  ContactEnrichmentRequest,
} from "@provena/application";
import { z } from "zod";
import { readEnforcedContactEnrichmentMetadata } from "./metadata.ts";
import {
  contactEnrichmentRequestSchema,
  emptyContactEnrichmentValue,
  parseContactEnrichmentResponse,
} from "./response.ts";

export {
  readContactEnrichmentMetadata,
  readEnforcedContactEnrichmentMetadata,
} from "./metadata.ts";
export const crustContactResponseByteLimit = 262_144;

/** Pure wire validation shared with testkit; no transport or credential access. */
export function prepareCrustContactEnrichmentRequest(
  input: unknown,
): ContactEnrichmentRequest | null {
  const parsed = contactEnrichmentRequestSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

const insufficientCreditsSchema = z.object({
  error: z.object({ type: z.literal("insufficient_credits") }),
});

function httpFailure(status: number): ContactEnrichmentErrorCode {
  switch (status) {
    case 400:
      return "provider_invalid_request";
    case 401:
      return "provider_authentication_failed";
    case 402:
      return "provider_credits_exhausted";
    case 403:
      return "provider_not_entitled";
    case 429:
      return "provider_rate_limited";
    default:
      return status >= 500 && status <= 599
        ? "provider_unavailable"
        : "provider_response_malformed";
  }
}

/**
 * Interpret an already bounded decoded response. The real transport bounds bytes
 * before decoding; synthetic testkit fixtures use this same status/identity parser.
 * This helper cannot call a provider, construct credentials, or authorize a call.
 */
export function interpretCrustContactEnrichmentResponse(
  input: Readonly<{
    status: number;
    headers: Headers;
    body: unknown;
    profileUrl: string;
  }>,
  jitterMs = 0,
): ContactEnrichmentOutcome {
  const metadata = readEnforcedContactEnrichmentMetadata(
    input.headers,
    input.status,
    jitterMs,
  );
  if (
    !Number.isInteger(input.status) ||
    input.status < 100 ||
    input.status > 599
  ) {
    return {
      outcome: "failed",
      errorCode: "provider_response_malformed",
      metadata,
      dispatched: true,
    };
  }
  if (input.status === 404) {
    return {
      outcome: "accepted",
      value: emptyContactEnrichmentValue,
      metadata,
      dispatched: true,
    };
  }
  if (input.status < 200 || input.status >= 300) {
    const errorCode =
      input.status === 403 &&
      insufficientCreditsSchema.safeParse(input.body).success
        ? "provider_credits_exhausted"
        : httpFailure(input.status);
    return { outcome: "failed", errorCode, metadata, dispatched: true };
  }
  const value = parseContactEnrichmentResponse(input.body, input.profileUrl);
  return value
    ? { outcome: "accepted", value, metadata, dispatched: true }
    : {
        outcome: "failed",
        errorCode: "provider_response_malformed",
        metadata,
        dispatched: true,
      };
}
