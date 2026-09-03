export type CompanyBrainRecoveryActionErrorCode =
  "conflict" | "not_found" | "unavailable";

export type CompanyBrainRecoveryActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ jobId: string; status: "success" }>
  | Readonly<{
      code: CompanyBrainRecoveryActionErrorCode;
      status: "error";
    }>;

export const idleCompanyBrainRecoveryActionState = Object.freeze({
  status: "idle",
} as const satisfies CompanyBrainRecoveryActionState);
