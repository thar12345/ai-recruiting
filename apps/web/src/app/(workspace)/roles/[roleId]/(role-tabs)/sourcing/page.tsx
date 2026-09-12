import { Suspense } from "react";

import { SourcingRunPanelSkeleton } from "@/features/roles/sourcing-run/sourcing-run-panel";
import { SourcingRunSlot } from "@/features/roles/sourcing-run/sourcing-run-slot";
import { EmployerFactsSummarySlot } from "@/features/roles/employer-facts/employer-facts-summary-slot";
import { CandidateImportPanelSkeleton } from "@/features/roles/candidate-import/candidate-import-panel";
import { CandidateImportSlot } from "@/features/roles/candidate-import/candidate-import-slot";
import { StrategyExpansionPanelSkeleton } from "@/features/roles/strategy-expansion/strategy-expansion-panel";
import { StrategyExpansionSlot } from "@/features/roles/strategy-expansion/strategy-expansion-slot";
import { StrategyFeedbackReviewPanelSkeleton } from "@/features/roles/strategy-feedback-review/strategy-feedback-review-panel";
import { StrategyFeedbackReviewSlot } from "@/features/roles/strategy-feedback-review/strategy-feedback-review-slot";
import { SourcingResultsPanelSkeleton } from "@/features/roles/sourcing-results/sourcing-results-panel";
import { SourcingResultsSlot } from "@/features/roles/sourcing-results/sourcing-results-slot";
import { SourcingRunHistorySkeleton } from "@/features/roles/sourcing-results/sourcing-run-history-panel";
import { SourcingRunHistorySlot } from "@/features/roles/sourcing-results/sourcing-run-history-slot";
import {
  parseExplicitRunId,
  parseSourcingResultsPage,
  parseSourcingResultsSort,
} from "@/features/roles/sourcing-results/sourcing-results-view";
import { SourcingBoundary } from "@/features/roles/strategy/sourcing-boundaries";
import { StrategyAgentPanelSkeleton } from "@/features/roles/strategy/strategy-agent-panel";
import { StrategyAgentSlot } from "@/features/roles/strategy/strategy-agent-slot";
import { StrategyPanelSkeleton } from "@/features/roles/strategy/strategy-panel";
import { StrategySlot } from "@/features/roles/strategy/strategy-slot";
import { requireMember } from "@/lib/auth/require-member";

// Server Actions inherit this: the indexed-value check waits out provider
// cooldowns for up to 150 seconds before it answers.
export const maxDuration = 180;

export default async function RoleSourcingPage(
  props: PageProps<"/roles/[roleId]/sourcing">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const runSelection = parseExplicitRunId(searchParams.runId);
  const resultsPage = parseSourcingResultsPage(searchParams.resultsPage);
  const resultsSort = parseSourcingResultsSort(searchParams.resultsSort);

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 md:p-6">
      <SourcingBoundary kind="strategy">
        <Suspense fallback={<StrategyPanelSkeleton />}>
          <StrategySlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="agent">
        <Suspense fallback={<StrategyAgentPanelSkeleton />}>
          <StrategyAgentSlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="run">
        <Suspense fallback={<SourcingRunPanelSkeleton />}>
          <SourcingRunSlot roleId={roleId} />
        </Suspense>
        <Suspense fallback={null}>
          <EmployerFactsSummarySlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="import">
        <Suspense fallback={<CandidateImportPanelSkeleton />}>
          <CandidateImportSlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="history">
        <Suspense fallback={<SourcingRunHistorySkeleton />}>
          <SourcingRunHistorySlot
            roleId={roleId}
            selectedRunId={runSelection.runId}
          />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="expansion">
        <Suspense fallback={<StrategyExpansionPanelSkeleton />}>
          <StrategyExpansionSlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="feedback">
        <Suspense fallback={<StrategyFeedbackReviewPanelSkeleton />}>
          <StrategyFeedbackReviewSlot roleId={roleId} />
        </Suspense>
      </SourcingBoundary>
      <SourcingBoundary kind="surface">
        <Suspense fallback={<SourcingResultsPanelSkeleton />}>
          <SourcingResultsSlot
            roleId={roleId}
            selection={{
              explicit: runSelection.explicit,
              page: resultsPage,
              runId: runSelection.runId,
              sort: resultsSort,
            }}
          />
        </Suspense>
      </SourcingBoundary>
    </div>
  );
}
