export type SourcingResultExclusionReason =
  | "company_suppressed"
  | "existing_candidacy"
  | "identity_conflict"
  | "recent_contact_other_role";

export type SourcingResultReviewability =
  "not_reviewable" | "reviewable" | "suppressed";

export type SourcingRecentContactView = Readonly<{
  channel: "email" | "linkedin";
  checkedAt: string;
  contactSafetyCheckId: string;
  messageId: string;
  otherRoleId: string;
  sentAt: string;
  windowDays: 90;
}>;

export type SourcingOverrideBindingView = Readonly<{
  contactSafetyCheckId: string;
  expectedStateToken: string;
  recentMessageId: string;
}>;

/**
 * Stage-2 enrichment as persisted, plus the exact server-priced request the
 * dialog may submit. `request` is null whenever enrichment cannot be asked for.
 */
export type SourcingEnrichmentView = Readonly<{
  devPlatformState: SourcingRunResultEnrichment["devPlatformState"];
  enrichedProfile: SourcingRunResultEnrichedProfile | null;
  generation: 1 | 2 | null;
  request: Readonly<{
    generation: 1 | 2;
    priceMilliCredits: number;
    scoringReservationMilliUsd: number;
  }> | null;
  requestReason: SourcingRunResultEnrichment["request"]["reason"];
  source: SourcingRunResultEnrichment["source"];
  stage2FailureSubCode: SourcingRunResultEnrichment["stage2FailureSubCode"];
  stage2Status: SourcingRunResultEnrichment["stage2Status"];
  state: SourcingRunResultEnrichment["state"];
}>;

export type SourcingIdentityConflictView = Readonly<{
  displayName: string | null;
  id: string;
  providerOrdinal: number;
}>;

export type SourcingSurfaceResultView = Readonly<{
  candidacyId: string | null;
  companyId: string;
  currentCompany: string | null;
  currentReviewability: SourcingResultReviewability;
  currentSuppressed: boolean;
  currentTitle: string | null;
  displayName: string;
  enrichment: SourcingEnrichmentView | null;
  evaluation: SourcingRunResultEvaluation;
  exclusionReason: SourcingResultExclusionReason | null;
  headline: string | null;
  immutableEligibility:
    "duplicate" | "eligible" | "error" | "recent_contact" | "suppressed";
  location: string | null;
  override: SourcingOverrideBindingView | null;
  personId: string;
  profile: SourcingRunResultProfile;
  providerRank: number | null;
  quadrant: SourcingResultsQuadrant;
  /** How a ranked route ranked this result; null when no ranked route did. */
  retrievalFit: "possible" | "strong" | "weak" | null;
  recentContact: SourcingRecentContactView | null;
  resultId: string;
  roleId: string;
  runId: string;
  reviewDisposition:
    "approved" | "not_reviewable" | "pending" | "rejected" | "skipped";
  signals: CandidateResultSignals | null;
}>;

export type SourcingResultsSort = (typeof candidateResultsSorts)[number];

export type SourcingResultsQuadrant = (typeof candidateQuadrants)[number];

export type SourcingResultsProgressView = Readonly<{
  completion: Readonly<{
    completedAt: string;
    kind: "cancelled" | "completed" | "partial_results_retained";
    revision: number;
  }> | null;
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
  counts: Readonly<{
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
    qualified: number;
    quarantined: number;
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
  countsProvisional: boolean;
  currentReviewability: Readonly<{
    qualified: number;
    reviewable: number;
    suppressedSinceCompletion: number;
  }>;
}>;

/**
 * The selected Run's Strategy hard exclusions. Retrieval Filters enforce them
 * for Crust Search; an import skips Filters and scoring never weighs them, so
 * a Member confirms imported candidates against them by hand.
 */
export type SourcingRunHardExclusionsView =
  | Readonly<{
      enforcement: "not_checked" | "retrieval_filters";
      exclusions: readonly Readonly<{
        description: string;
        id: string;
        label: string;
      }>[];
      manualConfirmationRequired: boolean;
      status: "loaded";
    }>
  | Readonly<{ status: "unavailable" }>;

export type SourcingResultsPanelState = Readonly<{
  companyName: string | null;
  /** Null exactly when no Run is selected. */
  hardExclusions: SourcingRunHardExclusionsView | null;
  identityConflicts: readonly SourcingIdentityConflictView[];
  page: Readonly<{
    number: number;
    totalPages: number;
    totalRows: number;
  }>;
  progress: SourcingResultsProgressView | null;
  results: readonly SourcingSurfaceResultView[];
  roleId: string;
  roleTitle: string | null;
  run: Readonly<{
    companyBrainVersionId: string | null;
    completedAt: string | null;
    completionRevision: number;
    createdAt: string;
    failureCode: string | null;
    id: string;
    isLatest: boolean;
    number: number;
    provenance: Readonly<{
      companyBrainCurrent: boolean;
      roleBrainCurrent: boolean;
      strategyCurrent: boolean;
    }>;
    requestedBatchSize: number;
    roleBrainVersionId: string;
    source: "candidate_csv" | "crust_search" | "linkedin_url_import";
    startedAt: string | null;
    status: SourcingRunStatus;
    strategyVersionId: string;
  }> | null;
  sort: SourcingResultsSort;
  summary: SourcingRunResultsSummary | null;
}>;

export type SourcingResultsSlotState =
  | Readonly<{ panel: SourcingResultsPanelState; status: "loaded" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "selection_not_found" }>;

export type SourcingRunHistorySlotState =
  | Readonly<{ history: SourcingRunHistory; status: "loaded" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>
  | Readonly<{ status: "not_found" }>;

export type SourcingOverrideActionErrorCode =
  | "active_run"
  | "budget_unavailable"
  | "conflict"
  | "forbidden"
  | "inactive"
  | "invalid"
  | "not_latest"
  | "not_found"
  | "suppressed"
  | "unavailable";

export type SourcingOverrideActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: SourcingOverrideActionErrorCode;
      correlationId: string;
      status: "error";
    }>
  | Readonly<{
      outcome: "confirmed" | "replayed";
      resultId: string;
      status: "success";
    }>;

export const idleSourcingOverrideActionState = Object.freeze({
  status: "idle" as const,
});

export type SourcingEnrichmentActionErrorCode =
  | "already_enriched"
  | "forbidden"
  | "in_progress"
  | "inactive"
  | "invalid"
  | "not_eligible"
  | "not_found"
  | "not_latest"
  | "policy_unavailable"
  | "price_changed"
  | "replacement_exhausted"
  | "run_active"
  | "suppressed"
  | "unavailable";

export type SourcingEnrichmentActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      code: SourcingEnrichmentActionErrorCode;
      correlationId: string;
      status: "error";
    }>
  | Readonly<{
      generation: 1 | 2;
      outcome: "replayed" | "requested";
      resultId: string;
      status: "success";
    }>;

export const idleSourcingEnrichmentActionState = Object.freeze({
  status: "idle" as const,
});
import type {
  CandidateResultSignals,
  candidateQuadrants,
  candidateResultsSorts,
  SourcingRunHistory,
  SourcingRunResultEnrichedProfile,
  SourcingRunResultEnrichment,
  SourcingRunResultEvaluation,
  SourcingRunResultProfile,
  SourcingRunResultsSummary,
  SourcingRunStatus,
} from "@provena/contracts/browser";
