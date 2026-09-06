export type RoleBrainDiffActionErrorCode =
  | "conflict"
  | "not_found"
  | "not_retryable"
  | "pending"
  | "retry_exhausted"
  | "stale"
  | "transcript_not_newer"
  | "unavailable";

export type RoleBrainDiffActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      action: "applied" | "decided" | "requested" | "retried";
      status: "success";
    }>
  | Readonly<{
      code: RoleBrainDiffActionErrorCode;
      status: "error";
    }>;

export const idleRoleBrainDiffActionState = Object.freeze({
  status: "idle",
} as const satisfies RoleBrainDiffActionState);
