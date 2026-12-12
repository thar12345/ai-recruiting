/**
 * PRO-649. The engine starts the next cycle by itself and stops with a reason. A cron
 * visits every switched-on Role, one door call each, so each visit is its own short
 * transaction: a Member who holds a Role is never waited for, and one Role's failure
 * cannot undo another's start. The web side reads what the engine is doing for a Role
 * and lets a Member resume the two pauses that can be lifted.
 *
 * The decision lives in PostgreSQL (`private.autonomous_sourcing_advance_state`),
 * under the Role's locks, and the domain package holds the same rules for the vectors
 * both sides run. Nothing here carries a person, a decision or a company: a visit
 * answers a code, a state and two identifiers, and the sweep reports counts.
 */

import type {
  AutonomousSourcingAdvanceOutcome,
  AutonomousSourcingAdvanceWaitState,
  AutonomousSourcingPauseReason,
  AutonomousSourcingRunNowRefusal,
} from "@provena/domain";

import type { AutonomousSourcingStartBlocker } from "./autonomous-sourcing-cycle.ts";
import type { AutonomousSourcingActor } from "./autonomous-sourcing.ts";

// ---------------------------------------------------------------------------
// Web: what the engine is doing for a Role, and Resume
// ---------------------------------------------------------------------------

/**
 * What the engine is doing for a Role. `paused` while a pause is stored, or about to
 * be; `starting` when the next visit would open a cycle.
 */
export type AutonomousSourcingAdvanceState =
  "not_enabled" | "paused" | "starting" | AutonomousSourcingAdvanceWaitState;

/** Why "Run next cycle now" is disabled: the start gate's reason, or one of two more. */
export type AutonomousSourcingRunNowBlocker =
  AutonomousSourcingStartBlocker | AutonomousSourcingRunNowRefusal;

export type AutonomousSourcingAdvanceView = Readonly<{
  enabled: boolean;
  /** 0 for a Role that has never been switched. Resume compares against it. */
  lockVersion: number;
  pauseReason: AutonomousSourcingPauseReason | null;
  pausedAt: Date | null;
  /** True for a queue_full or low_approval pause, which Resume can lift. */
  overridable: boolean;
  state: AutonomousSourcingAdvanceState;
  /** Results a Member can decide now, over every cycle of the Role. */
  undecidedTotal: number;
  /** The Role pauses when more than this many wait. */
  queueLimit: number;
  /** The newest ended cycle since the switch, or null before there is one. */
  latestCycle: Readonly<{
    cycleNumber: number;
    waiting: number;
    decided: number;
    requiredPercent: number;
  }> | null;
  /** Null before the first cycle since the switch, which needs no decisions. */
  decisionsSinceCycle: number | null;
  decisionBatchMin: number;
  runNowBlocker: AutonomousSourcingRunNowBlocker | null;
  /** The first instant of the next UTC month, when the monthly cap pause lifts. */
  monthResetsAt: Date;
  /** The instant the next approval week begins, when the weekly target hold lifts. */
  weekResetsAt: Date;
  /** The time zone the approval week runs on: the sending policy's. */
  weekTimeZone: string;
}>;

export type LoadAutonomousSourcingAdvancePortResult =
  | Readonly<{ outcome: "loaded"; view: AutonomousSourcingAdvanceView }>
  | Readonly<{ outcome: "actor_forbidden" }>
  | Readonly<{ outcome: "role_not_found" }>;

export type ResumeAutonomousSourcingCommand = AutonomousSourcingActor &
  Readonly<{
    roleId: string;
    expectedLockVersion: number;
    idempotencyKey: string;
    correlationId: string;
  }>;

export type ResumeAutonomousSourcingOutcome =
  | "resumed"
  | "replayed"
  | "not_paused"
  | "not_overridable"
  | "not_enabled"
  | "state_conflict"
  | "idempotency_conflict"
  | "actor_forbidden"
  | "invalid_request"
  | "role_not_found";

export type ResumeAutonomousSourcingResult = Readonly<{
  outcome: ResumeAutonomousSourcingOutcome;
  /** The Role's lock version after a Resume, or as the refusal found it. */
  lockVersion: number | null;
  wasReplayed: boolean;
}>;

export interface AutonomousSourcingAdvancePort {
  loadAutonomousSourcingAdvance: (
    actor: AutonomousSourcingActor,
    roleId: string,
  ) => Promise<LoadAutonomousSourcingAdvancePortResult>;
  /**
   * Lifts a queue_full or low_approval pause for the cycles the Role has already
   * ended. It opens no cycle. Any other pause is refused with `not_overridable`.
   */
  resumeAutonomousSourcing: (
    command: ResumeAutonomousSourcingCommand,
  ) => Promise<ResumeAutonomousSourcingResult>;
}

export async function loadAutonomousSourcingAdvance(
  port: Pick<AutonomousSourcingAdvancePort, "loadAutonomousSourcingAdvance">,
  actor: AutonomousSourcingActor,
  roleId: string,
) {
  return port.loadAutonomousSourcingAdvance(actor, roleId);
}

export async function resumeAutonomousSourcing(
  port: Pick<AutonomousSourcingAdvancePort, "resumeAutonomousSourcing">,
  command: ResumeAutonomousSourcingCommand,
) {
  return port.resumeAutonomousSourcing(command);
}

// ---------------------------------------------------------------------------
// Worker: the cron's visit to every switched-on Role
// ---------------------------------------------------------------------------

/** What one visit did. Identifiers only: the cycle it opened and the event that carries it. */
export type AdvanceAutonomousSourcingRolePortResult = Readonly<{
  outcome: AutonomousSourcingAdvanceOutcome;
  /** What the engine waits for, `paused`, `not_enabled`; null for busy and not_found. */
  state: string | null;
  /** The stored pause this visit cleared because its cause was gone. */
  clearedReason: AutonomousSourcingPauseReason | null;
  /** Set for `started` only. */
  cycleId: string | null;
  outboxEventId: string | null;
}>;

export interface AutonomousSourcingAdvanceWorkerPort {
  /** The switched-on Roles in id order, at most 500. */
  listAutonomousSourcingRolesToAdvance: (
    limit: number,
  ) => Promise<readonly string[]>;
  /**
   * One visit to one Role in its own transaction. A Role another session holds
   * answers `busy` and nothing is written.
   */
  advanceAutonomousSourcingRole: (
    command: Readonly<{ roleId: string; correlationId: string }>,
  ) => Promise<AdvanceAutonomousSourcingRolePortResult>;
}

/** The most Roles one sweep visits, which is the most the list door returns. */
export const autonomousSourcingAdvanceSweepLimit = 500;

/** What a sweep did, as counts only. */
export type AdvanceAutonomousSourcingResult = Readonly<{
  /** Roles the list door returned. */
  roles: number;
  started: number;
  paused: number;
  /** Visits that cleared a pause whose cause was gone. */
  cleared: number;
  waiting: number;
  busy: number;
  /** Visits that threw; the sweep went on with the next Role. */
  failed: number;
}>;

/** A visit that threw, as the sweep reports it. The error's text is never kept. */
export type AdvanceAutonomousSourcingFailure = Readonly<{
  roleId: string;
  errorName: string;
}>;

/**
 * Visits every switched-on Role once. Each visit is its own door call and its own
 * transaction, so a throw from one is counted and logged by the caller's `onFailure`
 * and the sweep goes on: one Role's database error never stops another Role's cycle
 * from starting. Replaying a sweep opens nothing twice, because a Role with a cycle
 * open waits.
 */
export async function advanceAutonomousSourcing(
  port: AutonomousSourcingAdvanceWorkerPort,
  command: Readonly<{
    correlationId: string;
    limit?: number;
    onFailure?: (failure: AdvanceAutonomousSourcingFailure) => void;
  }>,
): Promise<AdvanceAutonomousSourcingResult> {
  const roleIds = await port.listAutonomousSourcingRolesToAdvance(
    command.limit ?? autonomousSourcingAdvanceSweepLimit,
  );
  let started = 0;
  let paused = 0;
  let cleared = 0;
  let waiting = 0;
  let busy = 0;
  let failed = 0;
  for (const roleId of roleIds) {
    try {
      const visit = await port.advanceAutonomousSourcingRole({
        correlationId: command.correlationId,
        roleId,
      });
      if (visit.clearedReason !== null) cleared += 1;
      switch (visit.outcome) {
        case "started":
          started += 1;
          break;
        case "paused":
          paused += 1;
          break;
        case "waiting":
          waiting += 1;
          break;
        case "busy":
          busy += 1;
          break;
        case "not_enabled":
        case "not_found":
          break;
      }
    } catch (caught) {
      failed += 1;
      command.onFailure?.(
        Object.freeze({
          errorName: caught instanceof Error ? caught.name : "UnknownError",
          roleId,
        }),
      );
    }
  }
  return Object.freeze({
    busy,
    cleared,
    failed,
    paused,
    roles: roleIds.length,
    started,
    waiting,
  });
}
