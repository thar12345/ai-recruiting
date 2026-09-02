export type RoleBrainGenerationActionErrorCode =
  "conflict" | "not_found" | "transcript_not_found" | "unavailable";

export type RoleBrainGenerationActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ jobId: string; status: "success" }>
  | Readonly<{
      code: RoleBrainGenerationActionErrorCode;
      status: "error";
    }>;

export const idleRoleBrainGenerationActionState = Object.freeze({
  status: "idle",
} as const satisfies RoleBrainGenerationActionState);
