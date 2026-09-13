import type {
  StrategyContentV1,
  StrategyContentV2,
  StrategyContentV3,
  StrategyGroundingManifestV1,
  StrategyWorkspaceState,
} from "@provena/contracts";
import type {
  RoleLifecycleStatus,
  StrategyCreationChannel,
  StrategyRegenerationReason,
} from "@provena/domain";

export type AuthorizedRoleInput = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  roleId: string;
}>;

export type StrategyWorkspaceUnavailableReason =
  | "brain_schema_unavailable"
  | "company_brain_unavailable"
  | "prompt_unavailable"
  | "role_brain_not_approved"
  | "role_or_company_inactive"
  | "strategy_root_missing";

export type StrategyWorkspaceBrainSnapshot = Readonly<{
  id: string;
  currentVersionId: string | null;
  currentSchemaVersion: number | null;
  latestApprovedVersionId: string | null;
}>;

export type StrategyWorkspaceCompanyBrainSnapshot = Readonly<{
  coverageState: "all_supported" | "all_unknown" | "partial" | "unavailable";
  currentSchemaVersion: number | null;
  currentVersionId: string | null;
  id: string | null;
}>;

export type StrategyWorkspaceAiRunSnapshot = Readonly<{
  id: string;
  inputTokenCount: number;
  model: string;
  outputTokenCount: number;
  promptVersionId: string;
  provider: string;
  usageMeasurementStatus: "reported" | "unknown";
}>;

export type StrategyWorkspaceVersionSnapshot = Readonly<{
  aiRun: StrategyWorkspaceAiRunSnapshot | null;
  companyBrainVersionId: string | null;
  content: StrategyContentV1 | StrategyContentV2 | StrategyContentV3 | null;
  contentChecksum: string | null;
  createdAt: Date;
  creationChannel: StrategyCreationChannel | null;
  criteriaDisplayText: string;
  criteriaSchemaVersion: 1 | null;
  filtersDisplayText: string;
  filtersSchemaVersion: 1 | 2 | 3 | null;
  grounding: StrategyGroundingManifestV1 | null;
  groundingChecksum: string | null;
  id: string;
  initiatedByMemberId: string | null;
  mappingContractId: string | null;
  parentVersionId: string | null;
  reason: string | null;
  roleBrainVersionId: string;
  schemaVersion: 1 | 2;
  snapshotChecksum: string;
  versionNumber: number;
}>;

export type StrategyWorkspaceApprovalSnapshot = Readonly<{
  approvedAt: Date;
  approvedByMemberId: string;
  contentChecksum: string | null;
  id: string;
  versionId: string;
}>;

export type StrategyWorkspaceGenerationSnapshot = Readonly<{
  attemptNumber: number;
  completedAt: Date | null;
  correlationId: string;
  createdAt: Date;
  errorCode: string | null;
  executionAttemptCount: number;
  heartbeatAt: Date | null;
  jobId: string;
  leaseExpiresAt: Date | null;
  outboxEventId: string;
  promptVersionId: string;
  /**
   * Every refused attempt of this job in attempt order, with its closed
   * validation sub-code when validation refused it. Refinement retries carry
   * their iteration.
   */
  refusals: readonly StrategyWorkspaceGenerationRefusal[];
  retryEligible: boolean;
  startedAt: Date | null;
  status:
    | "cancelled"
    | "dead_lettered"
    | "failed"
    | "pending"
    | "processing"
    | "succeeded";
  triggerKind:
    "strategy_initial" | "strategy_manual_retry" | "strategy_regeneration";
}>;

export type StrategyWorkspaceGenerationRefusal = Readonly<{
  errorCode: string;
  executionAttemptNumber: number;
  iteration: number | null;
  validationErrorCode: string | null;
}>;

/**
 * The pool state generation recorded for each route of the current version:
 * a measured count with its band, or unmeasured when refinement could not
 * count the route before persisting. A measured route left out of range
 * because a later regeneration was refused names that refusal.
 */
export type StrategyWorkspaceGenerationRoutePoolsSnapshot = Readonly<{
  routes: readonly (
    | Readonly<{
        band: "too_broad" | "too_narrow" | "within_range";
        poolState: "measured";
        refinement: Readonly<{
          errorCode: string;
          outcome: "regeneration_refused";
          validationErrorCode: string | null;
        }> | null;
        routeId: string | null;
        totalCount: number;
      }>
    | Readonly<{
        band: null;
        poolState: "unmeasured";
        refinement: null;
        routeId: string | null;
        totalCount: null;
      }>
  )[];
  versionId: string;
}>;

export type StrategyWorkspaceSnapshot = Readonly<{
  company: Readonly<{
    id: string;
    name: string;
    status: "active" | "archived";
  }>;
  companyBrain: StrategyWorkspaceCompanyBrainSnapshot;
  currentVersion: StrategyWorkspaceVersionSnapshot | null;
  generationEligible: boolean;
  /** Null unless pool refinement persisted the current version. */
  generationRoutePools: StrategyWorkspaceGenerationRoutePoolsSnapshot | null;
  latestApproval: StrategyWorkspaceApprovalSnapshot | null;
  latestGeneration: StrategyWorkspaceGenerationSnapshot | null;
  /** Non-null only while the current version is upstream-current. */
  regenerationReason: StrategyRegenerationReason | null;
  role: Readonly<{
    id: string;
    status: RoleLifecycleStatus;
    title: string;
  }>;
  roleBrain: StrategyWorkspaceBrainSnapshot;
  state: StrategyWorkspaceState;
  strategy: Readonly<{ id: string; lockVersion: number }> | null;
  unavailableReason: StrategyWorkspaceUnavailableReason | null;
}>;

export type StrategyWorkspacePortResult =
  | Readonly<{ outcome: "actor_forbidden" | "not_found" }>
  | Readonly<{
      outcome: "not_started" | "ready" | "unavailable";
      workspace: StrategyWorkspaceSnapshot;
    }>;

export interface StrategyReadStore {
  readonly loadWorkspace: (
    input: AuthorizedRoleInput,
  ) => Promise<StrategyWorkspacePortResult>;
}

export type LoadStrategyWorkspaceResult =
  | Readonly<{
      error: Readonly<{
        code: "strategy_workspace_forbidden" | "strategy_workspace_not_found";
        kind: "forbidden" | "not_found";
      }>;
      ok: false;
    }>
  | Readonly<{ ok: true; workspace: StrategyWorkspaceSnapshot }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Load the stable core Strategy projection without any P4 conversation state. */
export async function loadStrategyWorkspace(
  store: StrategyReadStore,
  input: AuthorizedRoleInput,
): Promise<LoadStrategyWorkspaceResult> {
  if (
    !canonicalUuidPattern.test(input.actorAuthUserId) ||
    !canonicalUuidPattern.test(input.actorMemberId) ||
    !canonicalUuidPattern.test(input.roleId)
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_workspace_forbidden",
        kind: "forbidden",
      }),
      ok: false,
    });
  }
  const result = await store.loadWorkspace(input);
  if ("workspace" in result) {
    return Object.freeze({ ok: true, workspace: result.workspace });
  }
  if (result.outcome === "not_found") {
    return Object.freeze({
      error: Object.freeze({
        code: "strategy_workspace_not_found",
        kind: "not_found",
      }),
      ok: false,
    });
  }
  return Object.freeze({
    error: Object.freeze({
      code: "strategy_workspace_forbidden",
      kind: "forbidden",
    }),
    ok: false,
  });
}
