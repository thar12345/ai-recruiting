"use server";
import "server-only";
import { refresh } from "next/cache";
import type { CandidateDecisionActionState } from "@/features/roles/candidate-decision-action-state";
import {
  submitCandidateApproval,
  submitCandidateRejection,
  type CandidateDecisionSubmissionOptions,
} from "@/features/roles/candidate-decision-submission";

/**
 * PRO-329. Approve and Reject from a results row on the Sourcing tab. The work
 * is `candidate-decision-submission.ts`'s, which the chat's pack panel shares;
 * what is the tab's own is the context it posts (version 2, or 3 for a card in a
 * chat turn) and that it refreshes the page to reconcile counts after a
 * decision, which a confirmed save and a conflict both need.
 */
function refreshSourcingPage(): void {
  // The re-rendered page ships in this action's response, and Next renders
  // from the root whichever path is named, so one refresh() is the whole cost.
  refresh();
}

const options: CandidateDecisionSubmissionOptions = Object.freeze({
  allowedVersions: Object.freeze(["2", "3"]),
  refresh: refreshSourcingPage,
});

export async function approveCandidateFromResultsAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return submitCandidateApproval(formData, options);
}

export async function rejectCandidateFromResultsAction(
  _state: CandidateDecisionActionState,
  formData: FormData,
): Promise<CandidateDecisionActionState> {
  return submitCandidateRejection(formData, options);
}
