import { autonomousSourcingPersonaCycleRequestedEnvelopeSchema } from "@provena/contracts";
import {
  autonomousSourcingCycleTriggers,
  type AutonomousSourcingBriefMissingPart,
  type AutonomousSourcingCycleTrigger,
  type AutonomousSourcingPersonaCycleOpenOutcome,
  type AutonomousSourcingPersonaCycleStage,
  type AutonomousSourcingPersonaCycleWriterState,
  type AutonomousSourcingPersonaRunFailureReason,
  type AutonomousSourcingPersonaRunStatus,
  type AutonomousSourcingPersonaSearchDropCountKey,
  type AutonomousSourcingPersonaSearchPlanStop,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type {
  AutonomousSourcingStageScope,
  AutonomousSourcingStageWorkerPort,
  ClaimAutonomousSourcingStageLookupsPortResult,
} from "../autonomous-sourcing-company-stage.ts";
import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingCycleWorkerPort,
  AutonomousSourcingStopReason,
  ClaimAutonomousSourcingCyclePortResult,
  DeadLetterAutonomousSourcingCyclePortResult,
} from "../autonomous-sourcing-cycle.ts";
import type { AutonomousSourcingActor } from "../autonomous-sourcing.ts";
import {
  snapshotAutonomousSourcingBrief,
  type AutonomousSourcingBriefSnapshotStore,
  type AutonomousSourcingBriefSource,
} from "./brief.ts";
import {
  planAutonomousSourcingPersonaSearches,
  type AutonomousSourcingPersonaSearchPlanPort,
} from "./persona-search-plan.ts";
import {
  runAutonomousSourcingPersonaSearchStep,
  type AutonomousSourcingPersonaSearchStepDependencies,
  type AutonomousSourcingPersonaSearchStepResult,
} from "./persona-search-run.ts";
import type { RunAutonomousSourcingRolePersonaUpkeepResult } from "./role-persona-upkeep.ts";

/**
 * The round of a Role in the role_personas persona mode, as the application sees it. A worker
 * command opens a round on a snapshot of the Role's brief; a second round function then runs it in
 * stages, each step claiming the round's job run for its lease, working and releasing it, and
 * the doors here are the ones that function calls for the parts only a persona round has: the
 * claim that refreshes the target list, the claim for stage lookups, the moves between stages, the
 * close and the dead letter. Every step output is an id, a closed code or a count: a persona, a
 * query, a profile and the claim token stay inside the step that read them.
 */

const personaCycleErrors = Object.freeze({
  briefRefused: "autonomous_sourcing_persona_cycle_brief_refused",
  finalizeRefused: "autonomous_sourcing_persona_cycle_finalize_refused",
  handOverRefused: "autonomous_sourcing_persona_cycle_hand_over_refused",
  planInvalid: "autonomous_sourcing_persona_plan_invalid",
  planRefused: "autonomous_sourcing_persona_plan_refused",
  upkeepInvalid: "autonomous_sourcing_persona_upkeep_invalid",
});

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export type OpenAutonomousSourcingPersonaCyclePortCommand = Readonly<{
  roleId: string;
  briefId: string;
  trigger: AutonomousSourcingCycleTrigger;
  requestedByMemberId: string | null;
  requestKey: string;
  correlationId: string;
}>;

export type OpenAutonomousSourcingPersonaCyclePortResult =
  | Readonly<{ outcome: "opened" | "replayed"; cycleId: string }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaCycleOpenOutcome,
        "opened" | "replayed"
      >;
    }>;

export type ClaimAutonomousSourcingPersonaCycleOptions = Readonly<{
  /**
   * False holds the lease and writes nothing else: a queued round is not moved to planning and no
   * target company is written, which the close of a round whose gate is off needs.
   */
  refreshTargets: boolean;
}>;

export type MoveAutonomousSourcingPersonaCycleStagePortCommand = Readonly<{
  cycleId: string;
  claimToken: string;
  toStatus: AutonomousSourcingPersonaCycleStage;
}>;

export type MoveAutonomousSourcingPersonaCycleStagePortResult =
  | Readonly<{
      outcome: "moved" | "unchanged";
      status: AutonomousSourcingCycleStatus;
      /** Planned searches the move settled as not reached. */
      notReachedCount: number;
    }>
  | Readonly<{
      outcome:
        | "not_planned"
        | "invalid_state"
        | "stale"
        | "not_found"
        | "invalid_request";
    }>;

/** What a round did, from its rows: ids and counts, never a persona, a query or a person. */
export type AutonomousSourcingPersonaCycleCounts = Readonly<{
  personasUsed: number;
  searchesPlanned: number;
  searchesSent: number;
  searchesNotSent: number;
  searchesSkipped: number;
  profilesFound: number;
  dropped: Readonly<
    Record<AutonomousSourcingPersonaSearchDropCountKey, number>
  >;
  stored: number;
  personaRun: Readonly<{
    status: AutonomousSourcingPersonaRunStatus;
    failureReason: AutonomousSourcingPersonaRunFailureReason | null;
  }> | null;
}>;

export type FinalizeAutonomousSourcingPersonaCyclePortResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      counts: AutonomousSourcingPersonaCycleCounts;
    }>
  | Readonly<{ outcome: "invalid_state" | "stale" | "invalid_request" }>;

export type LoadAutonomousSourcingPersonaCycleWriterPortResult =
  | Readonly<{
      outcome: "loaded";
      state: AutonomousSourcingPersonaCycleWriterState;
      runId: string | null;
      failureReason: AutonomousSourcingPersonaRunFailureReason | null;
      activePersonaCount: number;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

/** The worker's doors of the persona round. */
export interface AutonomousSourcingPersonaCycleWorkerPort {
  /**
   * Opens a round of a role_personas Role on a brief snapshot, once for a request key: the cycle,
   * its job run, the outbox event and an audit row are written together, and every pin is read in
   * that transaction. Refused, with nothing written, for anything the per-company start refuses and
   * for a brief that no longer matches its sources.
   */
  openAutonomousSourcingPersonaCycle: (
    command: OpenAutonomousSourcingPersonaCyclePortCommand,
  ) => Promise<OpenAutonomousSourcingPersonaCyclePortResult>;
  /** Claims a persona round for one step; `not_found` for a per-company cycle. */
  claimAutonomousSourcingPersonaCycle: (
    cycleId: string,
    options?: ClaimAutonomousSourcingPersonaCycleOptions,
  ) => Promise<ClaimAutonomousSourcingCyclePortResult>;
  claimAutonomousSourcingPersonaCycleStageLookups: (
    cycleId: string,
    scope: AutonomousSourcingStageScope,
  ) => Promise<ClaimAutonomousSourcingStageLookupsPortResult>;
  moveAutonomousSourcingPersonaCycleStage: (
    command: MoveAutonomousSourcingPersonaCycleStagePortCommand,
  ) => Promise<MoveAutonomousSourcingPersonaCycleStagePortResult>;
  finalizeAutonomousSourcingPersonaCycle: (
    command: Readonly<{
      cycleId: string;
      claimToken: string;
      stopReason: AutonomousSourcingStopReason | null;
    }>,
  ) => Promise<FinalizeAutonomousSourcingPersonaCyclePortResult>;
  deadLetterAutonomousSourcingPersonaCycle: (
    cycleId: string,
  ) => Promise<DeadLetterAutonomousSourcingCyclePortResult>;
  /** Reads where the persona writer stands for a round. Locks nothing, writes nothing. */
  loadAutonomousSourcingPersonaCycleWriter: (
    cycleId: string,
  ) => Promise<LoadAutonomousSourcingPersonaCycleWriterPortResult>;
}

/** The newest cycle of a Role in one shape for both persona modes. */
export type AutonomousSourcingCyclePanel = Readonly<{
  cycleId: string;
  cycleNumber: number;
  personaMode: "per_company" | "role_personas";
  status: AutonomousSourcingCycleStatus;
  trigger: AutonomousSourcingCycleTrigger;
  stopReason: AutonomousSourcingStopReason | null;
  failureReason: string | null;
  costMicroUsd: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  pins: Readonly<{
    policyVersionId: string;
    roleBrainVersionId: string;
    learningsVersionId: string | null;
    briefId: string | null;
  }>;
  counts:
    | Readonly<{
        mode: "per_company";
        companiesPlanned: number;
        searchesCount: number;
        profilesFound: number;
        judgedCount: number;
        queuedCount: number;
      }>
    | (Readonly<{ mode: "role_personas" }> &
        AutonomousSourcingPersonaCycleCounts);
}>;

export type LoadAutonomousSourcingCyclePanelResult =
  | Readonly<{
      outcome: "loaded";
      /** Null for a Role that has never had a cycle. */
      panel: AutonomousSourcingCyclePanel | null;
    }>
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>;

/** The web's read of the cycle panel. */
export interface AutonomousSourcingCyclePanelPort {
  loadAutonomousSourcingCyclePanel: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingCyclePanelResult>;
}

export async function loadAutonomousSourcingCyclePanel(
  port: Pick<
    AutonomousSourcingCyclePanelPort,
    "loadAutonomousSourcingCyclePanel"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
): Promise<LoadAutonomousSourcingCyclePanelResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  if (!isUuid(roleId)) return Object.freeze({ outcome: "role_not_found" });
  return port.loadAutonomousSourcingCyclePanel(actor, roleId);
}

// ---------------------------------------------------------------------------
// Starting a round
// ---------------------------------------------------------------------------

export type StartAutonomousSourcingPersonaCycleCommand = Readonly<{
  roleId: string;
  trigger: AutonomousSourcingCycleTrigger;
  /** The Member who asked, for the `manual` trigger and no other. */
  requestedByMemberId: string | null;
  /** A repeat of the same request returns the same round. */
  requestKey: string;
  correlationId: string;
}>;

export type StartAutonomousSourcingPersonaCycleResult =
  | Readonly<{ outcome: "opened" | "replayed"; cycleId: string }>
  | Readonly<{
      outcome: "not_ready";
      missing: readonly AutonomousSourcingBriefMissingPart[];
    }>
  | Readonly<{ outcome: "feature_disabled" }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaCycleOpenOutcome,
        "opened" | "replayed"
      >;
    }>;

/**
 * Opens a round on a snapshot of the Role's brief. The gate is checked before any door is
 * called. The brief is snapshotted first, since a round pins the brief it opened with, and a
 * brief that changed between the snapshot and the open is taken again once: a second change is
 * answered `brief_stale` and nothing is written. A brief that is not ready names every missing
 * part. Retrying with the same request key is safe, but a retry whose brief changed has other
 * input than the first request and answers `idempotency_conflict`; it takes a new key.
 */
export async function startAutonomousSourcingPersonaCycle(
  dependencies: Readonly<{
    briefs: Readonly<{
      source: Pick<
        AutonomousSourcingBriefSource,
        "loadAutonomousSourcingBriefInputs"
      >;
      store: Pick<
        AutonomousSourcingBriefSnapshotStore,
        "saveAutonomousSourcingBriefSnapshot"
      >;
    }>;
    doors: Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "openAutonomousSourcingPersonaCycle"
    >;
  }>,
  command: StartAutonomousSourcingPersonaCycleCommand,
  options: Readonly<{ rolePersonasEnabled: boolean }>,
): Promise<StartAutonomousSourcingPersonaCycleResult> {
  if (!options.rolePersonasEnabled) {
    return Object.freeze({ outcome: "feature_disabled" });
  }
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.requestKey) ||
    !isUuid(command.correlationId) ||
    !autonomousSourcingCycleTriggers.includes(command.trigger) ||
    (command.trigger === "manual") !== (command.requestedByMemberId !== null) ||
    (command.requestedByMemberId !== null &&
      !isUuid(command.requestedByMemberId))
  ) {
    return Object.freeze({ outcome: "invalid_request" });
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const snapshot = await snapshotAutonomousSourcingBrief(
      dependencies.briefs,
      command.roleId,
    );
    if (snapshot.outcome === "not_ready") {
      return Object.freeze({
        missing: snapshot.missing,
        outcome: "not_ready" as const,
      });
    }
    if (snapshot.outcome === "role_not_found") {
      return Object.freeze({ outcome: "role_not_found" });
    }
    if (snapshot.outcome === "sources_changed") {
      if (attempt === 0) continue;
      return Object.freeze({ outcome: "brief_stale" });
    }
    if (snapshot.outcome !== "saved" && snapshot.outcome !== "existing") {
      throw new Error(personaCycleErrors.briefRefused);
    }
    const opened = await dependencies.doors.openAutonomousSourcingPersonaCycle({
      briefId: snapshot.briefId,
      correlationId: command.correlationId,
      requestKey: command.requestKey,
      requestedByMemberId: command.requestedByMemberId,
      roleId: command.roleId,
      trigger: command.trigger,
    });
    if (opened.outcome === "brief_stale" && attempt === 0) continue;
    return Object.freeze(opened);
  }
  return Object.freeze({ outcome: "brief_stale" });
}

// ---------------------------------------------------------------------------
// The doors the shared steps take
// ---------------------------------------------------------------------------

/**
 * The doors of the per-company target step, with the claim of the persona round in place of the
 * per-company claim. The lookup, release and fail doors check the claim token and its lease, not the
 * job type, so they accept the claim the persona door wrote.
 */
export function autonomousSourcingPersonaCycleTargetDoors(
  port: Pick<
    AutonomousSourcingCycleWorkerPort,
    | "beginAutonomousSourcingTargetLookup"
    | "failAutonomousSourcingCycle"
    | "recordAutonomousSourcingTargetLookup"
    | "releaseAutonomousSourcingCycle"
  > &
    Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "claimAutonomousSourcingPersonaCycle"
    >,
): Pick<
  AutonomousSourcingCycleWorkerPort,
  | "beginAutonomousSourcingTargetLookup"
  | "claimAutonomousSourcingCycle"
  | "failAutonomousSourcingCycle"
  | "recordAutonomousSourcingTargetLookup"
  | "releaseAutonomousSourcingCycle"
> {
  return Object.freeze({
    beginAutonomousSourcingTargetLookup: (command) =>
      port.beginAutonomousSourcingTargetLookup(command),
    claimAutonomousSourcingCycle: (cycleId) =>
      port.claimAutonomousSourcingPersonaCycle(cycleId),
    failAutonomousSourcingCycle: (command) =>
      port.failAutonomousSourcingCycle(command),
    recordAutonomousSourcingTargetLookup: (command) =>
      port.recordAutonomousSourcingTargetLookup(command),
    releaseAutonomousSourcingCycle: (command) =>
      port.releaseAutonomousSourcingCycle(command),
  });
}

/** The doors of the stage lookups step, with the persona round's claim for stage lookups. */
export function autonomousSourcingPersonaCycleStageDoors(
  port: Pick<
    AutonomousSourcingStageWorkerPort,
    | "admitAutonomousSourcingStageCrustCall"
    | "beginAutonomousSourcingStageLookup"
    | "recordAutonomousSourcingStageLookup"
  > &
    Pick<AutonomousSourcingCycleWorkerPort, "releaseAutonomousSourcingCycle"> &
    Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "claimAutonomousSourcingPersonaCycleStageLookups"
    >,
): Pick<
  AutonomousSourcingStageWorkerPort,
  | "admitAutonomousSourcingStageCrustCall"
  | "beginAutonomousSourcingStageLookup"
  | "claimAutonomousSourcingStageLookups"
  | "recordAutonomousSourcingStageLookup"
> &
  Pick<AutonomousSourcingCycleWorkerPort, "releaseAutonomousSourcingCycle"> {
  return Object.freeze({
    admitAutonomousSourcingStageCrustCall: (command) =>
      port.admitAutonomousSourcingStageCrustCall(command),
    beginAutonomousSourcingStageLookup: (command) =>
      port.beginAutonomousSourcingStageLookup(command),
    claimAutonomousSourcingStageLookups: (cycleId, scope) =>
      port.claimAutonomousSourcingPersonaCycleStageLookups(cycleId, scope),
    recordAutonomousSourcingStageLookup: (command) =>
      port.recordAutonomousSourcingStageLookup(command),
    releaseAutonomousSourcingCycle: (command) =>
      port.releaseAutonomousSourcingCycle(command),
  });
}

// ---------------------------------------------------------------------------
// The persona writer and the upkeep, as the round reads them
// ---------------------------------------------------------------------------

export type CheckAutonomousSourcingPersonaCycleWriterResult =
  | Readonly<{
      outcome: AutonomousSourcingPersonaCycleWriterState;
      failureReason: AutonomousSourcingPersonaRunFailureReason | null;
      activePersonaCount: number;
    }>
  | Readonly<{ outcome: "not_found" }>;

/**
 * Where the persona writer stands for a round: `writing` while a run of the Role is open, whichever
 * round asked for it, `completed` or `failed` for the run this round's upkeep asked for, `none` when
 * it asked for none. An invalid id is refused before the door is called.
 */
export async function checkAutonomousSourcingPersonaCycleWriter(
  doors: Pick<
    AutonomousSourcingPersonaCycleWorkerPort,
    "loadAutonomousSourcingPersonaCycleWriter"
  >,
  command: Readonly<{ cycleId: string }>,
): Promise<CheckAutonomousSourcingPersonaCycleWriterResult> {
  if (!isUuid(command.cycleId)) return Object.freeze({ outcome: "not_found" });
  const loaded = await doors.loadAutonomousSourcingPersonaCycleWriter(
    command.cycleId,
  );
  if (loaded.outcome !== "loaded") {
    if (loaded.outcome === "not_found") {
      return Object.freeze({ outcome: "not_found" });
    }
    throw new Error(personaCycleErrors.planInvalid);
  }
  return Object.freeze({
    activePersonaCount: loaded.activePersonaCount,
    failureReason: loaded.failureReason,
    outcome: loaded.state,
  });
}

/** A stop a round keeps, and whether it ends the round's paid stages. */
export type AutonomousSourcingPersonaCycleStop = Readonly<{
  stopReason: AutonomousSourcingStopReason;
  /** A hard stop skips the plan and the searches; a soft one leaves personas that can be searched. */
  hard: boolean;
}>;

/**
 * What a failed persona writer run means for the round. The switch off, an inactive Role and a spent
 * cap end the round's paid stages. An unavailable prompt and any other failure leave the personas
 * the Role already has, so the round keeps going with them and records the stop only when it has
 * none to plan with.
 */
export function autonomousSourcingPersonaCycleWriterStop(
  failureReason: AutonomousSourcingPersonaRunFailureReason | null,
): AutonomousSourcingPersonaCycleStop | null {
  if (failureReason === null) return null;
  if (
    failureReason === "not_enabled" ||
    failureReason === "role_inactive" ||
    failureReason === "cycle_cap_reached" ||
    failureReason === "monthly_cap_reached"
  ) {
    return Object.freeze({ hard: true, stopReason: failureReason });
  }
  return Object.freeze({
    hard: false,
    stopReason:
      failureReason === "prompt_unavailable"
        ? ("persona_prompt_unavailable" as const)
        : ("persona_agent_unavailable" as const),
  });
}

/** What the round does after the upkeep. */
export type AutonomousSourcingPersonaCycleUpkeepNext =
  | Readonly<{ next: "plan" }>
  | Readonly<{ next: "wait_for_writer" }>
  | Readonly<{
      next: "stop";
      stopReason: Extract<
        AutonomousSourcingStopReason,
        "not_enabled" | "role_inactive"
      >;
    }>
  | Readonly<{ next: "ended" }>;

/**
 * Reads the upkeep's answer. A decision to reuse the personas, and a round already planned, plan at
 * once. A request for the writer, one that was open already and a replay of a decision to write wait
 * for the run to end, and the round plans after it whether it completed or failed. A switch that is
 * off, a Role that is not active and a cycle of another mode stop the round, and a cycle that ended
 * or is gone ends the step. A request the door refused as malformed is a defect and throws.
 */
export function autonomousSourcingPersonaCycleUpkeepNext(
  result: RunAutonomousSourcingRolePersonaUpkeepResult,
): AutonomousSourcingPersonaCycleUpkeepNext {
  switch (result.outcome) {
    case "reused":
    case "already_planned":
      return Object.freeze({ next: "plan" });
    case "writing_requested":
    case "writer_busy":
      return Object.freeze({ next: "wait_for_writer" });
    case "replayed":
      return Object.freeze({
        next: result.decision === "write" ? "wait_for_writer" : "plan",
      });
    case "not_enabled":
    case "not_role_personas":
      return Object.freeze({ next: "stop", stopReason: "not_enabled" });
    case "role_inactive":
      return Object.freeze({ next: "stop", stopReason: "role_inactive" });
    case "cycle_ended":
    case "not_found":
      return Object.freeze({ next: "ended" });
    case "invalid_request":
      throw new Error(personaCycleErrors.upkeepInvalid);
  }
}

// ---------------------------------------------------------------------------
// The plan, the searches, the hand-over, the close
// ---------------------------------------------------------------------------

type ReleaseDoor = Pick<
  AutonomousSourcingCycleWorkerPort,
  "releaseAutonomousSourcingCycle"
>;
type ClaimDoor = Pick<
  AutonomousSourcingPersonaCycleWorkerPort,
  "claimAutonomousSourcingPersonaCycle"
>;

export type AutonomousSourcingPersonaCyclePlanStepResult = Readonly<{
  /**
   * `planned`: the plan holds searches and the round moved to searching. `nothing_planned`: the plan
   * holds none, so the round has nothing to search and stays where it is. `busy`, `stale` and
   * `not_found` end the step with nothing done.
   */
  outcome: "planned" | "nothing_planned" | "busy" | "stale" | "not_found";
  plannedCount: number;
  notSentCount: number;
  exhaustedPersonaCount: number;
  /** A cap the plan stopped at; the plan's own search limit is not a stop. */
  stopReason: Extract<
    AutonomousSourcingStopReason,
    "cycle_cap_reached" | "monthly_cap_reached"
  > | null;
  /** When a busy lease ends. */
  retryAt: string | null;
}>;

function planStepResult(
  outcome: AutonomousSourcingPersonaCyclePlanStepResult["outcome"],
  fields: Partial<
    Omit<AutonomousSourcingPersonaCyclePlanStepResult, "outcome">
  > = {},
): AutonomousSourcingPersonaCyclePlanStepResult {
  return Object.freeze({
    exhaustedPersonaCount: 0,
    notSentCount: 0,
    plannedCount: 0,
    retryAt: null,
    stopReason: null,
    ...fields,
    outcome,
  });
}

function planStop(
  stop: AutonomousSourcingPersonaSearchPlanStop | null,
): AutonomousSourcingPersonaCyclePlanStepResult["stopReason"] {
  return stop === "cycle_cap_reached" || stop === "monthly_cap_reached"
    ? stop
    : null;
}

/**
 * Plans the round's searches under the round's claim and moves the round to searching when the plan
 * holds any. The plan is saved before any spend. A plan the database refuses is built again once by
 * the plan itself; a second refusal releases the claim and throws, so a retry plans from rows read
 * again.
 */
export async function planAutonomousSourcingPersonaCycleStep(
  dependencies: Readonly<{
    doors: ClaimDoor &
      ReleaseDoor &
      Pick<
        AutonomousSourcingPersonaCycleWorkerPort,
        "moveAutonomousSourcingPersonaCycleStage"
      >;
    plan: AutonomousSourcingPersonaSearchPlanPort;
    mentionsProtectedAttribute: (text: string) => boolean;
  }>,
  command: Readonly<{ cycleId: string; correlationId: string }>,
): Promise<AutonomousSourcingPersonaCyclePlanStepResult> {
  const { doors } = dependencies;
  const claim = await doors.claimAutonomousSourcingPersonaCycle(
    command.cycleId,
  );
  if (claim.outcome === "busy") {
    return planStepResult("busy", { retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed") return planStepResult(claim.outcome);

  const release = async (): Promise<boolean> =>
    (
      await doors.releaseAutonomousSourcingCycle({
        claimToken: claim.claimToken,
        cycleId: command.cycleId,
      })
    ).outcome === "released";

  const planned = await planAutonomousSourcingPersonaSearches(
    dependencies.plan,
    { correlationId: command.correlationId, cycleId: command.cycleId },
    { mentionsProtectedAttribute: dependencies.mentionsProtectedAttribute },
  );
  if (planned.outcome !== "planned" && planned.outcome !== "replayed") {
    await release();
    if (planned.outcome === "refused") {
      throw new Error(personaCycleErrors.planRefused);
    }
    if (planned.outcome === "not_found") return planStepResult("not_found");
    if (
      planned.outcome === "stale" ||
      planned.outcome === "not_role_personas"
    ) {
      return planStepResult("stale");
    }
    throw new Error(personaCycleErrors.planInvalid);
  }

  const { summary } = planned;
  if (summary.plannedCount > 0) {
    const moved = await doors.moveAutonomousSourcingPersonaCycleStage({
      claimToken: claim.claimToken,
      cycleId: command.cycleId,
      toStatus: "searching",
    });
    if (moved.outcome !== "moved" && moved.outcome !== "unchanged") {
      await release();
      if (moved.outcome === "not_found") return planStepResult("not_found");
      if (moved.outcome === "stale") return planStepResult("stale");
      throw new Error(personaCycleErrors.planInvalid);
    }
  }
  if (!(await release())) return planStepResult("stale");

  return planStepResult(
    summary.plannedCount > 0 ? "planned" : "nothing_planned",
    {
      exhaustedPersonaCount: summary.exhaustedPersonaIds.length,
      notSentCount: summary.notSentCount,
      plannedCount: summary.plannedCount,
      stopReason: planStop(summary.stopReason),
    },
  );
}

export type AutonomousSourcingPersonaCycleSearchRoundResult = Readonly<{
  outcome: AutonomousSourcingPersonaSearchStepResult["outcome"] | "busy";
  stopReason: AutonomousSourcingStopReason | null;
  searched: number;
  stored: number;
  suppressed: number;
  duplicates: number;
  /** When the shared gate next admits a search, or a busy lease ends. */
  retryAt: string | null;
}>;

/**
 * Runs one round of persona searches under the round's claim and releases it. The step never sees
 * the claim token. A throw from the step leaves the paid search dispatched, and the claim is
 * released so that the retry's claim settles it as interrupted instead of waiting out the lease.
 */
export async function runAutonomousSourcingPersonaCycleSearchRound(
  dependencies: Omit<AutonomousSourcingPersonaSearchStepDependencies, "doors"> &
    Readonly<{
      doors: AutonomousSourcingPersonaSearchStepDependencies["doors"] &
        ClaimDoor &
        ReleaseDoor;
    }>,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingPersonaCycleSearchRoundResult> {
  const { doors } = dependencies;
  const claim = await doors.claimAutonomousSourcingPersonaCycle(
    command.cycleId,
  );
  const empty = {
    duplicates: 0,
    retryAt: null,
    searched: 0,
    stopReason: null,
    stored: 0,
    suppressed: 0,
  };
  if (claim.outcome === "busy") {
    return Object.freeze({
      ...empty,
      outcome: "busy" as const,
      retryAt: claim.retryAt,
    });
  }
  if (claim.outcome !== "claimed") {
    return Object.freeze({ ...empty, outcome: claim.outcome });
  }
  const release = async () =>
    doors.releaseAutonomousSourcingCycle({
      claimToken: claim.claimToken,
      cycleId: command.cycleId,
    });

  let result: AutonomousSourcingPersonaSearchStepResult;
  try {
    result = await runAutonomousSourcingPersonaSearchStep(
      dependencies,
      command,
    );
  } catch (error) {
    try {
      await release();
    } catch {
      // The step's own failure is the one to report.
    }
    throw error;
  }
  const released = await release();
  return Object.freeze({
    duplicates: result.duplicates,
    outcome: released.outcome === "released" ? result.outcome : "stale",
    retryAt: result.retryAt,
    searched: result.searched,
    stopReason: result.stopReason,
    stored: result.stored,
    suppressed: result.suppressed,
  });
}

export type AutonomousSourcingPersonaCycleHandOverResult =
  | Readonly<{ outcome: "handed_over"; notReachedCount: number }>
  | Readonly<{ outcome: "busy"; retryAt: string | null }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Moves the round to judging under its claim and releases it. Every planned search the round never
 * sent is settled as not sent and not reached by the move. Judging itself is a later stage: the
 * results the searches stored wait for it.
 */
export async function handOverAutonomousSourcingPersonaCycleToJudging(
  doors: ClaimDoor &
    ReleaseDoor &
    Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "moveAutonomousSourcingPersonaCycleStage"
    >,
  command: Readonly<{ cycleId: string }>,
): Promise<AutonomousSourcingPersonaCycleHandOverResult> {
  const claim = await doors.claimAutonomousSourcingPersonaCycle(
    command.cycleId,
  );
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed")
    return Object.freeze({ outcome: claim.outcome });
  const moved = await doors.moveAutonomousSourcingPersonaCycleStage({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
    toStatus: "judging",
  });
  const released = await doors.releaseAutonomousSourcingCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
  });
  if (moved.outcome === "not_found")
    return Object.freeze({ outcome: "not_found" });
  if (moved.outcome === "stale" || released.outcome !== "released") {
    return Object.freeze({ outcome: "stale" });
  }
  if (moved.outcome !== "moved" && moved.outcome !== "unchanged") {
    throw new Error(personaCycleErrors.handOverRefused);
  }
  return Object.freeze({
    notReachedCount: moved.notReachedCount,
    outcome: "handed_over" as const,
  });
}

export type FinalizeAutonomousSourcingPersonaCycleStepResult =
  | Readonly<{
      outcome: "completed" | "replayed";
      counts: AutonomousSourcingPersonaCycleCounts;
    }>
  | Readonly<{ outcome: "busy"; retryAt: string | null }>
  | Readonly<{ outcome: "stale" | "not_found" }>;

/**
 * Closes the round: claim, then finalize inside one step so the claim token never leaves it. The
 * claim holds only the lease, so a round whose gate is off closes without a target being written.
 * A claim that finds the round already ended is `stale`, which is how a retry of a step whose result
 * was lost ends.
 */
export async function finalizeAutonomousSourcingPersonaCycleStep(
  doors: ClaimDoor &
    Pick<
      AutonomousSourcingPersonaCycleWorkerPort,
      "finalizeAutonomousSourcingPersonaCycle"
    >,
  command: Readonly<{
    cycleId: string;
    stopReason: AutonomousSourcingStopReason | null;
  }>,
): Promise<FinalizeAutonomousSourcingPersonaCycleStepResult> {
  const claim = await doors.claimAutonomousSourcingPersonaCycle(
    command.cycleId,
    {
      refreshTargets: false,
    },
  );
  if (claim.outcome === "busy") {
    return Object.freeze({ outcome: "busy" as const, retryAt: claim.retryAt });
  }
  if (claim.outcome !== "claimed")
    return Object.freeze({ outcome: claim.outcome });
  const finalized = await doors.finalizeAutonomousSourcingPersonaCycle({
    claimToken: claim.claimToken,
    cycleId: command.cycleId,
    stopReason: command.stopReason,
  });
  if (finalized.outcome === "completed" || finalized.outcome === "replayed") {
    return Object.freeze(finalized);
  }
  if (finalized.outcome === "stale") return Object.freeze({ outcome: "stale" });
  // The claim settled everything a dead holder left, so no state or request can refuse.
  throw new Error(personaCycleErrors.finalizeRefused);
}

/**
 * The retries-exhausted state. An envelope that no longer parses is `not_found`: guessing at a record
 * id would dead-letter somebody else's cycle.
 */
export async function deadLetterAutonomousSourcingPersonaCycle(
  doors: Pick<
    AutonomousSourcingPersonaCycleWorkerPort,
    "deadLetterAutonomousSourcingPersonaCycle"
  >,
  eventData: unknown,
): Promise<DeadLetterAutonomousSourcingCyclePortResult> {
  const original =
    autonomousSourcingPersonaCycleRequestedEnvelopeSchema.safeParse(eventData);
  if (!original.success) {
    return Object.freeze({ outcome: "not_found" as const });
  }
  return doors.deadLetterAutonomousSourcingPersonaCycle(original.data.recordId);
}
