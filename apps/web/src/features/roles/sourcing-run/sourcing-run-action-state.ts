export type SourcingRunActionErrorCode =
  | "account_not_ready"
  | "active_exists"
  | "budget_exhausted"
  | "conflict"
  | "feedback_required"
  | "inactive"
  | "invalid"
  | "not_found"
  | "retry_unavailable"
  | "terminal"
  | "unavailable";

export type SourcingRunLifecycleActionKind =
  "cancel" | "close_with_failures" | "retry_missing";

export type SourcingRunActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      kind: "activation";
      outcome: "activated" | "replayed";
      roleLockVersion: number;
      status: "success";
    }>
  | Readonly<{
      kind: "run";
      outcome: "created" | "replayed";
      runId: string;
      runNumber: number;
      status: "success";
    }>
  | Readonly<{
      kind: SourcingRunLifecycleActionKind;
      outcome: "cancelled" | "closed" | "replayed" | "retried";
      runId: string;
      status: "success";
    }>
  | Readonly<{
      correlationId: string;
      kind: "retry_missing";
      /** The server response was unavailable; reusing the key is safe. */
      status: "unconfirmed";
    }>
  | Readonly<{
      code: SourcingRunActionErrorCode;
      correlationId: string;
      kind: "activation" | "run" | SourcingRunLifecycleActionKind;
      status: "error";
    }>;

export const idleSourcingRunActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRunActionState);
