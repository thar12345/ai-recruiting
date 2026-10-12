export type CompanyDataUsePolicyField =
  "basisCode" | "documentReference" | "effectiveFrom" | "note" | "trainingUse";

export type CompanyDataUsePolicyErrorCode =
  | "company-inactive"
  | "conflict"
  | "forbidden"
  | "invalid"
  | "not-found"
  | "unavailable";

export type CompanyDataUsePolicyActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: CompanyDataUsePolicyErrorCode;
      field: CompanyDataUsePolicyField | null;
      status: "error";
    }>
  | Readonly<{ status: "success"; wasReplayed: boolean }>;

export const idleCompanyDataUsePolicyActionState = Object.freeze({
  status: "idle",
} as const satisfies CompanyDataUsePolicyActionState);
