export type CompanyClientStageField =
  "fundingTotalUsd" | "growthPercent" | "headcount" | "latestRound";

export type CompanyClientStageErrorCode =
  "conflict" | "forbidden" | "invalid" | "not-found" | "unavailable";

export type CompanyClientStageActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: CompanyClientStageErrorCode;
      field: CompanyClientStageField | null;
      status: "error";
    }>
  | Readonly<{ status: "success"; wasReplayed: boolean }>;

export const idleCompanyClientStageActionState = Object.freeze({
  status: "idle",
} as const satisfies CompanyClientStageActionState);
