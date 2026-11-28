export type LinkedInControlActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; outcome: "paused" | "stopping" | "stopped" }>
  | Readonly<{
      status: "error";
      code:
        | "invalid"
        | "forbidden"
        | "not_found"
        | "not_activated"
        | "conflict"
        | "incomplete"
        | "unavailable";
    }>;
export const idleLinkedInControlState: LinkedInControlActionState =
  Object.freeze({ status: "idle" });

/** Resume is never optimistic: success carries the generation the door
 * committed, and every refusal keeps the role paused. */
export type LinkedInResumeActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; generation: number }>
  | Readonly<{
      status: "error";
      code:
        | "invalid"
        | "forbidden"
        | "not_found"
        | "conflict"
        | "not_resumable"
        | "controls_in_flight"
        | "review_stale"
        | "incomplete"
        | "unavailable";
    }>;
export const idleLinkedInResumeState: LinkedInResumeActionState = Object.freeze(
  { status: "idle" },
);
