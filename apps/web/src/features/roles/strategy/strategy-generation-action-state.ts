export type StrategyGenerationActionErrorCode =
  | "active"
  | "brain_schema_unavailable"
  | "company_brain_unavailable"
  | "conflict"
  | "not_found"
  | "not_retryable"
  | "prompt_unavailable"
  | "rate_limited"
  | "retry_exhausted"
  | "retry_required"
  | "role_brain_not_approved"
  | "stale"
  | "strategy_current"
  | "strategy_root_missing"
  | "unavailable";

export type StrategyGenerationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ jobId: string; status: "success" }>
  | Readonly<{
      code: StrategyGenerationActionErrorCode;
      correlationId: string;
      status: "error";
    }>;

export const idleStrategyGenerationActionState = Object.freeze({
  status: "idle",
} as const satisfies StrategyGenerationActionState);
