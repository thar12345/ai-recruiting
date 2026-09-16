import {
  diagnoseReadFailure,
  reportReadDiagnostic,
  type ReadDiagnosticReporter,
} from "./read-diagnostics.ts";
import {
  confirmRecentContactOverrideRequestSchema,
  loadSourcingRunHistoryRequestSchema,
  loadSourcingRunResultsPageRequestSchema,
  loadSourcingSurfaceSnapshotRequestSchema,
  sourcingProfessionalProfileSnapshotSchema,
  sourcingRunHistorySchema,
  sourcingRunResultsPageSchema,
  sourcingStoredProfessionalProfileSnapshotSchema,
  sourcingSurfaceSnapshotSchema,
  type ConfirmRecentContactOverrideRequest,
  type LoadSourcingRunHistoryRequest,
  type LoadSourcingRunResultsPageRequest,
  type LoadSourcingSurfaceSnapshotRequest,
  type SourcingRunHistory,
  type SourcingRunResultsPage,
  type SourcingSurfaceSnapshot,
} from "@provena/contracts";

export {
  sourcingProfessionalProfileSnapshotSchema,
  sourcingRunHistorySchema,
  sourcingRunResultsPageSchema,
  sourcingStoredProfessionalProfileSnapshotSchema,
};

export type {
  SourcingSurfaceIdentityConflict,
  SourcingSurfaceResult,
  SourcingSurfaceSnapshot,
  SourcingRunHistory,
  SourcingRunHistoryItem,
  SourcingProfessionalProfileSnapshot,
  SourcingStoredProfessionalProfileSnapshot,
  SourcingRunResultCriterionEvaluation,
  SourcingRunResultEducation,
  SourcingRunResultEmployment,
  SourcingRunResultEvaluation,
  SourcingRunResultProfile,
  SourcingRunResultsCandidate,
  SourcingRunResultsPage,
  SourcingRunResultsRow,
} from "@provena/contracts";

export type SourcingSurfaceActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type LoadSourcingSurfaceSnapshotCommand = SourcingSurfaceActor &
  LoadSourcingSurfaceSnapshotRequest;

export type LoadSourcingSurfaceSnapshotPortResult =
  | Readonly<{
      outcome: "ready";
      schemaVersion: 1;
      snapshot: SourcingSurfaceSnapshot;
    }>
  | Readonly<{
      outcome: "forbidden" | "not_found";
      schemaVersion: 1;
    }>;

export interface SourcingSurfaceReadStore {
  readonly loadSourcingRunHistory: (
    command: LoadSourcingRunHistoryCommand,
  ) => Promise<LoadSourcingRunHistoryPortResult>;
  readonly loadSourcingRunResultsPage: (
    command: LoadSourcingRunResultsPageCommand,
  ) => Promise<LoadSourcingRunResultsPagePortResult>;
  readonly loadSourcingSurfaceSnapshot: (
    command: LoadSourcingSurfaceSnapshotCommand,
  ) => Promise<LoadSourcingSurfaceSnapshotPortResult>;
}

export type LoadSourcingRunHistoryCommand = SourcingSurfaceActor &
  LoadSourcingRunHistoryRequest;

export type LoadSourcingRunHistoryPortResult =
  | Readonly<{
      history: SourcingRunHistory;
      outcome: "ready";
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome: "forbidden" | "not_found";
      schemaVersion: 1;
    }>;

export type LoadSourcingRunHistoryResult =
  | LoadSourcingRunHistoryPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

export type LoadSourcingRunResultsPageCommand = SourcingSurfaceActor &
  LoadSourcingRunResultsPageRequest;

export type LoadSourcingRunResultsPagePortResult =
  | Readonly<{
      outcome: "ready";
      page: SourcingRunResultsPage;
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome: "forbidden" | "no_runs" | "not_found";
      schemaVersion: 1;
    }>;

export type LoadSourcingRunResultsPageResult =
  | LoadSourcingRunResultsPagePortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

export type LoadSourcingSurfaceSnapshotResult =
  | LoadSourcingSurfaceSnapshotPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

export type SurfaceSourcingRunResultsCommand = Readonly<{
  correlationId: string;
  expectedGeneration: number;
  maximumRows: number;
  sourcingRunId: string;
}>;

export type SourcingSurfaceProgress = Readonly<{
  advancedCount: number;
  eligibleCount: number;
  evaluationWorkCount: number;
  excludedCount: number;
  remainingCount: number;
  sourcingRunId: string;
}>;

export type SurfaceSourcingRunResultsPortResult =
  | (SourcingSurfaceProgress &
      Readonly<{
        outcome: "advanced" | "completed";
        schemaVersion: 1;
      }>)
  | Readonly<{
      outcome: "inactive" | "not_found" | "stale" | "unavailable";
      schemaVersion: 1;
    }>;

export interface SourcingSurfaceWorkerStore {
  readonly surfaceSourcingRunResults: (
    command: SurfaceSourcingRunResultsCommand,
  ) => Promise<SurfaceSourcingRunResultsPortResult>;
}

export type SurfaceSourcingRunResultsResult =
  | SurfaceSourcingRunResultsPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

export type ConfirmRecentContactOverrideCommand = SourcingSurfaceActor &
  ConfirmRecentContactOverrideRequest &
  Readonly<{ correlationId: string }>;

export type ConfirmedRecentContactOverride = Readonly<{
  candidacyId: string;
  companyId: string;
  contactSafetyCheckId: string;
  continued: boolean;
  evaluationWorkItemId: string;
  personId: string;
  resultId: string;
  roleId: string;
  sourcingRunId: string;
  stateEventId: string;
}>;

export type ConfirmRecentContactOverridePortResult =
  | Readonly<{
      outcome: "confirmed" | "replayed";
      override: ConfirmedRecentContactOverride;
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome:
        | "active_run_exists"
        | "actor_forbidden"
        | "budget_unavailable"
        | "check_unavailable"
        | "idempotency_conflict"
        | "inactive"
        | "invalid_request"
        | "not_latest"
        | "not_found"
        | "stale"
        | "suppressed";
      schemaVersion: 1;
    }>;

export interface SourcingSurfaceCommandStore {
  readonly confirmRecentContactOverride: (
    command: ConfirmRecentContactOverrideCommand,
  ) => Promise<ConfirmRecentContactOverridePortResult>;
}

export type ConfirmRecentContactOverrideErrorCode =
  | "sourcing_surface_override_active_run_exists"
  | "sourcing_surface_override_budget_unavailable"
  | "sourcing_surface_override_check_unavailable"
  | "sourcing_surface_override_conflict"
  | "sourcing_surface_override_forbidden"
  | "sourcing_surface_override_inactive"
  | "sourcing_surface_override_invalid_request"
  | "sourcing_surface_override_not_latest"
  | "sourcing_surface_override_not_found"
  | "sourcing_surface_override_suppressed"
  | "sourcing_surface_override_unavailable";

export type ConfirmRecentContactOverrideResult =
  | Readonly<{
      ok: true;
      outcome: "confirmed" | "replayed";
      override: ConfirmedRecentContactOverride;
    }>
  | Readonly<{
      error: Readonly<{
        code: ConfirmRecentContactOverrideErrorCode;
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
      }>;
      ok: false;
    }>;

export type SourcingSurfaceStore = SourcingSurfaceCommandStore &
  SourcingSurfaceReadStore &
  SourcingSurfaceWorkerStore;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

function hasExactKeys(input: object, expected: readonly string[]): boolean {
  const actual = Object.keys(input).sort();
  return (
    actual.length === expected.length &&
    [...expected]
      .sort()
      .every((expectedKey, index) => expectedKey === actual[index])
  );
}

function validActor(actor: SourcingSurfaceActor): boolean {
  return (
    canonicalUuidPattern.test(actor.actorAuthUserId) &&
    canonicalUuidPattern.test(actor.actorMemberId)
  );
}

/** Load a bounded, protected run history independently of selected results. */
export async function loadSourcingRunHistory(
  store: SourcingSurfaceReadStore,
  command: LoadSourcingRunHistoryCommand,
): Promise<LoadSourcingRunHistoryResult> {
  if (
    !hasExactKeys(command, ["actorAuthUserId", "actorMemberId", "roleId"]) ||
    !validActor(command) ||
    !loadSourcingRunHistoryRequestSchema.safeParse({ roleId: command.roleId })
      .success
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  try {
    const loaded = await store.loadSourcingRunHistory(command);
    if (loaded.outcome !== "ready") return loaded;
    const history = sourcingRunHistorySchema.safeParse(loaded.history);
    return history.success
      ? Object.freeze({ ...loaded, history: history.data })
      : Object.freeze({ outcome: "unavailable" as const });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

/** Load one exact PostgreSQL page; a null Run selects latest inside the same door. */
export async function loadSourcingRunResultsPage(
  store: SourcingSurfaceReadStore,
  command: LoadSourcingRunResultsPageCommand,
  diagnostics?: ReadDiagnosticReporter,
): Promise<LoadSourcingRunResultsPageResult> {
  if (
    !hasExactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "page",
      "roleId",
      "runId",
      "sort",
    ]) ||
    !validActor(command) ||
    !loadSourcingRunResultsPageRequestSchema.safeParse({
      page: command.page,
      roleId: command.roleId,
      runId: command.runId,
      sort: command.sort,
    }).success
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  const startedAt = performance.now();
  try {
    const loaded = await store.loadSourcingRunResultsPage(command);
    if (loaded.outcome !== "ready") return loaded;
    const validationStartedAt = performance.now();
    const page = sourcingRunResultsPageSchema.safeParse(loaded.page);
    reportReadDiagnostic(diagnostics, {
      operation: "load_sourcing_run_results_page",
      stage: "validation",
      elapsedMs: performance.now() - validationStartedAt,
      outcome: page.success ? "success" : "failure",
      ...(page.success ? {} : { category: "schema_validation" as const }),
    });
    return page.success
      ? Object.freeze({ ...loaded, page: page.data })
      : Object.freeze({ outcome: "unavailable" as const });
  } catch (error) {
    diagnoseReadFailure(
      error,
      diagnostics,
      "load_sourcing_run_results_page",
      "loader",
      startedAt,
    );
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

/** Load one exact Run; malformed or unreadable safety state is never empty data. */
export async function loadSourcingSurfaceSnapshot(
  store: SourcingSurfaceReadStore,
  command: LoadSourcingSurfaceSnapshotCommand,
): Promise<LoadSourcingSurfaceSnapshotResult> {
  if (
    !hasExactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "roleId",
      "runId",
    ]) ||
    !validActor(command)
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  const request = loadSourcingSurfaceSnapshotRequestSchema.safeParse({
    roleId: command.roleId,
    runId: command.runId,
  });
  if (!request.success)
    return Object.freeze({ outcome: "invalid_request" as const });
  try {
    const loaded = await store.loadSourcingSurfaceSnapshot(command);
    if (loaded.outcome !== "ready") return loaded;
    const snapshot = sourcingSurfaceSnapshotSchema.safeParse(loaded.snapshot);
    return snapshot.success
      ? Object.freeze({ ...loaded, snapshot: snapshot.data })
      : Object.freeze({ outcome: "unavailable" as const });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

/** Advance only durable A5-06 profile references; the database owns safety writes. */
export async function surfaceSourcingRunResults(
  store: SourcingSurfaceWorkerStore,
  command: SurfaceSourcingRunResultsCommand,
): Promise<SurfaceSourcingRunResultsResult> {
  if (
    !hasExactKeys(command, [
      "correlationId",
      "expectedGeneration",
      "maximumRows",
      "sourcingRunId",
    ]) ||
    !canonicalUuidPattern.test(command.correlationId) ||
    !canonicalUuidPattern.test(command.sourcingRunId) ||
    !Number.isSafeInteger(command.expectedGeneration) ||
    command.expectedGeneration < 1 ||
    !Number.isSafeInteger(command.maximumRows) ||
    command.maximumRows < 1 ||
    command.maximumRows > 50
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  try {
    return await store.surfaceSourcingRunResults(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}

const overrideErrors = Object.freeze({
  active_run_exists: Object.freeze({
    code: "sourcing_surface_override_active_run_exists" as const,
    kind: "conflict" as const,
  }),
  actor_forbidden: Object.freeze({
    code: "sourcing_surface_override_forbidden" as const,
    kind: "forbidden" as const,
  }),
  budget_unavailable: Object.freeze({
    code: "sourcing_surface_override_budget_unavailable" as const,
    kind: "unavailable" as const,
  }),
  check_unavailable: Object.freeze({
    code: "sourcing_surface_override_check_unavailable" as const,
    kind: "unavailable" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "sourcing_surface_override_conflict" as const,
    kind: "conflict" as const,
  }),
  inactive: Object.freeze({
    code: "sourcing_surface_override_inactive" as const,
    kind: "conflict" as const,
  }),
  invalid_request: Object.freeze({
    code: "sourcing_surface_override_invalid_request" as const,
    kind: "validation" as const,
  }),
  not_latest: Object.freeze({
    code: "sourcing_surface_override_not_latest" as const,
    kind: "conflict" as const,
  }),
  not_found: Object.freeze({
    code: "sourcing_surface_override_not_found" as const,
    kind: "not_found" as const,
  }),
  stale: Object.freeze({
    code: "sourcing_surface_override_conflict" as const,
    kind: "conflict" as const,
  }),
  suppressed: Object.freeze({
    code: "sourcing_surface_override_suppressed" as const,
    kind: "conflict" as const,
  }),
});

function invalidOverride(): ConfirmRecentContactOverrideResult {
  return Object.freeze({
    error: Object.freeze({
      code: "sourcing_surface_override_invalid_request" as const,
      kind: "validation" as const,
    }),
    ok: false as const,
  });
}

/** Confirm only the exact recent-contact proof; no suppression or scoring bypass exists. */
export async function confirmRecentContactOverride(
  store: SourcingSurfaceCommandStore,
  command: ConfirmRecentContactOverrideCommand,
): Promise<ConfirmRecentContactOverrideResult> {
  if (
    !hasExactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "companyId",
      "correlationId",
      "contactSafetyCheckId",
      "idempotencyKey",
      "expectedStateToken",
      "personId",
      "reason",
      "recentMessageId",
      "resultId",
      "roleId",
      "runId",
    ]) ||
    !validActor(command) ||
    !canonicalUuidPattern.test(command.correlationId)
  ) {
    return invalidOverride();
  }
  const request = confirmRecentContactOverrideRequestSchema.safeParse({
    companyId: command.companyId,
    contactSafetyCheckId: command.contactSafetyCheckId,
    expectedStateToken: command.expectedStateToken,
    idempotencyKey: command.idempotencyKey,
    personId: command.personId,
    reason: command.reason,
    recentMessageId: command.recentMessageId,
    resultId: command.resultId,
    roleId: command.roleId,
    runId: command.runId,
  });
  if (!request.success) return invalidOverride();
  try {
    const result = await store.confirmRecentContactOverride(command);
    if (result.outcome === "confirmed" || result.outcome === "replayed") {
      return Object.freeze({
        ok: true as const,
        outcome: result.outcome,
        override: result.override,
      });
    }
    return Object.freeze({
      error: overrideErrors[result.outcome],
      ok: false as const,
    });
  } catch {
    return Object.freeze({
      error: Object.freeze({
        code: "sourcing_surface_override_unavailable" as const,
        kind: "unavailable" as const,
      }),
      ok: false as const,
    });
  }
}
