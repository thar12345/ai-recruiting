export type RoleBrainReviewActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: "conflict" | "invalid" | "not_found" | "unavailable";
      status: "error";
    }>
  | Readonly<{
      status: "success";
      versionId: string;
      versionNumber: number;
    }>;

export const idleRoleBrainReviewActionState: RoleBrainReviewActionState =
  Object.freeze({ status: "idle" });
