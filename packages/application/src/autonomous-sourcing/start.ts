import { autonomousSourcingPersonaTextMentionsProtectedAttribute } from "@provena/contracts";
import {
  autonomousSourcingBriefLimits,
  autonomousSourcingStartWaits,
  type AutonomousSourcingBriefMissingPart,
  type AutonomousSourcingEnrolOutcome,
  type AutonomousSourcingMemberStartOutcome,
  type AutonomousSourcingPersonaMode,
  type AutonomousSourcingStartAttemptOutcome,
  type AutonomousSourcingStartEndReason,
  type AutonomousSourcingStartKind,
  type AutonomousSourcingStartRecordOutcome,
  type AutonomousSourcingStartStatus,
  type AutonomousSourcingStartWait,
} from "@provena/domain";

import { isUuid } from "../agent-conversation.ts";
import type {
  AutonomousSourcingActor,
  AutonomousSourcingPauseReason,
} from "../autonomous-sourcing.ts";
import {
  loadAutonomousSourcingBrief,
  type AutonomousSourcingBriefSource,
} from "./brief.ts";
import { startAutonomousSourcingPersonaCycle } from "./persona-cycle.ts";

/**
 * A Role of the role_personas persona mode starts sourcing by itself, and a Member can start one from
 * /v2 by the same path. The worker's sweep has two halves: it starts the new Roles, one door call
 * for each so that one Role's lock never holds another, and it opens the first round of every start
 * whose target list build has ended, through the persona round's own start command. A Member's start
 * and the read of where a Role stands are the web's. Nothing here carries a person, a title or a
 * message: a Role is an id, a start is its ids and codes, and a title is read once to screen it and
 * is never returned.
 */

const startErrors = Object.freeze({
  attemptInvalid: "AutonomousSourcingFirstRoundInvalid",
  enrolInvalid: "AutonomousSourcingEnrolInvalid",
  recordRefused: "AutonomousSourcingFirstRoundRecordRefused",
});

/** Roles started in one pass. A start queues a paid build, so a pass is bounded. */
export const autonomousSourcingEnrolmentLimit = 10;
/** Candidates one pass reads before it has started its limit. */
export const autonomousSourcingEnrolmentCandidateLimit = 100;
/** Starts one pass attempts a first round for. */
export const autonomousSourcingFirstRoundLimit = 20;

// ---------------------------------------------------------------------------
// Ports
// ---------------------------------------------------------------------------

export type EnrolAutonomousSourcingRolePortResult = Readonly<{
  outcome: AutonomousSourcingEnrolOutcome;
  startId: string | null;
  buildId: string | null;
}>;

export type AutonomousSourcingRoleStartToOpen = Readonly<{
  startId: string;
  roleId: string;
  startKind: AutonomousSourcingStartKind;
}>;

export type RecordAutonomousSourcingRoleStartAttemptPortCommand = Readonly<{
  startId: string;
  attemptOutcome: AutonomousSourcingStartAttemptOutcome;
  /** The round of an `opened` or `replayed` answer, and no other. */
  cycleId: string | null;
  /** The parts of the brief a `not_ready` answer found missing, and no other. */
  missingParts: readonly AutonomousSourcingBriefMissingPart[];
  correlationId: string;
}>;

export type RecordAutonomousSourcingRoleStartAttemptPortResult = Readonly<{
  outcome: AutonomousSourcingStartRecordOutcome;
  /** The start's state after a `recorded` answer or the state it was already settled in. */
  status: AutonomousSourcingStartStatus | null;
}>;

/** The worker's doors of the automatic start. */
export interface AutonomousSourcingStartWorkerPort {
  /** Up to `limit` Roles the sweep may start, oldest first. */
  listAutonomousSourcingRolesToEnrol: (
    limit: number,
  ) => Promise<readonly string[]>;
  /**
   * Starts one Role, refusing everything the Beta switch refuses, and waiting for no lock: a Role
   * a Member holds answers `busy`. A Role with settings of either mode is never started again.
   */
  enrolAutonomousSourcingRole: (
    command: Readonly<{ roleId: string; correlationId: string }>,
  ) => Promise<EnrolAutonomousSourcingRolePortResult>;
  /** Up to `limit` pending starts whose target list build has ended, the longest waiting first. */
  listAutonomousSourcingRoleStartsToOpen: (
    limit: number,
  ) => Promise<readonly AutonomousSourcingRoleStartToOpen[]>;
  /**
   * Records an attempt at a start's first round. A round already opened under the start's key
   * settles the start opened whatever the attempt answered.
   */
  recordAutonomousSourcingRoleStartAttempt: (
    command: RecordAutonomousSourcingRoleStartAttemptPortCommand,
  ) => Promise<RecordAutonomousSourcingRoleStartAttemptPortResult>;
}

export type AutonomousSourcingRoleStartSummary = Readonly<{
  startId: string;
  kind: AutonomousSourcingStartKind;
  status: AutonomousSourcingStartStatus;
  endReason: AutonomousSourcingStartEndReason | null;
  buildId: string;
  buildStatus: "queued" | "researching" | "confirming" | "completed" | "failed";
  firstCycleId: string | null;
  lastOutcome: AutonomousSourcingStartAttemptOutcome | null;
  lastMissingParts: readonly AutonomousSourcingBriefMissingPart[];
  attemptCount: number;
  lastAttemptedAt: string | null;
  createdAt: string;
  openedAt: string | null;
}>;

/** What the database says of a Role; the title is read to be screened and goes no further. */
export type AutonomousSourcingRoleStartPortState = Readonly<{
  roleId: string;
  roleTitle: string;
  personaMode: AutonomousSourcingPersonaMode | null;
  enabled: boolean;
  pauseReason: AutonomousSourcingPauseReason | null;
  openCycleId: string | null;
  running: boolean;
  waits: readonly AutonomousSourcingStartWait[];
  start: AutonomousSourcingRoleStartSummary | null;
}>;

export type AutonomousSourcingRoleStartState = Omit<
  AutonomousSourcingRoleStartPortState,
  "roleTitle"
>;

export type LoadAutonomousSourcingStartStatePortResult =
  | Readonly<{
      outcome: "loaded";
      states: readonly AutonomousSourcingRoleStartPortState[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" }>;

export type LoadAutonomousSourcingStartStateResult =
  | Readonly<{
      outcome: "loaded";
      /** One entry for each listed Role that exists, in the order listed. */
      states: readonly AutonomousSourcingRoleStartState[];
    }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" }>;

export type StartAutonomousSourcingRolePersonasPortCommand =
  AutonomousSourcingActor &
    Readonly<{
      roleId: string;
      expectedLockVersion: bigint;
      idempotencyKey: string;
      correlationId: string;
    }>;

export type StartAutonomousSourcingRolePersonasPortResult = Readonly<{
  outcome: AutonomousSourcingMemberStartOutcome;
  startId: string | null;
  /** The Role's lock version as the database holds it; null when the outcome names none. */
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

export type StartAutonomousSourcingRolePersonasResult = Readonly<{
  outcome: AutonomousSourcingMemberStartOutcome | "feature_disabled";
  startId: string | null;
  lockVersion: bigint | null;
  wasReplayed: boolean;
}>;

/** The web's doors of the automatic start. */
export interface AutonomousSourcingStartPort {
  /**
   * Starts a Role that has no settings or a switched-off role_personas Role, by the path of the
   * sweep and with no go-live check. A Role switched on is `unchanged`, a per_company Role is
   * `not_role_personas` and every refusal of the Beta switch passes through, none bypassed.
   */
  startAutonomousSourcingRolePersonas: (
    command: StartAutonomousSourcingRolePersonasPortCommand,
  ) => Promise<StartAutonomousSourcingRolePersonasPortResult>;
  /** Reads where up to 500 Roles stand. It locks nothing and writes nothing. */
  loadAutonomousSourcingStartState: (
    actor: AutonomousSourcingActor,
    roleIds: readonly string[],
  ) => Promise<LoadAutonomousSourcingStartStatePortResult>;
}

// ---------------------------------------------------------------------------
// The sweep: start the new Roles
// ---------------------------------------------------------------------------

export type AutonomousSourcingStartFailure = Readonly<{
  roleId: string;
  /** The name of the error, and nothing it carries. */
  errorName: string;
}>;

export type EnrolAutonomousSourcingRolesResult = Readonly<{
  candidates: number;
  started: number;
  skippedNotReady: number;
  /** For each part of the brief, the candidates that lacked it; a candidate counts for every part. */
  notReadyParts: Readonly<Record<AutonomousSourcingBriefMissingPart, number>>;
  busy: number;
  refused: number;
  failed: number;
}>;

function errorNameOf(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

function failureWithName(name: string): Error {
  const error = new Error(name);
  error.name = name;
  return error;
}

/**
 * Starts the Roles of one pass: up to a hundred candidates the database lists, each read through the
 * Role's brief first, since the brief's title screen is a rule SQL does not have, and a Role whose
 * brief is not ready is skipped for the next pass. The pass stops once it has started its limit.
 * One Role's failure is counted and reported by its id and error name, and the pass goes on.
 */
export async function enrolAutonomousSourcingRoles(
  dependencies: Readonly<{
    starts: Pick<
      AutonomousSourcingStartWorkerPort,
      "enrolAutonomousSourcingRole" | "listAutonomousSourcingRolesToEnrol"
    >;
    briefs: Pick<
      AutonomousSourcingBriefSource,
      "loadAutonomousSourcingBriefInputs"
    >;
  }>,
  options: Readonly<{
    correlationId: string;
    onFailure: (failure: AutonomousSourcingStartFailure) => void;
  }>,
): Promise<EnrolAutonomousSourcingRolesResult> {
  const candidates =
    await dependencies.starts.listAutonomousSourcingRolesToEnrol(
      autonomousSourcingEnrolmentCandidateLimit,
    );
  const notReadyParts: Record<AutonomousSourcingBriefMissingPart, number> = {
    client_stage_unknown: 0,
    company_brain_missing: 0,
    role_brain_not_approved: 0,
    role_title_screened: 0,
    seniority_band_missing: 0,
  };
  let started = 0;
  let skippedNotReady = 0;
  let busy = 0;
  let refused = 0;
  let failed = 0;
  for (const roleId of candidates) {
    if (started >= autonomousSourcingEnrolmentLimit) break;
    try {
      const brief = await loadAutonomousSourcingBrief(
        dependencies.briefs,
        roleId,
      );
      if (brief.outcome === "role_not_found") {
        refused += 1;
        continue;
      }
      if (brief.outcome === "not_ready") {
        skippedNotReady += 1;
        for (const part of brief.missing) notReadyParts[part] += 1;
        continue;
      }
      const result = await dependencies.starts.enrolAutonomousSourcingRole({
        correlationId: options.correlationId,
        roleId,
      });
      if (result.outcome === "invalid_request") {
        throw failureWithName(startErrors.enrolInvalid);
      }
      if (result.outcome === "started") started += 1;
      else if (result.outcome === "busy") busy += 1;
      else refused += 1;
    } catch (error) {
      failed += 1;
      options.onFailure({ errorName: errorNameOf(error), roleId });
    }
  }
  return Object.freeze({
    busy,
    candidates: candidates.length,
    failed,
    notReadyParts: Object.freeze(notReadyParts),
    refused,
    skippedNotReady,
    started,
  });
}

// ---------------------------------------------------------------------------
// The sweep: open the first round of a start whose build has ended
// ---------------------------------------------------------------------------

export type OpenAutonomousSourcingFirstRoundsResult = Readonly<{
  starts: number;
  opened: number;
  superseded: number;
  cancelled: number;
  /** Starts that stay pending for a reason that can pass. */
  waiting: number;
  alreadySettled: number;
  failed: number;
  /** True when the gate was off and the pass stopped without recording anything. */
  stoppedByGate: boolean;
}>;

/**
 * Attempts the first round of every start whose build has ended: up to twenty, the longest waiting
 * first. The round's own start command is called with the trigger the start's kind names, `auto_start`
 * for the sweep's start and `switch_on` for a Member's, and the start's id as request key, so a start
 * opens at most one round and a repeat of an attempt that opened one replays it. Every answer is
 * recorded: an answer that can pass keeps the start pending, and the next pass tries again.
 */
export async function openAutonomousSourcingFirstRounds(
  dependencies: Readonly<{
    starts: Pick<
      AutonomousSourcingStartWorkerPort,
      | "listAutonomousSourcingRoleStartsToOpen"
      | "recordAutonomousSourcingRoleStartAttempt"
    >;
    cycleStart: Parameters<typeof startAutonomousSourcingPersonaCycle>[0];
  }>,
  options: Readonly<{
    correlationId: string;
    rolePersonasEnabled: boolean;
    onFailure: (failure: AutonomousSourcingStartFailure) => void;
  }>,
): Promise<OpenAutonomousSourcingFirstRoundsResult> {
  const pending =
    await dependencies.starts.listAutonomousSourcingRoleStartsToOpen(
      autonomousSourcingFirstRoundLimit,
    );
  let opened = 0;
  let superseded = 0;
  let cancelled = 0;
  let waiting = 0;
  let alreadySettled = 0;
  let failed = 0;
  let stoppedByGate = false;
  for (const start of pending) {
    try {
      const attempt = await startAutonomousSourcingPersonaCycle(
        dependencies.cycleStart,
        {
          correlationId: options.correlationId,
          requestKey: start.startId,
          requestedByMemberId: null,
          roleId: start.roleId,
          trigger: start.startKind === "automatic" ? "auto_start" : "switch_on",
        },
        { rolePersonasEnabled: options.rolePersonasEnabled },
      );
      if (attempt.outcome === "feature_disabled") {
        stoppedByGate = true;
        break;
      }
      if (attempt.outcome === "invalid_request") {
        throw failureWithName(startErrors.attemptInvalid);
      }
      const recorded =
        await dependencies.starts.recordAutonomousSourcingRoleStartAttempt({
          attemptOutcome: attempt.outcome,
          correlationId: options.correlationId,
          cycleId:
            attempt.outcome === "opened" || attempt.outcome === "replayed"
              ? attempt.cycleId
              : null,
          missingParts: attempt.outcome === "not_ready" ? attempt.missing : [],
          startId: start.startId,
        });
      if (recorded.outcome === "already_settled") {
        alreadySettled += 1;
      } else if (recorded.outcome !== "recorded") {
        throw failureWithName(startErrors.recordRefused);
      } else if (recorded.status === "opened") {
        opened += 1;
      } else if (recorded.status === "superseded") {
        superseded += 1;
      } else if (recorded.status === "cancelled") {
        cancelled += 1;
      } else {
        waiting += 1;
      }
    } catch (error) {
      failed += 1;
      options.onFailure({
        errorName: errorNameOf(error),
        roleId: start.roleId,
      });
    }
  }
  return Object.freeze({
    alreadySettled,
    cancelled,
    failed,
    opened,
    starts: pending.length,
    stoppedByGate,
    superseded,
    waiting,
  });
}

// ---------------------------------------------------------------------------
// The web: a Member's start and the read of where a Role stands
// ---------------------------------------------------------------------------

/**
 * A Member starts a Role. The gate is checked before any door is called, and every malformed
 * identifier is refused here with nothing sent to the database.
 */
export async function startAutonomousSourcingRolePersonas(
  port: Pick<
    AutonomousSourcingStartPort,
    "startAutonomousSourcingRolePersonas"
  >,
  command: StartAutonomousSourcingRolePersonasPortCommand,
  options: Readonly<{ rolePersonasEnabled: boolean }>,
): Promise<StartAutonomousSourcingRolePersonasResult> {
  if (!options.rolePersonasEnabled) {
    return Object.freeze({
      lockVersion: null,
      outcome: "feature_disabled" as const,
      startId: null,
      wasReplayed: false,
    });
  }
  if (!isUuid(command.actorMemberId) || !isUuid(command.actorAuthUserId)) {
    return Object.freeze({
      lockVersion: null,
      outcome: "actor_forbidden" as const,
      startId: null,
      wasReplayed: false,
    });
  }
  if (
    !isUuid(command.roleId) ||
    !isUuid(command.idempotencyKey) ||
    !isUuid(command.correlationId) ||
    command.expectedLockVersion < BigInt(0)
  ) {
    return Object.freeze({
      lockVersion: null,
      outcome: "invalid_request" as const,
      startId: null,
      wasReplayed: false,
    });
  }
  return Object.freeze(await port.startAutonomousSourcingRolePersonas(command));
}

/** The title as the brief builds it: trimmed and cut to the brief's own length. */
function screenedTitle(title: string): string {
  const points = Array.from(title.trim());
  return points.length <= autonomousSourcingBriefLimits.roleTitleLength
    ? points.join("")
    : points.slice(0, autonomousSourcingBriefLimits.roleTitleLength).join("");
}

/**
 * Reads where Roles stand. SQL gives every wait but the title screen, which is a rule of the brief
 * and is added here in its place in the list; a Role whose title it flags is not running. The title
 * is dropped before the answer leaves.
 */
export async function loadAutonomousSourcingStartState(
  port: Pick<AutonomousSourcingStartPort, "loadAutonomousSourcingStartState">,
  actor: AutonomousSourcingActor,
  roleIds: readonly string[],
): Promise<LoadAutonomousSourcingStartStateResult> {
  if (!isUuid(actor.actorMemberId) || !isUuid(actor.actorAuthUserId)) {
    return Object.freeze({ outcome: "actor_forbidden" });
  }
  if (roleIds.length > 500 || !roleIds.every((roleId) => isUuid(roleId))) {
    return Object.freeze({ outcome: "invalid_request" });
  }
  const loaded = await port.loadAutonomousSourcingStartState(actor, roleIds);
  if (loaded.outcome !== "loaded") return Object.freeze(loaded);
  const states = loaded.states.map(
    ({ roleTitle, ...state }): AutonomousSourcingRoleStartState => {
      const title = screenedTitle(roleTitle);
      const screened =
        title === "" ||
        autonomousSourcingPersonaTextMentionsProtectedAttribute(title);
      if (!screened) return Object.freeze(state);
      const found = new Set<AutonomousSourcingStartWait>([
        ...state.waits,
        "role_title_screened",
      ]);
      return Object.freeze({
        ...state,
        running: false,
        waits: Object.freeze(
          autonomousSourcingStartWaits.filter((wait) => found.has(wait)),
        ),
      });
    },
  );
  return Object.freeze({
    outcome: "loaded" as const,
    states: Object.freeze(states),
  });
}
