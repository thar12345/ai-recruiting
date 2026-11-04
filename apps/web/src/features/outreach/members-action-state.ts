export type MembersDismissalState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; batchId: string }>
  | Readonly<{
      status: "error";
      code:
        | "invalid_request"
        | "unavailable"
        | "not_found"
        | "archived"
        | "actor_forbidden";
    }>;

export const idleMembersDismissalState: MembersDismissalState = Object.freeze({
  status: "idle",
});

export type BounceAcknowledgementState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success" }>
  | Readonly<{
      status: "error";
      code:
        | "invalid_request"
        | "unavailable"
        | "not_found"
        | "archived"
        | "actor_forbidden"
        | "stale";
    }>;

export const idleBounceAcknowledgementState: BounceAcknowledgementState =
  Object.freeze({ status: "idle" });
