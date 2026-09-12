import type {
  StrategyCompatibilityBlocker,
  StrategyCompatibilityWarning,
  StrategyExecutionBlocker,
  StrategyIndexedValueCheck,
} from "@provena/application";

export type StrategyCompatibilityChangeView = Readonly<{
  after: string;
  before: string;
  block: "criteria" | "filters";
}>;

export type StrategyCompatibilityReviewView =
  | Readonly<{ outcome: "not_required" }>
  | Readonly<{
      blockers: readonly StrategyCompatibilityBlocker[];
      outcome: "manual_repair_required";
    }>
  | Readonly<{
      base: Readonly<{
        expectedContentChecksum: string;
        expectedCurrentVersionId: string;
        expectedFiltersSchemaVersion: 1 | 2;
        expectedMappingContractId: string;
        expectedRootLockVersion: number;
        roleId: string;
      }>;
      changes: readonly StrategyCompatibilityChangeView[];
      outcome: "proposed";
      proposalChecksum: string;
      warnings: readonly StrategyCompatibilityWarning[];
    }>;

type ExecutionEvidence = Readonly<{
  exactVersionId: string;
  expectedMissingCandidateEvidence: readonly string[];
}>;

export type StrategyExecutionView =
  | (ExecutionEvidence & Readonly<{ outcome: "supported" }>)
  | (ExecutionEvidence &
      Readonly<{
        checks: readonly StrategyIndexedValueCheck[];
        outcome: "value_check_required";
      }>)
  | (ExecutionEvidence &
      Readonly<{
        blockers: readonly StrategyExecutionBlocker[];
        outcome: "account_unavailable" | "repair_required";
      }>)
  | Readonly<{
      exactVersionId: string | null;
      outcome:
        | "activation_required"
        | "strategy_missing"
        | "unapproved"
        | "upstream_stale";
    }>;

/** Null when the independent coverage read is unavailable. */
export type StrategyLocationRuleCoverageView = Readonly<{
  locationRuleCovered: boolean;
  strategyVersionId: string | null;
}> | null;

export type StrategyExecutionPanelState =
  | Readonly<{ status: "unavailable" }>
  | Readonly<{
      compatibility: StrategyCompatibilityReviewView;
      locationRuleCoverage: StrategyLocationRuleCoverageView;
      readiness: StrategyExecutionView;
      status: "ready";
    }>;

export type StrategyCompatibilityActionErrorCode =
  | "conflict"
  | "inactive"
  | "invalid"
  | "not_found"
  | "repair_required"
  | "unavailable"
  | "unsupported"
  | "upstream_stale"
  | "warning_required";

export type StrategyCompatibilityActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      outcome: "created" | "replayed";
      status: "success";
      versionId: string;
      versionNumber: number;
    }>
  | Readonly<{ outcome: "no_change"; status: "success" }>
  | Readonly<{
      code: StrategyCompatibilityActionErrorCode;
      correlationId: string;
      status: "error";
    }>;

export const idleStrategyCompatibilityActionState = Object.freeze({
  status: "idle",
} as const satisfies StrategyCompatibilityActionState);
