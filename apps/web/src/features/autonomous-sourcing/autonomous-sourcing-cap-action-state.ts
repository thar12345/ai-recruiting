/**
 * Why a cap was not saved: a request the form could not have made, a Role that is gone,
 * a Role that was never switched on, a cap or pause that changed since the page loaded
 * (or a repeated key with another request), or the database being out of reach.
 */
export type AutonomousSourcingCapActionErrorCode =
  | "invalid"
  | "not_found"
  | "not_switched_on"
  | "state_conflict"
  | "unavailable";

/**
 * What a saved cap did to the Role. `paused` and `unpaused` are the pause the engine's
 * own decision wrote; `deferred` says the cap is below this month's spend but a cycle or
 * build is open, so the pause waits for it to end.
 */
export type AutonomousSourcingCapSavedResult =
  "saved" | "paused" | "unpaused" | "unchanged";

export type AutonomousSourcingCapActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: AutonomousSourcingCapActionErrorCode }>
  | Readonly<{
      status: "success";
      result: AutonomousSourcingCapSavedResult;
      deferred: boolean;
    }>;

export const idleAutonomousSourcingCapActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingCapActionState);
