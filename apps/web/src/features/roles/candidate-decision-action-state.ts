import type { SourcingResultsDecisionView } from "@/features/roles/sourcing-results-view-model";

/**
 * What approving or rejecting a candidate from a results row tells the Member.
 *
 * It exists apart from `candidate-decision-submission.ts` and the chat's
 * `pack-decision-actions.ts` so client components can import the union without
 * dragging their `server-only` imports into the browser bundle.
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
  /** PRO-527. The Candidacy was published (or moved later), so a rejection can
   * no longer replace its approval. Nothing was stored. */
  | "published"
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
