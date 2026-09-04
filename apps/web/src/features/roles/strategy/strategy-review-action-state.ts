export type StrategyReviewActionErrorCode =
  | "conflict"
  | "inactive"
  | "invalid"
  | "not_found"
  | "unavailable"
  | "unsupported"
  | "upstream_stale";

export type StrategyEditActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      outcome: "created" | "replayed";
      status: "success";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ outcome: "no_change"; status: "success" }>
  | Readonly<{
      code: StrategyReviewActionErrorCode;
      correlationId: string;
      status: "error";
    }>;

export type StrategyApprovalActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      outcome: "created" | "replayed";
      status: "success";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{
      code: StrategyReviewActionErrorCode;
      correlationId: string;
      status: "error";
    }>;

export const idleStrategyEditActionState = Object.freeze({
  status: "idle",
} as const satisfies StrategyEditActionState);

export const idleStrategyApprovalActionState = Object.freeze({
  status: "idle",
} as const satisfies StrategyApprovalActionState);
