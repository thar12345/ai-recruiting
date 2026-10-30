export type CompanyCreationErrorCode =
  | "invalid"
  | "forbidden"
  | "duplicate"
  | "inactive"
  | "conflict"
  | "unavailable";
export type CompanyCreationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: CompanyCreationErrorCode }>
  | Readonly<{ status: "success"; companySlug: string }>;
export const idleCompanyCreationActionState = Object.freeze({
  status: "idle",
} as const);
