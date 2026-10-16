export type CompanyLogoErrorCode =
  | "company-inactive"
  | "conflict"
  | "forbidden"
  | "invalid"
  | "not-found"
  | "too-large"
  | "unavailable"
  | "unsupported";

export type CompanyLogoActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ code: CompanyLogoErrorCode; status: "error" }>
  | Readonly<{ lockVersion: string; status: "success" }>;

export const idleCompanyLogoActionState = Object.freeze({
  status: "idle",
} as const satisfies CompanyLogoActionState);
