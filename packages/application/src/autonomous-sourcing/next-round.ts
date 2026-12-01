import {
  autonomousSourcingWeeklyTargetRange,
  type AutonomousSourcingBriefMissingPart,
  type AutonomousSourcingCycleTrigger,
  type AutonomousSourcingExtraRoundOutcome,
  type AutonomousSourcingMemberPauseOutcome,
  type AutonomousSourcingNextPersonaCycleExtraOutcome,
  type AutonomousSourcingNextRoundKind,
  type AutonomousSourcingPersonaCycleOpenOutcome,
  type AutonomousSourcingPersonaMode,
  type AutonomousSourcingPersonaVisitOutcome,
  type AutonomousSourcingResumeLifted,
  type AutonomousSourcingResumeV2Outcome,
  type AutonomousSourcingWeeklyTargetOutcome,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type {
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
} from "../autonomous-sourcing.ts";
import type { AutonomousSourcingAdvanceState } from "../autonomous-sourcing-advance.ts";
import type {
  AutonomousSourcingCycleStatus,
  AutonomousSourcingStopReason,
} from "../autonomous-sourcing-cycle.ts";
import type {
  AutonomousSourcingBriefSnapshotStore,
  AutonomousSourcingBriefSource,
} from "./brief.ts";
import {
  startAutonomousSourcingPersonaCycle,
  type OpenAutonomousSourcingPersonaCyclePortCommand,
  type OpenAutonomousSourcingPersonaCyclePortResult,
} from "./persona-cycle.ts";

/**
 * The rules that hold the next round of a Role: a weekly approval target and a Member's pause. The
 * web's commands let a Member pause and resume a Role, ask for one more round in a week whose
 * approvals reached the target, and set the target; two reads answer where a Role stands and which
 * time zone the week runs on. The worker's sweep visits the Roles of the persona mode and opens the
 * next round for the ones every rule allows. Both holds are computed in PostgreSQL and never stored
 * as the Role's pause reason. Nothing here carries a person, a title or a message: a Role is an
 * id, an answer is a closed code and a number.
 */

const nextRoundErrors = Object.freeze({
  openInvalid: "AutonomousSourcingNextRoundOpenInvalid",
});

/** Roles one pass of the persona sweep reads. */
export const autonomousSourcingPersonaAdvanceLimit = 500;

// ---------------------------------------------------------------------------
// The web's commands
// ---------------------------------------------------------------------------

type MemberCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    /** The lock version of the Role's settings the Member saw. */
    expectedLockVersion: number;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type PauseAutonomousSourcingByMemberCommand = MemberCommand;
export type ResumeAutonomousSourcingV2Command = MemberCommand;
export type RequestAutonomousSourcingExtraRoundCommand = MemberCommand;

/** `lockVersion` is the settings row's, null when the outcome names none. */
export type PauseAutonomousSourcingByMemberResult = Readonly<{
  outcome: AutonomousSourcingMemberPauseOutcome;
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export type ResumeAutonomousSourcingV2Result = Readonly<{
  outcome: AutonomousSourcingResumeV2Outcome;
  /** The pause a resumed Role had lifted; null for any other answer, and for a repeat of Resume of a stored pause. */
  lifted: AutonomousSourcingResumeLifted | null;
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export type RequestAutonomousSourcingExtraRoundResult = Readonly<{
  outcome: AutonomousSourcingExtraRoundOutcome;
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export type UpdateRoleWeeklyApprovalTargetCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    /** The target the Member saw; a stale one is refused. */
    expectedTarget: number;
    target: number;
    correlationId: string;
  }>;

export type UpdateRoleWeeklyApprovalTargetResult = Readonly<{
  outcome: AutonomousSourcingWeeklyTargetOutcome;
}>;

export type AutonomousSourcingRoleNextRoundSummary = Readonly<{
  roleId: string;
  personaMode: AutonomousSourcingPersonaMode;
  enabled: boolean;
  lockVersion: number;
  /** The newest cycle of the Role, null before the first. */
  cycle: Readonly<{
    cycleNumber: number;
    status: AutonomousSourcingCycleStatus;
    trigger: AutonomousSourcingCycleTrigger;
    stopReason: AutonomousSourcingStopReason | null;
    startedAt: Date;
    completedAt: Date | null;
  }> | null;
  /** Results waiting for a Member's decision, over every cycle. */
  awaitingReview: number;
  week: Readonly<{
    /** The Monday of the week, as a date in the time zone below. */
    startsOn: string;
    /** The instant the next week begins. */
    resetsAt: Date;
    timeZone: string;
    approved: number;
    target: number;
    /** The Member's extra round of this week, null when none was asked for. */
    extraRound: Readonly<{
      requestedAt: Date;
      requestedByMemberId: string;
      /** True until a round created after the request uses it up. */
      open: boolean;
    }> | null;
  }>;
  spend: Readonly<{
    monthMicroUsd: number;
    /** The cap in force: the Role's own, or the policy's. */
    capMicroUsd: number;
    capIsPolicyDefault: boolean;
    monthResetsAt: Date;
  }>;
  /** The pause shown to a Member: the stored reason or the hold that comes first. */
  pause: Readonly<{
    reason: AutonomousSourcingPauseReason;
    /** When the stored pause was written, the Member paused, or the approval that reached the target was made. */
    since: Date;
    /** True when Resume lifts it. */
    resumable: boolean;
  }> | null;
  state: AutonomousSourcingAdvanceState;
  next: AutonomousSourcingNextRoundKind;
}>;

export type LoadAutonomousSourcingRoleSummaryPortResult =
  | Readonly<{
      outcome: "loaded";
      summary: AutonomousSourcingRoleNextRoundSummary;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "role_not_found" | "invalid_request";
    }>;

export type LoadAutonomousSourcingWeekRulePortResult =
  | Readonly<{ outcome: "loaded"; timeZone: string }>
  | Readonly<{ outcome: "actor_forbidden" }>;

/** The web's doors of the next round rules. */
export interface AutonomousSourcingNextRoundPort {
  pauseAutonomousSourcingByMember: (
    command: PauseAutonomousSourcingByMemberCommand,
  ) => Promise<PauseAutonomousSourcingByMemberResult>;
  resumeAutonomousSourcingV2: (
    command: ResumeAutonomousSourcingV2Command,
  ) => Promise<ResumeAutonomousSourcingV2Result>;
  requestAutonomousSourcingExtraRound: (
    command: RequestAutonomousSourcingExtraRoundCommand,
  ) => Promise<RequestAutonomousSourcingExtraRoundResult>;
  updateRoleWeeklyApprovalTarget: (
    command: UpdateRoleWeeklyApprovalTargetCommand,
  ) => Promise<UpdateRoleWeeklyApprovalTargetResult>;
  loadAutonomousSourcingRoleSummary: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingRoleSummaryPortResult>;
  loadAutonomousSourcingWeekRule: (
    actor: AutonomousSourcingActor,
  ) => Promise<LoadAutonomousSourcingWeekRulePortResult>;
}

function isActor(actor: AutonomousSourcingActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

function isMemberCommand(command: MemberCommand): boolean {
  return (
    isUuid(command.roleId) &&
    isUuid(command.idempotencyKey) &&
    isUuid(command.correlationId) &&
    Number.isSafeInteger(command.expectedLockVersion) &&
    command.expectedLockVersion >= 0
  );
}

/**
 * A Member pauses a Role: it opens no new round, and its review queue, its lessons and a round in
 * flight go on. Malformed input is refused here and nothing is sent to the database.
 */
export async function pauseAutonomousSourcingByMember(
  port: Pick<
    AutonomousSourcingNextRoundPort,
    "pauseAutonomousSourcingByMember"
  >,
  command: PauseAutonomousSourcingByMemberCommand,
): Promise<PauseAutonomousSourcingByMemberResult> {
  if (!isActor(command)) {
    return Object.freeze({
      lockVersion: null,
      outcome: "actor_forbidden" as const,
      wasReplayed: false,
    });
  }
  if (!isMemberCommand(command)) {
    return Object.freeze({
      lockVersion: null,
      outcome: "invalid_request" as const,
      wasReplayed: false,
    });
  }
  return Object.freeze(await port.pauseAutonomousSourcingByMember(command));
}

/**
 * A Member resumes a Role: a Member's pause is lifted, and a stored pause that Resume can lift is
 * lifted as before. A resumed Role of the persona mode is visited by the sweep at once.
 */
export async function resumeAutonomousSourcingV2(
  port: Pick<AutonomousSourcingNextRoundPort, "resumeAutonomousSourcingV2">,
  command: ResumeAutonomousSourcingV2Command,
): Promise<ResumeAutonomousSourcingV2Result> {
  if (!isActor(command)) {
    return Object.freeze({
      lifted: null,
      lockVersion: null,
      outcome: "actor_forbidden" as const,
      wasReplayed: false,
    });
  }
  if (!isMemberCommand(command)) {
    return Object.freeze({
      lifted: null,
      lockVersion: null,
      outcome: "invalid_request" as const,
      wasReplayed: false,
    });
  }
  return Object.freeze(await port.resumeAutonomousSourcingV2(command));
}

/**
 * A Member asks for one more round in a week whose approvals reached the Role's weekly target. The
 * request is recorded with the Member and lifts the target for one round.
 */
export async function requestAutonomousSourcingExtraRound(
  port: Pick<
    AutonomousSourcingNextRoundPort,
    "requestAutonomousSourcingExtraRound"
  >,
  command: RequestAutonomousSourcingExtraRoundCommand,
): Promise<RequestAutonomousSourcingExtraRoundResult> {
  if (!isActor(command)) {
    return Object.freeze({
      lockVersion: null,
      outcome: "actor_forbidden" as const,
      wasReplayed: false,
    });
  }
  if (!isMemberCommand(command)) {
    return Object.freeze({
      lockVersion: null,
      outcome: "invalid_request" as const,
      wasReplayed: false,
    });
  }
  return Object.freeze(await port.requestAutonomousSourcingExtraRound(command));
}

/** A Member sets a Role's weekly approval target, whole numbers from 1 to 50. */
export async function updateRoleWeeklyApprovalTarget(
  port: Pick<AutonomousSourcingNextRoundPort, "updateRoleWeeklyApprovalTarget">,
  command: UpdateRoleWeeklyApprovalTargetCommand,
): Promise<UpdateRoleWeeklyApprovalTargetResult> {
  if (!isActor(command)) {
    return Object.freeze({ outcome: "actor_forbidden" as const });
  }
  const [minimum, maximum] = autonomousSourcingWeeklyTargetRange;
  const inRange = (value: number) =>
    Number.isInteger(value) && value >= minimum && value <= maximum;
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId) ||
    !inRange(command.expectedTarget) ||
    !inRange(command.target)
  ) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  return Object.freeze(await port.updateRoleWeeklyApprovalTarget(command));
}

export type LoadAutonomousSourcingRoleSummaryResult =
  LoadAutonomousSourcingRoleSummaryPortResult;

/** Where a Role stands: its cycle, its queue, the week against the target, the spend against the cap, the pause and what happens next. */
export async function loadAutonomousSourcingRoleSummary(
  port: Pick<
    AutonomousSourcingNextRoundPort,
    "loadAutonomousSourcingRoleSummary"
  >,
  actor: AutonomousSourcingActor,
  roleId: string,
): Promise<LoadAutonomousSourcingRoleSummaryResult> {
  if (!isActor(actor)) return Object.freeze({ outcome: "actor_forbidden" });
  if (!isUuid(roleId)) return Object.freeze({ outcome: "invalid_request" });
  const loaded = await port.loadAutonomousSourcingRoleSummary(actor, roleId);
  return Object.freeze(loaded);
}

/** The time zone the approval week runs on, for the policy panel. */
export async function loadAutonomousSourcingWeekRule(
  port: Pick<AutonomousSourcingNextRoundPort, "loadAutonomousSourcingWeekRule">,
  actor: AutonomousSourcingActor,
): Promise<LoadAutonomousSourcingWeekRulePortResult> {
  if (!isActor(actor)) return Object.freeze({ outcome: "actor_forbidden" });
  return Object.freeze(await port.loadAutonomousSourcingWeekRule(actor));
}

// ---------------------------------------------------------------------------
// The worker's sweep
// ---------------------------------------------------------------------------

export type AutonomousSourcingPersonaVisit = Readonly<{
  outcome: AutonomousSourcingPersonaVisitOutcome;
  /** The state of the advance read; null for busy and not_found. */
  state: string | null;
  /** The hold that stopped a held Role. */
  hold: "member_paused" | "weekly_target_met" | null;
  /** The trigger a round would carry; set for a Role that is ready, held or waiting for its start. */
  startTrigger: "switch_on" | "threshold" | null;
}>;

export type OpenNextAutonomousSourcingPersonaCyclePortResult =
  | OpenAutonomousSourcingPersonaCyclePortResult
  | Readonly<{ outcome: AutonomousSourcingNextPersonaCycleExtraOutcome }>;

/** The worker's doors of the persona sweep. */
export interface AutonomousSourcingPersonaAdvancePort {
  /** Up to `limit` Roles of the persona mode that are switched on, in id order. */
  listAutonomousSourcingPersonaRolesToAdvance: (
    limit: number,
  ) => Promise<readonly string[]>;
  /**
   * One visit to one Role. It keeps the Role's stored pause as the per-company visit does and
   * opens nothing; `ready` means every rule allows a threshold round.
   */
  advanceAutonomousSourcingPersonaRole: (
    command: Readonly<{ roleId: string; correlationId: string }>,
  ) => Promise<AutonomousSourcingPersonaVisit>;
  /**
   * Opens the next threshold round through the persona round's open door, after asking the rules
   * again under the Role's locks.
   */
  openNextAutonomousSourcingPersonaCycle: (
    command: OpenAutonomousSourcingPersonaCyclePortCommand,
  ) => Promise<OpenNextAutonomousSourcingPersonaCyclePortResult>;
}

function isNextRoundExtraOutcome(
  opened: OpenNextAutonomousSourcingPersonaCyclePortResult,
): opened is Readonly<{
  outcome: AutonomousSourcingNextPersonaCycleExtraOutcome;
}> {
  return opened.outcome === "held" || opened.outcome === "not_starting";
}

export type AdvanceAutonomousSourcingPersonaRoleResult =
  | Readonly<{
      outcome:
        | "feature_disabled"
        | "invalid_request"
        | Exclude<AutonomousSourcingPersonaVisitOutcome, "ready">
        | AutonomousSourcingNextPersonaCycleExtraOutcome;
    }>
  | Readonly<{ outcome: "started"; cycleId: string; replayed: boolean }>
  | Readonly<{
      outcome: "not_ready";
      missing: readonly AutonomousSourcingBriefMissingPart[];
    }>
  | Readonly<{
      outcome: "refused";
      reason: Exclude<
        AutonomousSourcingPersonaCycleOpenOutcome,
        "opened" | "replayed"
      >;
    }>;

/**
 * Visits one Role of the persona mode and, when every rule allows a round, opens it. The gate is
 * checked before any door is called. A Role that is ready is read through its brief and opened with
 * the threshold trigger by a fresh request key, so one visit opens at most one round and a Role
 * with a round open is waited for. A Role held by a Member's pause or its weekly target answers
 * `held`; a brief that lacks a part answers `not_ready` and opens nothing.
 */
export async function advanceAutonomousSourcingPersonaRole(
  dependencies: Readonly<{
    port: Pick<
      AutonomousSourcingPersonaAdvancePort,
      | "advanceAutonomousSourcingPersonaRole"
      | "openNextAutonomousSourcingPersonaCycle"
    >;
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
    createRequestKey: () => string;
  }>,
  command: Readonly<{ roleId: string; correlationId: string }>,
  options: Readonly<{ rolePersonasEnabled: boolean }>,
): Promise<AdvanceAutonomousSourcingPersonaRoleResult> {
  if (!options.rolePersonasEnabled) {
    return Object.freeze({ outcome: "feature_disabled" as const });
  }
  if (!isUuid(command.roleId) || !isUuid(command.correlationId)) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  const visit = await dependencies.port.advanceAutonomousSourcingPersonaRole({
    correlationId: command.correlationId,
    roleId: command.roleId,
  });
  if (visit.outcome !== "ready") {
    return Object.freeze({ outcome: visit.outcome });
  }

  // The open door may answer held or not_starting, which the start command's typing does not know.
  // The door below keeps the answer and hands the command a refusal that opens nothing.
  let extra: AutonomousSourcingNextPersonaCycleExtraOutcome | null = null;
  const requestKey = dependencies.createRequestKey();
  if (!isUuid(requestKey)) {
    throw Object.assign(new Error(nextRoundErrors.openInvalid), {
      name: nextRoundErrors.openInvalid,
    });
  }
  const started = await startAutonomousSourcingPersonaCycle(
    {
      briefs: dependencies.briefs,
      doors: {
        openAutonomousSourcingPersonaCycle: async (opening) => {
          const opened =
            await dependencies.port.openNextAutonomousSourcingPersonaCycle(
              opening,
            );
          if (isNextRoundExtraOutcome(opened)) {
            extra = opened.outcome;
            return { outcome: "paused" as const };
          }
          return opened;
        },
      },
    },
    {
      correlationId: command.correlationId,
      requestKey,
      requestedByMemberId: null,
      roleId: command.roleId,
      trigger: "threshold",
    },
    options,
  );
  if (extra !== null) return Object.freeze({ outcome: extra });
  switch (started.outcome) {
    case "opened":
    case "replayed":
      return Object.freeze({
        cycleId: started.cycleId,
        outcome: "started" as const,
        replayed: started.outcome === "replayed",
      });
    case "not_ready":
      return Object.freeze({
        missing: started.missing,
        outcome: "not_ready" as const,
      });
    case "feature_disabled":
      return Object.freeze({ outcome: "feature_disabled" as const });
    case "invalid_request":
      throw Object.assign(new Error(nextRoundErrors.openInvalid), {
        name: nextRoundErrors.openInvalid,
      });
    default:
      return Object.freeze({
        outcome: "refused" as const,
        reason: started.outcome,
      });
  }
}

export type AutonomousSourcingPersonaAdvanceFailure = Readonly<{
  roleId: string;
  /** The name of the error, and nothing it carries. */
  errorName: string;
}>;

export type AdvanceAutonomousSourcingPersonaRolesResult = Readonly<{
  roles: number;
  started: number;
  paused: number;
  held: number;
  waiting: number;
  notReady: number;
  busy: number;
  /** A Role the door left alone for a reason that is not a wait: off, not in this mode, gone, or a refusal of the open door. */
  skipped: number;
  failed: number;
  /** True when the gate was off and the pass stopped before it read anything. */
  stoppedByGate: boolean;
}>;

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

/**
 * Visits every Role of the persona mode that is switched on, one at a time, so that one Role's
 * locks never hold another. One Role's failure is counted and reported by its id and error name,
 * and the pass goes on.
 */
export async function advanceAutonomousSourcingPersonaRoles(
  dependencies: Readonly<{
    port: AutonomousSourcingPersonaAdvancePort;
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
    createRequestKey: () => string;
  }>,
  options: Readonly<{
    correlationId: string;
    rolePersonasEnabled: boolean;
    onFailure: (failure: AutonomousSourcingPersonaAdvanceFailure) => void;
  }>,
): Promise<AdvanceAutonomousSourcingPersonaRolesResult> {
  const counts = {
    busy: 0,
    failed: 0,
    held: 0,
    notReady: 0,
    paused: 0,
    roles: 0,
    skipped: 0,
    started: 0,
    stoppedByGate: false,
    waiting: 0,
  };
  if (!options.rolePersonasEnabled) {
    counts.stoppedByGate = true;
    return Object.freeze(counts);
  }
  const roleIds =
    await dependencies.port.listAutonomousSourcingPersonaRolesToAdvance(
      autonomousSourcingPersonaAdvanceLimit,
    );
  counts.roles = roleIds.length;
  for (const roleId of roleIds) {
    try {
      const result = await advanceAutonomousSourcingPersonaRole(
        dependencies,
        { correlationId: options.correlationId, roleId },
        { rolePersonasEnabled: options.rolePersonasEnabled },
      );
      switch (result.outcome) {
        case "started":
          counts.started += 1;
          break;
        case "paused":
          counts.paused += 1;
          break;
        case "held":
          counts.held += 1;
          break;
        case "waiting":
        case "not_starting":
          counts.waiting += 1;
          break;
        case "not_ready":
          counts.notReady += 1;
          break;
        case "busy":
          counts.busy += 1;
          break;
        default:
          counts.skipped += 1;
      }
    } catch (error) {
      counts.failed += 1;
      options.onFailure({ errorName: errorNameOf(error), roleId });
    }
  }
  return Object.freeze(counts);
}
