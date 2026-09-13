import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "openai";

export type OpenAIProviderFailure = Readonly<{
  errorCode:
    | "provider_authentication_failed"
    | "provider_credits_exhausted"
    | "provider_permission_denied"
    | "provider_rate_limited"
    | "provider_timeout"
    | "provider_unavailable"
    | "provider_unknown_failure";
  retryable: boolean;
}>;

const creditErrorCodes = new Set([
  "credit_balance_exhausted",
  "organization_spend_limit_exceeded",
  "organization_usage_limit_exceeded",
  "project_spend_limit_exceeded",
]);
const rateErrorCodes = new Set(["rate_limit_exceeded", "slow_down"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function result(
  errorCode: OpenAIProviderFailure["errorCode"],
  retryable: boolean,
): OpenAIProviderFailure {
  return Object.freeze({ errorCode, retryable });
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

function classifyCode(code: string | null): OpenAIProviderFailure | null {
  if (code !== null && creditErrorCodes.has(code)) {
    return result("provider_credits_exhausted", false);
  }
  if (code !== null && rateErrorCodes.has(code)) {
    return result("provider_rate_limited", true);
  }
  if (code === "invalid_api_key") {
    return result("provider_authentication_failed", false);
  }
  if (code === "permission_denied") {
    return result("provider_permission_denied", false);
  }
  if (code === "server_error" || code === "server_is_overloaded") {
    return result("provider_unavailable", true);
  }
  return null;
}

/** Classify a thrown SDK value using status plus allowlisted nested codes only. */
export function classifyOpenAIThrownError(
  error: unknown,
): OpenAIProviderFailure {
  if (
    error instanceof APIConnectionTimeoutError ||
    error instanceof APIUserAbortError ||
    (error instanceof Error &&
      (error.name === "AbortError" || error.name === "TimeoutError"))
  ) {
    return result("provider_timeout", true);
  }
  if (error instanceof APIConnectionError) {
    return result("provider_unavailable", true);
  }
  const status =
    error instanceof APIError
      ? error.status
      : isRecord(error) && typeof error.status === "number"
        ? error.status
        : undefined;
  if (status === 401) return result("provider_authentication_failed", false);
  if (status === 403) return result("provider_permission_denied", false);
  if (status === 408) return result("provider_timeout", true);
  if (status === 409) return result("provider_unavailable", true);
  if (status === 429) {
    return (
      classifyCode(nestedCode(error)) ??
      result("provider_unknown_failure", false)
    );
  }
  if (status !== undefined && status >= 500) {
    return result("provider_unavailable", true);
  }
  return result("provider_unknown_failure", false);
}

/**
 * System error codes that fail before any request byte can reach the
 * provider: connection refused, name resolution, unreachable network, the
 * connect-phase timeout and TLS certificate verification.
 */
const connectionNotEstablishedCodes = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UND_ERR_CONNECT_TIMEOUT",
]);

export type OpenAIProviderUnavailableCause =
  | "provider_connection_lost"
  | "provider_connection_not_established"
  | "provider_http_conflict"
  | "provider_http_server_error";

/**
 * The closed cause of a thrown provider-unavailable failure. Only a failure
 * status answered by the provider, or a connection proven never established,
 * is definite; any other connection failure may follow dispatch and is lost.
 * Reads status and nested system error codes only, never messages.
 */
export function classifyOpenAIUnavailableCause(
  error: unknown,
): OpenAIProviderUnavailableCause | null {
  if (classifyOpenAIThrownError(error).errorCode !== "provider_unavailable")
    return null;
  if (error instanceof APIConnectionError) {
    let cause: unknown = error.cause;
    for (let depth = 0; depth < 4 && isRecord(cause); depth += 1) {
      if (
        typeof cause.code === "string" &&
        connectionNotEstablishedCodes.has(cause.code)
      )
        return "provider_connection_not_established";
      cause = cause.cause;
    }
    return "provider_connection_lost";
  }
  const status =
    error instanceof APIError
      ? error.status
      : isRecord(error) && typeof error.status === "number"
        ? error.status
        : undefined;
  if (status === 409) return "provider_http_conflict";
  if (status !== undefined && status >= 500)
    return "provider_http_server_error";
  return null;
}

/** Classify a fulfilled Responses API error without retaining provider detail. */
export function classifyOpenAIResponseError(
  error: unknown,
): OpenAIProviderFailure {
  return (
    classifyCode(nestedCode(error)) ?? result("provider_unknown_failure", false)
  );
}
