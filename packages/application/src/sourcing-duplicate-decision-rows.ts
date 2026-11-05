import type { CandidateReviewActor } from "./candidate-review.ts";

export const sourcingDuplicateDecisionRowsMaximumResultIds = 100;

/** PRO-501. Asks which earlier row each duplicate result of a run is decided
 * on. A duplicate row holds no Candidacy of its own, so a decision on that
 * person is made on the Candidacy's own row. */
export type SourcingDuplicateDecisionRowsCommand = CandidateReviewActor &
  Readonly<{
    roleId: string;
    runId: string;
    resultIds: readonly string[];
  }>;

/** A duplicate result and the row of another run its decision is made on.
 * Whether that row can be decided right now is the review facets' answer for
 * `decisionRunId`, not this read's. */
export type SourcingDuplicateDecisionRow = Readonly<{
  resultId: string;
  decisionRunId: string;
  decisionResultId: string;
}>;

export type SourcingDuplicateDecisionRowsOutcome =
  | Readonly<{
      outcome: "loaded";
      /** A result that is not an undecided duplicate on the run is absent. */
      rows: readonly SourcingDuplicateDecisionRow[];
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "role_not_found"
        | "run_not_found"
        | "invalid_request";
    }>;

export interface SourcingDuplicateDecisionRowsPort {
  loadSourcingDuplicateDecisionRows(
    command: SourcingDuplicateDecisionRowsCommand,
  ): Promise<SourcingDuplicateDecisionRowsOutcome>;
}

export const loadSourcingDuplicateDecisionRows = (
  port: SourcingDuplicateDecisionRowsPort,
  command: SourcingDuplicateDecisionRowsCommand,
) => port.loadSourcingDuplicateDecisionRows(command);
