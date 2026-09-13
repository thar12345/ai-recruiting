import type {
  ExactSourcingStrategyIdentity,
  SourcingRunRouteProgress,
  SourcingRunStatus,
} from "@provena/contracts/browser";

/** Per-route progress of the latest Run loads in its own failure boundary. */
export type SourcingRunRoutesView =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      routes: readonly SourcingRunRouteProgress[];
      status: "loaded";
    }>;

export type SourcingRunControlView =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      /**
       * The exact Strategy's company cohort Company Search ceiling, which a
       * Run reserves beside its person Search: each company limit times 30.
       */
      cohortCompanySearchMilliCredits: number;
      exactStrategy: ExactSourcingStrategyIdentity;
      executionAvailable: boolean;
      scoringReservationMilliUsdPerCandidate: number | null;
      feedback:
        | Readonly<{ outcome: "first_crust_run" }>
        | Readonly<{ outcome: "required" | "stale" }>
        | Readonly<{
            outcome: "accepted";
            strategyFeedbackReviewId: string;
          }>;
      roleActive: boolean;
      roleLockVersion: number;
      status: "loaded";
    }>;

export type SourcingRunSummaryView = Readonly<{
  completedAt: string | null;
  completion: Readonly<{
    completedAt: string;
    countsChecksum: string;
    kind: "cancelled" | "completed" | "partial_results_retained";
    revision: number;
  }> | null;
  countsProvisional: boolean;
  cost: Readonly<{
    scoring: Readonly<{
      authorizedMilliUsd: number;
      measuredMilliUsd: number;
      reservedMilliUsd: number;
      unknownMaximumMilliUsd: number;
    }>;
    search: Readonly<{
      authorizedMilliCredits: number;
      measuredMilliCredits: number;
      unknownMaximumMilliCredits: number;
    }>;
  }>;
  createdAt: string;
  currentReviewability: Readonly<{
    qualified: number;
    reviewable: number;
    suppressedSinceCompletion: number;
  }>;
  failed: boolean;
  failureCode: string | null;
  netNewCount: number;
  progress: Readonly<{
    distinctResults: number;
    eligible: number;
    exclusions: Readonly<{
      duplicate: number;
      identityConflict: number;
      recentContact: number;
      suppressed: number;
      total: number;
    }>;
    limitedEvidence: number;
    manualReview: number;
    newlySurfaced: number;
    quarantined: number;
    qualified: number;
    returned: number;
    scoring: Readonly<{
      cancelled: number;
      deadLettered: number;
      failed: number;
      pending: number;
      processing: number;
      succeeded: number;
    }>;
    tier1: number;
    tier2: number;
    tier3: number;
  }>;
  qualifiedCount: number;
  requestedBatchSize: number;
  returnedCount: number;
  runId: string;
  runNumber: number;
  startedAt: string | null;
  status: SourcingRunStatus;
  progressChecksum: string;
  workGeneration: number;
}>;

export type SourcingRunRetryQuoteView = Readonly<{
  additionalScoringMilliUsd: number;
  additionalSearchMilliCredits: number;
  evaluationReplacementCount: number;
  quoteChecksum: string;
  retainedUnknownScoringMilliUsd: number;
  retainedUnknownSearchMilliCredits: number;
  searchReplacementRequired: boolean;
}>;

export type SourcingRunLifecycleControlView = Readonly<{
  canCancel: boolean;
  canCloseWithFailures: boolean;
  expectedCompletionRevision: number;
  expectedGeneration: number;
  expectedProgressChecksum: string;
  retryMissing:
    | Readonly<{
        eligibility:
          | "budget_exhausted"
          | "no_missing_work"
          | "not_latest"
          | "run_terminal"
          | "unavailable";
        status: "ineligible";
      }>
    | Readonly<{
        quote: SourcingRunRetryQuoteView;
        status: "eligible";
      }>;
}>;

export type SourcingRunPanelState = Readonly<{
  controls: SourcingRunControlView;
  policy: Readonly<{
    batchSizes: readonly number[];
    defaultBatchSize: number;
    searchMilliCreditsPerProfile: number;
  }>;
  routes: SourcingRunRoutesView;
  summary:
    | Readonly<{ status: "unavailable" }>
    | Readonly<{
        controls: SourcingRunLifecycleControlView | null;
        run: SourcingRunSummaryView | null;
        status: "loaded";
      }>;
}>;

export type SourcingRunSlotState =
  | Readonly<{ status: "not_found" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>
  | Readonly<{ panel: SourcingRunPanelState; status: "loaded" }>;
