import type { SuppressionCsvErrorCode } from "@provena/application";

export type RoleIntakeField =
  | "doNotContactCsv"
  | "companyId"
  | "hiringManagerEmail"
  | "hiringManagerName"
  | "jobDescription"
  | "newCompanyDomain"
  | "newCompanyName"
  | "newCompanyTrainingUse"
  | "roleTitle"
  | "schedulingUrl"
  | "weeklyApprovalTarget";

export type RoleIntakeActionErrorCode =
  | `csv-${SuppressionCsvErrorCode}`
  | "company-already-exists"
  | "company-inactive"
  | "company-not-found"
  | "idempotency-conflict"
  | "invalid-input"
  | "jd-blocked-destination"
  | "jd-empty"
  | "jd-extraction-failed"
  | "jd-http-status"
  | "jd-invalid-url"
  | "jd-login-required"
  | "jd-redirect-limit"
  | "jd-timeout"
  | "jd-too-large"
  | "jd-unsupported-mime"
  | "unavailable";

export type RoleIntakeActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: RoleIntakeActionErrorCode;
      field: RoleIntakeField | null;
      status: "error";
      row?: number | null;
    }>;

export const idleRoleIntakeActionState = Object.freeze({
  status: "idle",
} as const satisfies RoleIntakeActionState);
