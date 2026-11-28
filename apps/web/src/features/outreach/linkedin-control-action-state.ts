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
