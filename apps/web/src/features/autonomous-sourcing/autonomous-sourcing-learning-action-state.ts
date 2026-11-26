import type { AutonomousSourcingProtectedAttributeCategory } from "@provena/domain";

/** A line the save refused, by its position in the list that was sent. */
export type AutonomousSourcingLearningProtectedFinding = Readonly<{
  /** Zero-based position in the list as sent. */
  index: number;
  category: AutonomousSourcingProtectedAttributeCategory;
}>;

/**
 * Why a save did not store anything: a request the screen could not have made,
 * the list changing since it was read, a repeated key with another list, a list
 * that is too long for the policy, a line that names a protected attribute, is
 * blank, too long or repeated, a Role that is gone, or the database being out of
 * reach. Every refusal about a line carries its position in the list as sent.
 */
export type AutonomousSourcingLearningActionError =
  | Readonly<{
      code: "invalid" | "stale" | "conflict" | "not_found" | "unavailable";
    }>
  | Readonly<{ code: "too_many_lines"; limit: number }>
  | Readonly<{
      code: "protected_attribute";
      findings: readonly AutonomousSourcingLearningProtectedFinding[];
    }>
  | Readonly<{ code: "empty_line" | "line_too_long"; index: number }>
  | Readonly<{ code: "duplicate_line"; index: number; firstIndex: number }>;

export type AutonomousSourcingLearningActionErrorCode =
  AutonomousSourcingLearningActionError["code"];

/** What a stored save left the list as: a new version, or the list it already was. */
export type AutonomousSourcingLearningEdit = "saved" | "unchanged";

export type AutonomousSourcingLearningActionState =
  | Readonly<{ status: "idle" }>
  | (Readonly<{ status: "error" }> & AutonomousSourcingLearningActionError)
  | Readonly<{ status: "success"; edit: AutonomousSourcingLearningEdit }>;

export const idleAutonomousSourcingLearningActionState = Object.freeze({
  status: "idle",
} as const satisfies AutonomousSourcingLearningActionState);
