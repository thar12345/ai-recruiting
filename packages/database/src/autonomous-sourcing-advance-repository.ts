import {
  autonomousSourcingAdvanceOutcomes,
  autonomousSourcingAdvanceWaitStates,
  autonomousSourcingOverridablePauseReasons,
  autonomousSourcingPauseReasons,
  autonomousSourcingRunNowRefusals,
} from "@provena/domain";
import type {
  AdvanceAutonomousSourcingRolePortResult,
  AutonomousSourcingActor,
  AutonomousSourcingAdvancePort,
  AutonomousSourcingAdvanceState,
  AutonomousSourcingAdvanceView,
  AutonomousSourcingAdvanceWorkerPort,
  AutonomousSourcingRunNowBlocker,
  AutonomousSourcingStartBlocker,
  LoadAutonomousSourcingAdvancePortResult,
  ResumeAutonomousSourcingCommand,
  ResumeAutonomousSourcingOutcome,
  ResumeAutonomousSourcingResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableInteger,
  readNullableMember,
  readNullableString,
  readNullableTimestampText,
  readRecord,
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
  type TriageErrorFactory,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export type AutonomousSourcingAdvanceQueryExecutor = TriageQueryExecutor;

/*
 * Every result is read with exact keys and closed vocabularies, so a database
 * revision this adapter was not written for is refused instead of half-read.
 * Identifiers are normalized before any query. A row is never logged or echoed.
 */

function fail(): never {
  throw new Error("Invalid autonomous sourcing advance database result.");
}

const startBlockers = [
  "not_enabled",
  "paused",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "client_stage_unknown",
  "seniority_band_missing",
  "cycle_active",
  "sourcing_search_active",
  "monthly_cap_reached",
  "no_target_companies",
] as const satisfies readonly AutonomousSourcingStartBlocker[];
const runNowBlockers = [
  ...startBlockers,
  ...autonomousSourcingRunNowRefusals,
] as const satisfies readonly AutonomousSourcingRunNowBlocker[];
const states = [
  "not_enabled",
  "paused",
  "starting",
  ...autonomousSourcingAdvanceWaitStates,
] as const satisfies readonly AutonomousSourcingAdvanceState[];

const advanceKeys = [
  "enabled",
  "lockVersion",
  "pauseReason",
  "pausedAt",
  "overridable",
  "state",
  "undecidedTotal",
  "queueLimit",
  "latestCycle",
  "decisionsSinceCycle",
  "decisionBatchMin",
  "runNowBlocker",
  "monthResetsAt",
  "weekResetsAt",
  "weekTimeZone",
] as const;
const latestCycleKeys = [
  "cycleNumber",
  "waiting",
  "decided",
  "requiredPercent",
] as const;
const loadKeys = ["outcome", "advanceJson"] as const;
const maximumQueueLimit = 10_000;
const maximumTimeZoneLength = 64;

function readAdvanceView(value: unknown): AutonomousSourcingAdvanceView {
  const record = readRecord(value, advanceKeys);
  const enabled = readBoolean(record.enabled);
  const pauseReason = readNullableMember(
    record.pauseReason,
    autonomousSourcingPauseReasons,
  );
  const pausedAtText = readNullableTimestampText(record.pausedAt);
  const overridable = readBoolean(record.overridable);
  const state = readMember(record.state, states);
  // The settings table pauses only a Role that is switched on, and records when.
  if ((pauseReason === null) !== (pausedAtText === null)) fail();
  if (pauseReason !== null && !enabled) fail();
  if (
    overridable !==
    (pauseReason !== null &&
      (autonomousSourcingOverridablePauseReasons as readonly string[]).includes(
        pauseReason,
      ))
  ) {
    fail();
  }
  // A pause is the state, whether it is stored or a hold laid over the read; a Role that is off is
  // not paused or waiting.
  if (pauseReason !== null && state !== "paused") fail();
  if (!enabled && state !== "not_enabled") fail();
  if (enabled && state === "not_enabled") fail();
  const weekTimeZone = record.weekTimeZone;
  if (
    typeof weekTimeZone !== "string" ||
    weekTimeZone.length === 0 ||
    weekTimeZone.length > maximumTimeZoneLength
  ) {
    fail();
  }
  const latestCycle =
    record.latestCycle === null
      ? null
      : (() => {
          const cycle = readRecord(record.latestCycle, latestCycleKeys);
          return Object.freeze({
            cycleNumber: readInteger(cycle.cycleNumber, 1),
            decided: readInteger(cycle.decided, 0),
            requiredPercent: readInteger(cycle.requiredPercent, 1, 100),
            waiting: readInteger(cycle.waiting, 0),
          });
        })();
  return Object.freeze({
    decisionBatchMin: readInteger(record.decisionBatchMin, 1, 100),
    decisionsSinceCycle: readNullableInteger(record.decisionsSinceCycle, 0),
    enabled,
    latestCycle,
    lockVersion: readInteger(record.lockVersion, 0),
    monthResetsAt: new Date(readTimestampText(record.monthResetsAt)),
    overridable,
    pauseReason,
    pausedAt: pausedAtText === null ? null : new Date(pausedAtText),
    queueLimit: readInteger(record.queueLimit, 1, maximumQueueLimit),
    runNowBlocker: readNullableMember(record.runNowBlocker, runNowBlockers),
    state,
    undecidedTotal: readInteger(record.undecidedTotal, 0),
    weekResetsAt: new Date(readTimestampText(record.weekResetsAt)),
    weekTimeZone,
  });
}

const resumeKeys = ["outcome", "lockVersion", "wasReplayed"] as const;
const resumeOutcomes = [
  "resumed",
  "replayed",
  "not_paused",
  "not_overridable",
  "not_enabled",
  "state_conflict",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const satisfies readonly ResumeAutonomousSourcingOutcome[];
/** These refusals happen before the Role's settings are read, so they carry no lock version. */
const lockFreeResumeOutcomes: readonly ResumeAutonomousSourcingOutcome[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];

/** The web doors: what the engine is doing for a Role, and Resume. */
export function createAutonomousSourcingAdvanceRepository(
  execute: AutonomousSourcingAdvanceQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingAdvancePort {
  return Object.freeze({
    async loadAutonomousSourcingAdvance(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<LoadAutonomousSourcingAdvancePortResult> {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const role = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || role === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.advance_json as "advanceJson"
          from private.load_autonomous_sourcing_advance_v3(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${role}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, loadKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          if (row.advanceJson !== null) throw new Error();
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          outcome: "loaded" as const,
          view: readAdvanceView(row.advanceJson),
        });
      } catch {
        throw createError();
      }
    },
    async resumeAutonomousSourcing(
      command: ResumeAutonomousSourcingCommand,
    ): Promise<ResumeAutonomousSourcingResult> {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          throw new Error();
        }
        const rows = await execute`
          select resumed.outcome, resumed.lock_version as "lockVersion",
            resumed.was_replayed as "wasReplayed"
          from private.resume_autonomous_sourcing(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid,
            ${correlationId}::pg_catalog.uuid) as resumed
        `;
        const row = readSingleRow(rows, resumeKeys);
        const outcome = readMember(row.outcome, resumeOutcomes);
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) throw new Error();
        // A Role with no settings row is not enabled and has no lock version.
        const lockFree = lockFreeResumeOutcomes.includes(outcome);
        if (lockFree && row.lockVersion !== null) throw new Error();
        if (
          !lockFree &&
          outcome !== "not_enabled" &&
          row.lockVersion === null
        ) {
          throw new Error();
        }
        return Object.freeze({
          lockVersion:
            row.lockVersion === null ? null : readInteger(row.lockVersion, 0),
          outcome,
          wasReplayed,
        });
      } catch {
        throw createError();
      }
    },
  });
}

const listKeys = ["roleId"] as const;
const visitKeys = [
  "outcome",
  "state",
  "clearedReason",
  "cycleId",
  "outboxEventId",
] as const;
const maximumListed = 500;

function readVisit(
  row: Readonly<Record<string, unknown>>,
): AdvanceAutonomousSourcingRolePortResult {
  const outcome = readMember(row.outcome, autonomousSourcingAdvanceOutcomes);
  const state = readNullableString(row.state);
  const clearedReason = readNullableMember(
    row.clearedReason,
    autonomousSourcingPauseReasons,
  );
  const opened = outcome === "started";
  if (
    opened !== (row.cycleId !== null) ||
    opened !== (row.outboxEventId !== null)
  ) {
    fail();
  }
  // A visit that wrote nothing, or paused the Role, has no pause to report cleared.
  if (clearedReason !== null && outcome !== "waiting" && !opened) fail();
  switch (outcome) {
    case "started":
      if (state !== "waiting_for_cycle") fail();
      break;
    case "paused":
      if (state !== "paused") fail();
      break;
    case "not_enabled":
      if (state !== "not_enabled") fail();
      break;
    case "waiting":
      readMember(state, autonomousSourcingAdvanceWaitStates);
      break;
    case "busy":
    case "not_found":
      if (state !== null) fail();
      break;
  }
  return Object.freeze({
    clearedReason,
    cycleId: opened ? readUuid(row.cycleId) : null,
    outboxEventId: opened ? readUuid(row.outboxEventId) : null,
    outcome,
    state,
  });
}

/** The cron's doors: the switched-on Roles, and one visit to one Role. */
export function createAutonomousSourcingAdvanceWorkerRepository(
  execute: AutonomousSourcingAdvanceQueryExecutor,
  createError: TriageErrorFactory,
): AutonomousSourcingAdvanceWorkerPort {
  return Object.freeze({
    async advanceAutonomousSourcingRole(
      command: Readonly<{ roleId: string; correlationId: string }>,
    ): Promise<AdvanceAutonomousSourcingRolePortResult> {
      try {
        const roleId = normalizeUuidInput(command.roleId);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (roleId === null || correlationId === null) throw new Error();
        const rows = await execute`
          select visited.outcome, visited.state,
            visited.cleared_reason as "clearedReason",
            visited.cycle_id as "cycleId",
            visited.outbox_event_id as "outboxEventId"
          from private.advance_autonomous_sourcing_role_v2(
            ${roleId}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as visited
        `;
        return readVisit(readSingleRow(rows, visitKeys));
      } catch {
        throw createError();
      }
    },
    async listAutonomousSourcingRolesToAdvance(
      limit: number,
    ): Promise<readonly string[]> {
      try {
        if (!Number.isSafeInteger(limit) || limit < 1) throw new Error();
        const rows = readRows(
          await execute`
            select listed.role_id as "roleId"
            from private.list_autonomous_sourcing_roles_to_advance(
              ${limit}::pg_catalog.int4) as listed
          `,
          listKeys,
        );
        if (rows.length > Math.min(limit, maximumListed)) throw new Error();
        const roleIds = rows.map((row) => readUuid(row.roleId));
        // The door lists each Role once, in id order.
        if (
          roleIds.some(
            (roleId, index) => index > 0 && roleId <= roleIds[index - 1]!,
          )
        ) {
          throw new Error();
        }
        return Object.freeze(roleIds);
      } catch {
        throw createError();
      }
    },
  });
}
