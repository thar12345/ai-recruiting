export type MemberMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: "added" | "already-active" | "reactivated" | "revoked";
      status: "success";
    }>
  | Readonly<{
      code: "conflict" | "invalid-email" | "last-active" | "unavailable";
      status: "error";
    }>;

export const initialMemberMutationState = Object.freeze({
  status: "idle",
} as const satisfies MemberMutationState);
