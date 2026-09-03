export type CompanyBrainEditActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: "conflict" | "invalid" | "no_op" | "not_found" | "unavailable";
      status: "error";
    }>
  | Readonly<{
      status: "success";
      versionId: string;
      versionNumber: number;
    }>;

export const idleCompanyBrainEditActionState: CompanyBrainEditActionState =
  Object.freeze({ status: "idle" });
