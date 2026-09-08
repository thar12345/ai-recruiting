import type {
  ExactSourcingStrategyIdentity,
  SourcingRunStatus,
} from "@provena/contracts/browser";

export type SourcingRunControlView =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      exactStrategy: ExactSourcingStrategyIdentity;
      executionAvailable: boolean;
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
  createdAt: string;
  failed: boolean;
  netNewCount: number;
  qualifiedCount: number;
  requestedBatchSize: number;
  returnedCount: number;
  runId: string;
  runNumber: number;
  startedAt: string | null;
  status: SourcingRunStatus;
}>;

export type SourcingRunPanelState = Readonly<{
  controls: SourcingRunControlView;
  policy: Readonly<{
    batchSizes: readonly number[];
    defaultBatchSize: number;
    searchMilliCreditsPerProfile: number;
  }>;
  summary:
    | Readonly<{ status: "unavailable" }>
    | Readonly<{ run: SourcingRunSummaryView | null; status: "loaded" }>;
}>;

export type SourcingRunSlotState =
  | Readonly<{ status: "not_found" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>
  | Readonly<{ panel: SourcingRunPanelState; status: "loaded" }>;
