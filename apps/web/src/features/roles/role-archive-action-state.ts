/**
 * What archiving a Role tells the Member. It sits apart from
 * `role-archive-actions.ts` so the client dialog can import the union without
 * pulling that module's `server-only` imports into the browser bundle.
 */

export type RoleArchiveActionErrorCode =
  | "linkedin_control_incomplete"
  | "invalid"
  | "not_found"
  | "outreach_in_flight"
  | "intro_send_in_flight"
  | "unavailable";

export type RoleArchiveActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: RoleArchiveActionErrorCode }>
  | Readonly<{ status: "success" }>;

export const idleRoleArchiveActionState = Object.freeze({
  status: "idle",
} as const satisfies RoleArchiveActionState);
