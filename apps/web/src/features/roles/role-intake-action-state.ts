export type RoleIntakeField =
  | "companyId"
  | "hiringManagerEmail"
  | "hiringManagerName"
  | "pastedJobDescription"
  | "roleTitle"
  | "schedulingUrl"
  | "weeklyApprovalTarget";

export type RoleIntakeActionErrorCode =
  | "company-inactive"
  | "company-not-found"
  | "idempotency-conflict"
  | "invalid-input"
  | "unavailable";

export type RoleIntakeActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: RoleIntakeActionErrorCode;
      field: RoleIntakeField | null;
      status: "error";
    }>;

export const idleRoleIntakeActionState = Object.freeze({
  status: "idle",
} as const satisfies RoleIntakeActionState);
