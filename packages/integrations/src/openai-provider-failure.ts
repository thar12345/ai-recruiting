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

/** Classify a fulfilled Responses API error without retaining provider detail. */
export function classifyOpenAIResponseError(
  error: unknown,
): OpenAIProviderFailure {
  return (
    classifyCode(nestedCode(error)) ?? result("provider_unknown_failure", false)
  );
}
