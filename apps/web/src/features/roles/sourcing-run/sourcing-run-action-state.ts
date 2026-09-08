export type SourcingRunActionErrorCode =
  | "account_not_ready"
  | "active_exists"
  | "conflict"
  | "feedback_required"
  | "inactive"
  | "invalid"
  | "not_found"
  | "unavailable";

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
      code: SourcingRunActionErrorCode;
      correlationId: string;
      kind: "activation" | "run";
      status: "error";
    }>;

export const idleSourcingRunActionState = Object.freeze({
  status: "idle",
} as const satisfies SourcingRunActionState);
