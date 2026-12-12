/**
 * Approve a sourcing proposal, activate a draft Role and request the Exa
 * search, as one command that the Sourcing tab and any other caller share.
 *
 * The three steps stay three doors, each under its own locks, with no shared
 * transaction. What makes that safe is the order and the outcome: everything
 * a door would refuse and this command can read is checked before the first
 * write, money is spent only by the last step, and the outcome names which
 * steps landed so a caller can say so. A retry with the same key and inputs
 * finishes the rest: an approved version is not approved twice, activation
 * replays, and the run request is idempotent.
 *
 * The command owns the run settings, so no caller chooses a spend limit.
 */

import {
  isSourcingChecklistV2Spec,
  sourcingRunDefaultCostCapMicroUsd,
  sourcingCompensationPolicySchema,
  type SourcingCompensationPolicy,
} from "@provena/contracts";

import {
  loadRoleSourcingActivation,
  activateRoleForSourcing,
  type ActivateRoleForSourcingOutcome,
  type RoleSourcingActivationPort,
} from "./role-sourcing-activation.ts";
import {
  requestSourcingRun,
  type RequestedSourcingRun,
  type RequestSourcingRunResult,
  type RunSourcingRunClock,
  type SourcingRunPort,
} from "./sourcing-run.ts";
import {
  loadSourcingWorkspace,
  setSourcingStrategyApproval,
  type SetSourcingStrategyApprovalResult,
  type SourcingWorkspacePort,
} from "./sourcing-workspace.ts";

/** What a search is asked for from a proposal, Try again or Find more: the
 * default dollar cap, the plan's own variant count (the door bounds it) and
 * fifty matches. No browser or chat chooses them. */
export const sourcingProposalRunSettings = Object.freeze({
  batchSize: 100,
  costCapMicroUsd: sourcingRunDefaultCostCapMicroUsd,
  creditCapMilli: null,
  providerQuery: null,
  queryVariantCap: null,
  requestedMatchCount: 50,
  source: "exa_search",
} as const);

export type RequestExaSourcingRunRequest = Readonly<{
  compensationPolicy?: SourcingCompensationPolicy | null;
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  idempotencyKey: string;
  /** The run this one continues ("Find more"); omitted for a fresh search. */
  parentRunId?: string;
  /** The UTC date the pool is compiled for. Today's, by the clock, when
   * omitted or null; a continuation passes its lineage's pinned date. */
  poolAsOfDateUtc?: string | null;
  roleId: string;
  strategyId: string;
  versionId: string;
  versionLockVersion: bigint | null;
}>;

/** Request an Exa search with `sourcingProposalRunSettings`. */
export function requestExaSourcingRun(
  port: Pick<SourcingRunPort, "requestSourcingRun">,
  request: RequestExaSourcingRunRequest,
  clock: RunSourcingRunClock,
): Promise<RequestSourcingRunResult> {
  return requestSourcingRun(port, {
    ...sourcingProposalRunSettings,
    ...(request.compensationPolicy === undefined
      ? {}
      : { compensationPolicy: request.compensationPolicy }),
    actorAuthUserId: request.actorAuthUserId,
    actorMemberId: request.actorMemberId,
    correlationId: request.correlationId,
    idempotencyKey: request.idempotencyKey,
    ...(request.parentRunId === undefined
      ? {}
      : { parentRunId: request.parentRunId }),
    poolAsOfDateUtc:
      request.poolAsOfDateUtc ?? clock.now().toISOString().slice(0, 10),
    roleId: request.roleId,
    strategyId: request.strategyId,
    versionId: request.versionId,
    versionLockVersion: request.versionLockVersion,
  });
}

export type ContinueExaSourcingSearchPort = Pick<
  SourcingWorkspacePort,
  "loadSourcingWorkspace"
> &
  Pick<SourcingRunPort, "requestSourcingRun">;

export type ContinueExaSourcingSearchCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  /** The key under which a repeat of this continuation replays its run. */
  idempotencyKey: string;
  /**
   * What a caller that drew a card (or a button) saw: the thread's current
   * version and its lock. When set, a thread that has moved on, or whose
   * current version was never approved, is refused instead of continued. Left
   * out, the request door alone decides, as the Sourcing tab does.
   */
  expected?: Readonly<{ lockVersion: bigint; versionId: string }>;
  /** The search the caller is looking at; it must still be the thread's newest. */
  parentRunId: string;
  roleId: string;
  strategyId: string;
}>;

export type ContinueExaSourcingSearchResult =
  | RequestSourcingRunResult
  | Extract<Awaited<ReturnType<typeof loadSourcingWorkspace>>, { ok: false }>;

function continuationRefusal(
  code:
    | "sourcing_run_conflict"
    | "sourcing_run_continuation_unavailable"
    | "sourcing_strategy_not_approved",
) {
  return Object.freeze({
    error: Object.freeze({ code, kind: "conflict" as const }),
    ok: false as const,
  });
}

/**
 * Find more: continues the thread's newest Exa search into a child run that
 * issues the next query variants of the same plan, under the lineage's pinned
 * pool date. The Sourcing tab's button and the agent chat's confirmation share
 * it so their checks cannot drift. This covers there being a completed Exa run
 * that the caller is looking at; the request door is the authority on whether
 * the parent can still be continued (variants left, the same pool, an approved
 * version, no other run active) and a replay under the same key answers with
 * the run it already made.
 */
export async function continueExaSourcingSearch(
  port: ContinueExaSourcingSearchPort,
  command: ContinueExaSourcingSearchCommand,
  clock: RunSourcingRunClock,
): Promise<ContinueExaSourcingSearchResult> {
  const actor = {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
  };
  const workspace = await loadSourcingWorkspace(
    port,
    actor,
    command.roleId,
    command.strategyId,
  );
  if (!workspace.ok) return workspace;
  const snapshot = workspace.snapshot;
  const latestRun = snapshot.latestRun;
  if (
    snapshot.strategyId === null ||
    snapshot.currentVersionId === null ||
    latestRun === null ||
    latestRun.source !== "exa_search"
  ) {
    return continuationRefusal("sourcing_run_continuation_unavailable");
  }
  // Find more continues the search the caller is looking at, and only while it
  // is still the newest and completed: a stale card or tab never continues a
  // different run.
  if (
    latestRun.id !== command.parentRunId ||
    latestRun.status !== "completed"
  ) {
    return continuationRefusal("sourcing_run_conflict");
  }
  const { expected } = command;
  if (expected !== undefined) {
    if (
      snapshot.currentVersionId !== expected.versionId ||
      snapshot.lockVersion !== expected.lockVersion
    ) {
      return continuationRefusal("sourcing_run_conflict");
    }
    if (snapshot.latestApprovedVersionId !== snapshot.currentVersionId) {
      return continuationRefusal("sourcing_strategy_not_approved");
    }
  }
  return requestExaSourcingRun(
    port,
    {
      ...actor,
      correlationId: command.correlationId,
      idempotencyKey: command.idempotencyKey,
      parentRunId: latestRun.id,
      poolAsOfDateUtc: latestRun.lineageScanPoolAsOfDate,
      roleId: command.roleId,
      strategyId: snapshot.strategyId,
      versionId: snapshot.currentVersionId,
      versionLockVersion: snapshot.lockVersion,
    },
    clock,
  );
}

export type ApproveAndRunSourcingProposalPort = SourcingWorkspacePort &
  RoleSourcingActivationPort &
  Pick<SourcingRunPort, "requestSourcingRun">;

export type ApproveAndRunSourcingProposalCommand = Readonly<{
  compensationPolicy?: SourcingCompensationPolicy | null;
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  /** Shared by the activation and the run request, so a retry replays them. */
  idempotencyKey: string;
  /** The strategy lock the proposal was drawn with. Not compared once the
   * version is already approved: it moves with the approval itself. */
  expectedLockVersion: bigint;
  /** The Role's lock when the proposal was drawn for a draft Role; null for an
   * active one. */
  expectedRoleLockVersion: bigint | null;
  /** The zone the Member chose for a draft Role; null for an active one. */
  reviewedTimeZone: string | null;
  roleId: string;
  strategyId: string;
  versionId: string;
}>;

/** The steps that are stored, whatever the outcome says next. */
export type ApproveAndRunLanded = Readonly<{
  activation: "activated" | "replayed" | "not_needed" | "none";
  approval: "approved" | "already_approved" | "none";
}>;

export type ApproveAndRunPrecheckRefusalCode =
  | "role_locked"
  | "company_inactive"
  | "not_current_version"
  | "role_changed"
  | "role_brain_not_approved"
  | "plan_missing"
  | "turn_in_flight"
  | "run_active"
  | "other_thread_run_active"
  | "time_zone_missing";

export type ApproveAndRunSourcingProposalOutcome =
  | Readonly<{
      landed: ApproveAndRunLanded;
      outcome: "run_requested";
      run: RequestedSourcingRun;
    }>
  | Readonly<{
      code: "actor_forbidden" | "role_not_found" | "thread_not_found";
      outcome: "read_refused";
    }>
  | Readonly<{
      code: ApproveAndRunPrecheckRefusalCode;
      outcome: "precheck_refused";
    }>
  | Readonly<{
      error: Extract<SetSourcingStrategyApprovalResult, { ok: false }>["error"];
      outcome: "approval_refused";
    }>
  | Readonly<{
      landed: ApproveAndRunLanded;
      outcome: "activation_refused";
      reason: Exclude<ActivateRoleForSourcingOutcome, "activated" | "replayed">;
    }>
  | Readonly<{
      error: Extract<RequestSourcingRunResult, { ok: false }>["error"];
      landed: ApproveAndRunLanded;
      outcome: "run_refused";
    }>
  | Readonly<{
      landed: ApproveAndRunLanded;
      outcome: "unavailable";
      step: "activation" | "run";
    }>;

/**
 * Approve the proposal's exact version, activate a draft Role, and request
 * the search; or, for a version already approved, activate and request it.
 *
 * Refusals the command can foresee return before anything is written, in the
 * order the Member can fix them. A refusal from a door after an earlier step
 * landed leaves that step stored and says so in `landed`. A port that throws
 * after something landed returns `unavailable` with `landed`; a throw before
 * any write propagates, since nothing needs reporting.
 */
export async function approveAndRunSourcingProposal(
  port: ApproveAndRunSourcingProposalPort,
  command: ApproveAndRunSourcingProposalCommand,
  clock: RunSourcingRunClock,
): Promise<ApproveAndRunSourcingProposalOutcome> {
  if (
    command.compensationPolicy !== undefined &&
    command.compensationPolicy !== null &&
    !sourcingCompensationPolicySchema.safeParse(command.compensationPolicy)
      .success
  ) {
    return {
      outcome: "run_refused",
      landed: { activation: "none", approval: "none" },
      error: { kind: "conflict", code: "sourcing_run_conflict" },
    };
  }
  const actor = {
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
  };

  const before = await loadRoleSourcingActivation(
    port,
    actor,
    command.roleId,
    command.strategyId,
  );
  if (before.outcome !== "loaded") {
    return Object.freeze({ code: before.outcome, outcome: "read_refused" });
  }
  const workspace = await loadSourcingWorkspace(
    port,
    actor,
    command.roleId,
    command.strategyId,
  );
  if (!workspace.ok) {
    return Object.freeze({
      code: readRefusalCodes[workspace.error.code],
      outcome: "read_refused",
    });
  }

  const activation = before.snapshot;
  const snapshot = workspace.snapshot;
  const versionAlreadyApproved =
    snapshot.currentVersionId === command.versionId &&
    snapshot.latestApprovedVersionId === command.versionId;

  const refused = foreseeableRefusal(
    command,
    activation,
    snapshot,
    versionAlreadyApproved,
  );
  if (refused !== null) {
    return Object.freeze({ code: refused, outcome: "precheck_refused" });
  }

  let draft: Readonly<{
    reviewedTimeZone: string;
    roleLockVersion: bigint;
  }> | null = null;
  if (activation.roleStatus === "draft") {
    const reviewedTimeZone = command.reviewedTimeZone?.trim() ?? "";
    if (reviewedTimeZone === "" || command.expectedRoleLockVersion === null) {
      return Object.freeze({
        code: "time_zone_missing",
        outcome: "precheck_refused",
      });
    }
    draft = Object.freeze({
      reviewedTimeZone,
      roleLockVersion: command.expectedRoleLockVersion,
    });
  }

  let landedApproval: ApproveAndRunLanded["approval"] = "none";
  let landedActivation: ApproveAndRunLanded["activation"] = "none";
  const landed = (): ApproveAndRunLanded =>
    Object.freeze({ activation: landedActivation, approval: landedApproval });
  const somethingLanded = () =>
    landedApproval === "approved" ||
    landedActivation === "activated" ||
    landedActivation === "replayed";

  // A version already approved needs no second approval: a Member starting a
  // search that never started, was stopped, or follows an approval that landed
  // before a later step was refused.
  let strategyLockVersion = snapshot.lockVersion;
  if (versionAlreadyApproved) {
    landedApproval = "already_approved";
  } else {
    const approval = await setSourcingStrategyApproval(port, {
      ...actor,
      approved: true,
      correlationId: command.correlationId,
      expectedCurrentVersionId: command.versionId,
      expectedLockVersion: command.expectedLockVersion,
      roleId: command.roleId,
      strategyId: command.strategyId,
    });
    if (!approval.ok) {
      return Object.freeze({
        error: approval.error,
        outcome: "approval_refused",
      });
    }
    landedApproval = "approved";
    strategyLockVersion = approval.lockVersion;
  }

  if (draft === null) {
    landedActivation = "not_needed";
  } else {
    if (activation.roleBrainVersionId === null) {
      return Object.freeze({
        landed: landed(),
        outcome: "activation_refused",
        reason: "role_brain_not_approved",
      });
    }
    let activated: Awaited<ReturnType<typeof activateRoleForSourcing>>;
    try {
      activated = await activateRoleForSourcing(port, {
        ...actor,
        correlationId: command.correlationId,
        expectedCompanyBrainVersionId: activation.companyBrainVersionId,
        expectedCompanyId: activation.companyId,
        expectedRoleBrainVersionId: activation.roleBrainVersionId,
        expectedRoleLockVersion: draft.roleLockVersion,
        expectedStrategyId: command.strategyId,
        expectedStrategyLockVersion:
          strategyLockVersion ?? command.expectedLockVersion,
        expectedStrategyVersionId: command.versionId,
        idempotencyKey: command.idempotencyKey,
        reviewedTimeZone: draft.reviewedTimeZone,
        roleId: command.roleId,
      });
    } catch (error) {
      if (somethingLanded()) {
        return Object.freeze({
          landed: landed(),
          outcome: "unavailable",
          step: "activation",
        });
      }
      throw error;
    }
    if (activated.outcome !== "activated" && activated.outcome !== "replayed") {
      return Object.freeze({
        landed: landed(),
        outcome: "activation_refused",
        reason: activated.outcome,
      });
    }
    landedActivation = activated.outcome;
  }

  let run: RequestSourcingRunResult;
  try {
    run = await requestExaSourcingRun(
      port,
      {
        ...actor,
        ...(command.compensationPolicy === undefined
          ? {}
          : { compensationPolicy: command.compensationPolicy }),
        correlationId: command.correlationId,
        idempotencyKey: command.idempotencyKey,
        roleId: command.roleId,
        strategyId: command.strategyId,
        versionId: command.versionId,
        versionLockVersion: strategyLockVersion,
      },
      clock,
    );
  } catch (error) {
    if (somethingLanded()) {
      return Object.freeze({
        landed: landed(),
        outcome: "unavailable",
        step: "run",
      });
    }
    throw error;
  }
  if (!run.ok) {
    return Object.freeze({
      error: run.error,
      landed: landed(),
      outcome: "run_refused",
    });
  }
  return Object.freeze({
    landed: landed(),
    outcome: "run_requested",
    run: run.run,
  });
}

const readRefusalCodes = {
  sourcing_workspace_forbidden: "actor_forbidden",
  sourcing_workspace_role_not_found: "role_not_found",
  sourcing_workspace_thread_not_found: "thread_not_found",
} as const;

/**
 * What the doors would refuse and the command can read, in the order the
 * Member can fix it. Null when nothing foreseeable stands in the way.
 */
function foreseeableRefusal(
  command: ApproveAndRunSourcingProposalCommand,
  activation: Extract<
    Awaited<ReturnType<typeof loadRoleSourcingActivation>>,
    { outcome: "loaded" }
  >["snapshot"],
  snapshot: Extract<
    Awaited<ReturnType<typeof loadSourcingWorkspace>>,
    { ok: true }
  >["snapshot"],
  versionAlreadyApproved: boolean,
): ApproveAndRunPrecheckRefusalCode | null {
  if (activation.roleStatus !== "active" && activation.roleStatus !== "draft") {
    return "role_locked";
  }
  if (activation.readiness === "company_inactive") return "company_inactive";
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId !== command.versionId ||
    (!versionAlreadyApproved &&
      snapshot.lockVersion !== command.expectedLockVersion)
  ) {
    return "not_current_version";
  }
  if (
    activation.roleStatus === "draft" &&
    command.expectedRoleLockVersion !== null &&
    activation.roleLockVersion !== command.expectedRoleLockVersion
  ) {
    return "role_changed";
  }
  if (!snapshot.roleBrainApproved) return "role_brain_not_approved";
  if (!isSourcingChecklistV2Spec(snapshot.currentVersion.spec)) {
    return "plan_missing";
  }
  const turnInFlight =
    snapshot.turns.some(
      (turn) => turn.status === "pending" || turn.status === "processing",
    ) ||
    snapshot.threads.some(
      (thread) => thread.id === command.strategyId && thread.hasActiveTurn,
    );
  if (turnInFlight) return "turn_in_flight";
  if (snapshot.activeRun !== null) {
    return snapshot.activeRun.strategyId === command.strategyId
      ? "run_active"
      : "other_thread_run_active";
  }
  return null;
}
