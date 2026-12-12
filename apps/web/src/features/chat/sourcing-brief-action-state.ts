/**
 * What the question card learns from saving an answer. It sits apart from
 * `sourcing-brief-actions.ts` so a client component can import these types
 * without pulling that module's `server-only` imports into the browser bundle.
 */

export const sourcingBriefAnswerModes = Object.freeze([
  "any",
  "companies",
  "skip",
] as const);
export type SourcingBriefAnswerMode = (typeof sourcingBriefAnswerModes)[number];

export type SaveSourcingBriefAnswerCode =
  /** The brief changed since the card was drawn: refresh and answer again. */
  | "conflict"
  | "invalid"
  | "not_found"
  /** The Role's current Role Brain is not approved, so the brief is locked. */
  | "role_brain_not_ready"
  /** A turn is running; the answer waits until it ends. */
  | "turn_running"
  | "unavailable";

export type SaveSourcingBriefAnswerState =
  | Readonly<{ status: "saved"; versionNumber: number }>
  | Readonly<{ code: SaveSourcingBriefAnswerCode; status: "error" }>;

/** What the question card learns from saving all of its answers at once. */
export type SaveSourcingBriefCardAnswersState = SaveSourcingBriefAnswerState;
