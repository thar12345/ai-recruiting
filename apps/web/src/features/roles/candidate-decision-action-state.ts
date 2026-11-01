import type { SourcingResultsDecisionView } from "@/features/roles/sourcing-results-view-model";

/**
 * What approving or rejecting a candidate from a results row tells the Member.
 *
 * It exists apart from `candidate-decision-actions.ts` so client components can
 * import the union without dragging that module's `server-only` imports into
 * the browser bundle, following `sourcing-action-state.ts`.
 */

export type CandidateDecisionActionErrorCode =
  | "invalid"
  | "forbidden"
  /** S5a (PRO-303): this run has a completed child in its lineage. */
  | "superseded"
  | "conflict"
  /** The person is on a Company do-not-contact list: nothing was stored, and
   * deciding again cannot change that. */
  | "suppressed"
  | "unavailable"
  | "reason"
  | "stale_reason"
  | "refused";

export type CandidateDecisionActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "error";
      code: CandidateDecisionActionErrorCode;
      existingDecision?: Readonly<{
        action: "approve" | "reject";
        reason: string | null;
      }>;
    }>
  | Readonly<{ status: "success"; decision: SourcingResultsDecisionView }>;

export const idleCandidateDecisionActionState = Object.freeze({
  status: "idle",
} as const satisfies CandidateDecisionActionState);
