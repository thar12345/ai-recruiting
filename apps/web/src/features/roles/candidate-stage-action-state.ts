import type { CandidateStageTarget } from "@provena/domain";

/**
 * What recording a post-introduction stage tells the Member.
 *
 * It exists apart from `candidate-stage-actions.ts` so client components can
 * import the union without pulling that module's `server-only` imports into
 * the browser bundle.
 */

export type CandidateStageActionErrorCode =
  | "invalid"
  | "forbidden"
  | "conflict"
  | "illegal"
  | "roleInactive"
  | "unavailable";

export type CandidateStageSavedView = Readonly<{
  candidacyId: string;
  occurredAt: string;
  resultingLockVersion: string;
  toState: CandidateStageTarget;
}>;

export type CandidateStageActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "error"; code: CandidateStageActionErrorCode }>
  | Readonly<{ status: "success"; saved: CandidateStageSavedView }>;

export const idleCandidateStageActionState = Object.freeze({
  status: "idle",
} as const satisfies CandidateStageActionState);
