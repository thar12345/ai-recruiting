import type { ReactNode } from "react";

import type { SourcingResultsRowView } from "@/features/roles/sourcing-results-view-model";

import {
  CandidateDecisionSavesProvider,
  type CandidateDecisionActions,
  type CandidateDecisionActor,
} from "./candidate-decision-saves";

/** The Member a test's optimistic decisions are made by. */
export const decisionActor: CandidateDecisionActor = Object.freeze({
  displayName: "Synthetic Operator",
  memberId: "77777777-7777-4777-8777-777777777777",
});

/** The queue of decisions a results screen mounts, for a component that reads
 * it but is rendered alone. `rows` are the page's rows, which the provider
 * reads the stored decisions and the candidates' names from. */
export function WithDecisionSaves({
  actions,
  children,
  rows = [],
}: Readonly<{
  actions: CandidateDecisionActions;
  children: ReactNode;
  rows?: readonly Pick<
    SourcingResultsRowView,
    "fullName" | "resultId" | "review"
  >[];
}>) {
  return (
    <CandidateDecisionSavesProvider
      actions={actions}
      actor={decisionActor}
      rows={rows}
    >
      {children}
    </CandidateDecisionSavesProvider>
  );
}
