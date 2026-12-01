import type {
  AutonomousSourcingActor,
  AutonomousSourcingRoleStartPortState,
  AutonomousSourcingRoleStartSummary,
  AutonomousSourcingRoleStartToOpen,
  AutonomousSourcingStartPort,
  AutonomousSourcingStartWorkerPort,
  EnrolAutonomousSourcingRolePortResult,
  LoadAutonomousSourcingStartStatePortResult,
  RecordAutonomousSourcingRoleStartAttemptPortCommand,
  RecordAutonomousSourcingRoleStartAttemptPortResult,
  StartAutonomousSourcingRolePersonasPortCommand,
  StartAutonomousSourcingRolePersonasPortResult,
} from "@provena/application";
import {
  autonomousSourcingBriefMissingParts,
  autonomousSourcingEnrolOutcomes,
  autonomousSourcingMemberStartOutcomes,
  autonomousSourcingPauseReasons,
  autonomousSourcingPersonaModes,
  autonomousSourcingStartAttemptOutcomes,
  autonomousSourcingStartEndReasons,
  autonomousSourcingStartKinds,
  autonomousSourcingStartRecordOutcomes,
  autonomousSourcingStartStateOutcomes,
  autonomousSourcingStartStatuses,
  autonomousSourcingStartWaits,
  type AutonomousSourcingBriefMissingPart,
  type AutonomousSourcingStartWait,
} from "@provena/domain";

import {
  fail,
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNullableMember,
  readNullableTimestampText,
  readNullableUuid,
  readRecord,
  readRows,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingStartQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

/*
 * Every answer is read with exact keys and closed vocabularies, so a database revision this adapter
 * was not written for is refused instead of half-read. Identifiers are normalized before any query.
 * A start holds ids, codes and counts; the only text that comes back is a Role's title, which the
 * application screens and drops.
 */

const enrolKeys = ["outcome", "startId", "buildId"] as const;
const listedRoleKeys = ["roleId"] as const;
const startToOpenKeys = ["startId", "roleId", "startKind"] as const;
const recordKeys = ["outcome", "status"] as const;
const startKeys = ["outcome", "startId", "lockVersion", "wasReplayed"] as const;
const stateRowKeys = ["outcome", "statesJson"] as const;
const stateKeys = [
  "roleId",
  "roleTitle",
  "personaMode",
  "enabled",
  "pauseReason",
  "openCycleId",
  "running",
  "waits",
  "start",
] as const;
const summaryKeys = [
  "startId",
  "kind",
  "status",
  "endReason",
  "buildId",
  "buildStatus",
  "firstCycleId",
  "lastOutcome",
  "lastMissingParts",
  "attemptCount",
  "lastAttemptedAt",
  "createdAt",
  "openedAt",
] as const;

const buildStatuses = [
  "queued",
  "researching",
  "confirming",
  "completed",
  "failed",
] as const;
/** The waits SQL produces; the title screen is the application's. */
const sqlWaits = autonomousSourcingStartWaits.filter(
  (wait) => wait !== "role_title_screened",
);
const settledStatuses = autonomousSourcingStartStatuses.filter(
  (status) => status !== "pending",
);
/** Decided before any Role state is read, so they carry no lock version. */
const stateFreeOutcomes: readonly string[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];
const enrolLimitMaximum = 500;
const startsToOpenLimitMaximum = 100;
const rolesListedMaximum = 500;
const attemptCountMaximum = 2_147_483_647;
const roleTitleMaximumLength = 1_000;

function requireUuid(value: string): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) throw new Error();
  return normalized;
}

function readLockVersion(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  return fail();
}

function readMissingParts(
  value: unknown,
): readonly AutonomousSourcingBriefMissingPart[] {
  if (!Array.isArray(value)) fail();
  const parts = value.map((part) =>
    readMember(part, autonomousSourcingBriefMissingParts),
  );
  if (new Set(parts).size !== parts.length) fail();
  return Object.freeze(parts);
}

/** The waits SQL gave, each once and in the order the application shows them. */
function readWaits(value: unknown): readonly AutonomousSourcingStartWait[] {
  if (!Array.isArray(value)) fail();
  const waits = value.map((wait) => readMember(wait, sqlWaits));
  let previous = -1;
  for (const wait of waits) {
    const position = sqlWaits.indexOf(wait);
    if (position <= previous) fail();
    previous = position;
  }
  return Object.freeze(waits);
}

function readSummary(value: unknown): AutonomousSourcingRoleStartSummary {
  const record = readRecord(value, summaryKeys);
  const status = readMember(record.status, autonomousSourcingStartStatuses);
  const endReason = readNullableMember(
    record.endReason,
    autonomousSourcingStartEndReasons,
  );
  const firstCycleId = readNullableUuid(record.firstCycleId);
  const openedAt = readNullableTimestampText(record.openedAt);
  if (
    (endReason !== null) !==
      (status === "superseded" || status === "cancelled") ||
    (status === "opened") !== (firstCycleId !== null && openedAt !== null) ||
    (status !== "opened" && (firstCycleId !== null || openedAt !== null))
  ) {
    fail();
  }
  return Object.freeze({
    attemptCount: readInteger(record.attemptCount, 0, attemptCountMaximum),
    buildId: readUuid(record.buildId),
    buildStatus: readMember(record.buildStatus, buildStatuses),
    createdAt: readTimestampText(record.createdAt),
    endReason,
    firstCycleId,
    kind: readMember(record.kind, autonomousSourcingStartKinds),
    lastAttemptedAt: readNullableTimestampText(record.lastAttemptedAt),
    lastMissingParts: readMissingParts(record.lastMissingParts),
    lastOutcome: readNullableMember(
      record.lastOutcome,
      autonomousSourcingStartAttemptOutcomes,
    ),
    openedAt,
    startId: readUuid(record.startId),
    status,
  });
}

function readState(value: unknown): AutonomousSourcingRoleStartPortState {
  const record = readRecord(value, stateKeys);
  const personaMode = readNullableMember(
    record.personaMode,
    autonomousSourcingPersonaModes,
  );
  const enabled = readBoolean(record.enabled);
  const pauseReason = readNullableMember(
    record.pauseReason,
    autonomousSourcingPauseReasons,
  );
  const openCycleId = readNullableUuid(record.openCycleId);
  const running = readBoolean(record.running);
  const waits = readWaits(record.waits);
  const roleTitle = record.roleTitle;
  if (
    typeof roleTitle !== "string" ||
    roleTitle.length === 0 ||
    roleTitle.length > roleTitleMaximumLength
  ) {
    fail();
  }
  // A Role with no settings is off and cannot be paused, and a pause needs the switch on. A Role
  // that is running has a round open, or is switched on, not paused and waiting for nothing.
  if (
    (personaMode === null && (enabled || pauseReason !== null)) ||
    (pauseReason !== null && !enabled) ||
    running !==
      (openCycleId !== null ||
        (enabled && pauseReason === null && waits.length === 0))
  ) {
    fail();
  }
  return Object.freeze({
    enabled,
    openCycleId,
    pauseReason,
    personaMode,
    roleId: readUuid(record.roleId),
    roleTitle,
    running,
    start: record.start === null ? null : readSummary(record.start),
    waits,
  });
}

/**
 * The worker doors of the automatic start: list the Roles to start, start one, list the starts whose
 * build has ended and record an attempt at the first round.
 */
export function createAutonomousSourcingStartWorkerRepository(
  execute: AutonomousSourcingStartQueryExecutor,
  createError: () => Error,
): AutonomousSourcingStartWorkerPort {
  const run = async <T>(operation: () => Promise<T>): Promise<T> => {
    try {
      return await operation();
    } catch {
      throw createError();
    }
  };

  return Object.freeze({
    listAutonomousSourcingRolesToEnrol: (limit: number) =>
      run(async () => {
        const bounded = readInteger(limit, 1, enrolLimitMaximum);
        const rows = await execute`
          select listed.role_id as "roleId"
          from private.list_autonomous_sourcing_roles_to_enrol(${bounded}::pg_catalog.int4) as listed
        `;
        const roleIds = readRows(rows, listedRoleKeys).map((row) =>
          readUuid(row.roleId),
        );
        if (
          roleIds.length > bounded ||
          new Set(roleIds).size !== roleIds.length
        ) {
          fail();
        }
        return Object.freeze(roleIds);
      }),
    enrolAutonomousSourcingRole: (command: {
      roleId: string;
      correlationId: string;
    }) =>
      run(async (): Promise<EnrolAutonomousSourcingRolePortResult> => {
        const roleId = requireUuid(command.roleId);
        const correlationId = requireUuid(command.correlationId);
        const rows = await execute`
          select door.outcome, door.start_id as "startId", door.build_id as "buildId"
          from private.enrol_autonomous_sourcing_role(
            ${roleId}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, enrolKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingEnrolOutcomes,
        );
        if (outcome === "started") {
          return Object.freeze({
            buildId: readUuid(row.buildId),
            outcome,
            startId: readUuid(row.startId),
          });
        }
        if (row.startId !== null || row.buildId !== null) fail();
        return Object.freeze({ buildId: null, outcome, startId: null });
      }),
    listAutonomousSourcingRoleStartsToOpen: (limit: number) =>
      run(async (): Promise<readonly AutonomousSourcingRoleStartToOpen[]> => {
        const bounded = readInteger(limit, 1, startsToOpenLimitMaximum);
        const rows = await execute`
          select listed.start_id as "startId", listed.role_id as "roleId",
            listed.start_kind as "startKind"
          from private.list_autonomous_sourcing_role_starts_to_open(${bounded}::pg_catalog.int4) as listed
        `;
        const starts = readRows(rows, startToOpenKeys).map((row) =>
          Object.freeze({
            roleId: readUuid(row.roleId),
            startId: readUuid(row.startId),
            startKind: readMember(row.startKind, autonomousSourcingStartKinds),
          }),
        );
        if (
          starts.length > bounded ||
          new Set(starts.map((start) => start.startId)).size !== starts.length
        ) {
          fail();
        }
        return Object.freeze(starts);
      }),
    recordAutonomousSourcingRoleStartAttempt: (
      command: RecordAutonomousSourcingRoleStartAttemptPortCommand,
    ) =>
      run(
        async (): Promise<RecordAutonomousSourcingRoleStartAttemptPortResult> => {
          const startId = requireUuid(command.startId);
          const correlationId = requireUuid(command.correlationId);
          const attemptOutcome = readMember(
            command.attemptOutcome,
            autonomousSourcingStartAttemptOutcomes,
          );
          const cycleId =
            command.cycleId === null ? null : requireUuid(command.cycleId);
          const missingParts = readMissingParts(command.missingParts);
          if (
            (attemptOutcome === "opened" || attemptOutcome === "replayed") !==
              (cycleId !== null) ||
            (attemptOutcome === "not_ready") !== missingParts.length > 0
          ) {
            throw new Error();
          }
          const rows = await execute`
            select door.outcome, door.status
            from private.record_autonomous_sourcing_role_start_attempt(
              ${startId}::pg_catalog.uuid, ${attemptOutcome}::pg_catalog.text,
              ${cycleId}::pg_catalog.uuid, ${missingParts}::pg_catalog.text[],
              ${correlationId}::pg_catalog.uuid) as door
          `;
          const row = readSingleRow(rows, recordKeys);
          const outcome = readMember(
            row.outcome,
            autonomousSourcingStartRecordOutcomes,
          );
          if (outcome === "recorded") {
            return Object.freeze({
              outcome,
              status: readMember(row.status, autonomousSourcingStartStatuses),
            });
          }
          if (outcome === "already_settled") {
            return Object.freeze({
              outcome,
              status: readMember(row.status, settledStatuses),
            });
          }
          if (row.status !== null) fail();
          return Object.freeze({ outcome, status: null });
        },
      ),
  });
}

/** The web doors of the automatic start: a Member's start and the read of where Roles stand. */
export function createAutonomousSourcingStartWebRepository(
  execute: AutonomousSourcingStartQueryExecutor,
  createError: () => Error,
): AutonomousSourcingStartPort {
  return Object.freeze({
    async startAutonomousSourcingRolePersonas(
      command: StartAutonomousSourcingRolePersonasPortCommand,
    ): Promise<StartAutonomousSourcingRolePersonasPortResult> {
      try {
        const memberId = requireUuid(command.actorMemberId);
        const authUserId = requireUuid(command.actorAuthUserId);
        const roleId = requireUuid(command.roleId);
        const idempotencyKey = requireUuid(command.idempotencyKey);
        const correlationId = requireUuid(command.correlationId);
        if (
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select door.outcome, door.start_id as "startId",
            door.lock_version as "lockVersion", door.was_replayed as "wasReplayed"
          from private.start_autonomous_sourcing_role_personas(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as door
        `;
        const row = readSingleRow(rows, startKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingMemberStartOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        const startId = readNullableUuid(row.startId);
        const carriesState = !stateFreeOutcomes.includes(outcome);
        if (
          wasReplayed !== (outcome === "replayed") ||
          (outcome === "started" || outcome === "replayed") !==
            (startId !== null) ||
          (carriesState ? row.lockVersion === null : row.lockVersion !== null)
        ) {
          throw new Error();
        }
        const lockVersion = carriesState
          ? readLockVersion(row.lockVersion)
          : null;
        // A start writes the settings row, which holds at least one write.
        if (outcome === "started" && lockVersion === BigInt(0))
          throw new Error();
        return Object.freeze({ lockVersion, outcome, startId, wasReplayed });
      } catch {
        throw createError();
      }
    },
    async loadAutonomousSourcingStartState(
      actor: AutonomousSourcingActor,
      roleIds: readonly string[],
    ): Promise<LoadAutonomousSourcingStartStatePortResult> {
      try {
        const memberId = requireUuid(actor.actorMemberId);
        const authUserId = requireUuid(actor.actorAuthUserId);
        if (roleIds.length > rolesListedMaximum) throw new Error();
        const listed = roleIds.map(requireUuid);
        const rows = await execute`
          select loaded.outcome, loaded.states_json as "statesJson"
          from private.load_autonomous_sourcing_start_state(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${listed}::pg_catalog.uuid[]) as loaded
        `;
        const row = readSingleRow(rows, stateRowKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingStartStateOutcomes,
        );
        if (outcome !== "loaded") {
          if (row.statesJson !== null) throw new Error();
          // The arguments are checked before the door, so its own refusal of them is a defect.
          if (outcome === "invalid_request") throw new Error();
          return Object.freeze({ outcome });
        }
        if (!Array.isArray(row.statesJson)) throw new Error();
        const seen = new Set<string>();
        const states = row.statesJson.map((entry) => {
          const state = readState(entry);
          // A Role the caller did not list, or one listed twice, is not an answer to the question.
          if (!listed.includes(state.roleId) || seen.has(state.roleId)) {
            throw new Error();
          }
          seen.add(state.roleId);
          return state;
        });
        return Object.freeze({
          outcome: "loaded" as const,
          states: Object.freeze(states),
        });
      } catch {
        throw createError();
      }
    },
  });
}
