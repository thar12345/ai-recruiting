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

export type ApproveAndRunSourcingProposalPort = SourcingWorkspacePort &
  RoleSourcingActivationPort &
  Pick<SourcingRunPort, "requestSourcingRun">;

export type ApproveAndRunSourcingProposalCommand = Readonly<{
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
  /**
   * For a caller that only starts a search someone else already approved: the
   * command then never approves a strategy or activates a Role as a side
   * effect. The current version must already be the approved one and the Role
   * active, or it refuses before writing. It also leaves the run-in-progress
   * checks to the run door, whose idempotency key answers a repeated request
   * with the run it already made; the checks here would refuse that repeat
   * before it got there. The agent chat's confirmation does not set it: the
   * Member's confirmation is the approval of the version the card showed.
   * Omitted, the command behaves as it does for the Sourcing tab.
   */
  requireApprovedVersion?: boolean;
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
  const approvedOnly = command.requireApprovedVersion === true;
  if (
    activation.roleStatus !== "active" &&
    (approvedOnly || activation.roleStatus !== "draft")
  ) {
    return "role_locked";
  }
  if (activation.readiness === "company_inactive") return "company_inactive";
  if (
    snapshot.currentVersion === null ||
    snapshot.currentVersionId !== command.versionId ||
    (approvedOnly && !versionAlreadyApproved) ||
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
  if (approvedOnly) return null;
  if (snapshot.activeRun !== null) {
    return snapshot.activeRun.strategyId === command.strategyId
      ? "run_active"
      : "other_thread_run_active";
  }
  return null;
}
