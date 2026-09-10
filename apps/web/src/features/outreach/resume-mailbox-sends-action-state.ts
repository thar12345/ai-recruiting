export type ResumeMailboxSendsActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; sendingInboxId: string }>
  | Readonly<{
      status: "error";
      code: "invalid_request" | "not_halted" | "not_found" | "unavailable";
    }>;

export const idleResumeMailboxSendsActionState = Object.freeze({
  status: "idle",
} as const satisfies ResumeMailboxSendsActionState);
