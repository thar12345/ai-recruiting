import type {
  AutonomousSourcingActor,
  AutonomousSourcingHome,
  AutonomousSourcingHomeRole,
  AutonomousSourcingPauseReason,
  AutonomousSourcingPolicy,
  AutonomousSourcingPort,
  AutonomousSourcingReadiness,
  SetAutonomousSourcingCommand,
  SetAutonomousSourcingOutcome,
  SetAutonomousSourcingResult,
} from "@provena/application";

import {
  normalizeUuidInput,
  readBoolean,
  readMember,
  readNonEmptyString,
  readRecord,
  readSingleRow,
  readUuid,
} from "./triage-repository-values.ts";

export type AutonomousSourcingQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const homeKeys = ["outcome", "policyJson", "rolesJson", "truncated"] as const;
const policyKeys = [
  "policyVersionId",
  "versionNumber",
  "cycleCapMicroUsd",
  "monthlyRoleCapMicroUsd",
  "profilesPerCompany",
  "companiesPerCycle",
] as const;
const roleKeys = [
  "roleId",
  "roleTitle",
  "companyId",
  "companyName",
  "enabled",
  "lockVersion",
  "readiness",
  "pauseReason",
  "enabledChangedAt",
] as const;
const setKeys = ["outcome", "enabled", "lockVersion", "wasReplayed"] as const;

/** The home lists at most this many Roles; the door sets `truncated` beyond it. */
const maximumHomeRoles = 500;

const readinessValues = [
  "ready",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
] as const satisfies readonly AutonomousSourcingReadiness[];
const pauseReasons = [
  "queue_full",
  "targets_exhausted",
  "low_approval",
  "monthly_cap_reached",
  "role_inactive",
  "role_brain_not_approved",
] as const satisfies readonly AutonomousSourcingPauseReason[];
const setOutcomes = [
  "enabled",
  "disabled",
  "unchanged",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "role_inactive",
  "role_brain_not_approved",
  "company_brain_missing",
  "seniority_band_missing",
  "state_conflict",
  "idempotency_conflict",
] as const satisfies readonly SetAutonomousSourcingOutcome[];
/** Outcomes that are decided before any Role state is read. */
const stateFreeOutcomes: readonly SetAutonomousSourcingOutcome[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];

function fail(): never {
  throw new Error("Invalid autonomous sourcing database result.");
}

function readPositiveInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    fail();
  }
  return value;
}

function readLockVersion(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  return fail();
}

function readTimestamp(value: unknown): Date {
  if (typeof value !== "string") fail();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) fail();
  return parsed;
}

function readPolicy(value: unknown): AutonomousSourcingPolicy {
  const record = readRecord(value, policyKeys);
  return Object.freeze({
    companiesPerCycle: readPositiveInteger(record.companiesPerCycle),
    cycleCapMicroUsd: readPositiveInteger(record.cycleCapMicroUsd),
    monthlyRoleCapMicroUsd: readPositiveInteger(record.monthlyRoleCapMicroUsd),
    policyVersionId: readUuid(record.policyVersionId),
    profilesPerCompany: readPositiveInteger(record.profilesPerCompany),
    versionNumber: readPositiveInteger(record.versionNumber),
  });
}

function readRole(value: unknown): AutonomousSourcingHomeRole {
  const record = readRecord(value, roleKeys);
  const enabled = readBoolean(record.enabled);
  const lockVersion = readLockVersion(record.lockVersion);
  const pauseReason =
    record.pauseReason === null
      ? null
      : readMember(record.pauseReason, pauseReasons);
  const enabledChangedAt =
    record.enabledChangedAt === null
      ? null
      : readTimestamp(record.enabledChangedAt);
  // A Role that was never switched has no settings row: lock 0, no change time.
  if ((lockVersion === BigInt(0)) !== (enabledChangedAt === null)) fail();
  // The settings table pauses only a Role that is switched on.
  if (pauseReason !== null && !enabled) fail();
  return Object.freeze({
    companyId: readUuid(record.companyId),
    companyName: readNonEmptyString(record.companyName),
    enabled,
    enabledChangedAt,
    lockVersion,
    pauseReason,
    readiness: readMember(record.readiness, readinessValues),
    roleId: readUuid(record.roleId),
    roleTitle: readNonEmptyString(record.roleTitle),
  });
}

function readHome(
  row: Readonly<Record<string, unknown>>,
): AutonomousSourcingHome {
  if (!Array.isArray(row.rolesJson)) fail();
  if (row.rolesJson.length > maximumHomeRoles) fail();
  const roles = row.rolesJson.map(readRole);
  if (new Set(roles.map((role) => role.roleId)).size !== roles.length) fail();
  return Object.freeze({
    policy: readPolicy(row.policyJson),
    roles: Object.freeze(roles),
    truncated: readBoolean(row.truncated),
  });
}

export function createAutonomousSourcingRepository(
  execute: AutonomousSourcingQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPort {
  return Object.freeze({
    async loadAutonomousSourcingHome(actor: AutonomousSourcingActor) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        if (memberId === null || authUserId === null) throw new Error();
        const rows = await execute`
          select loaded.outcome, loaded.policy_json as "policyJson",
            loaded.roles_json as "rolesJson", loaded.truncated
          from private.load_autonomous_sourcing_home_v2(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, homeKeys);
        if (row.outcome === "actor_forbidden") {
          if (
            row.policyJson !== null ||
            row.rolesJson !== null ||
            row.truncated !== null
          ) {
            throw new Error();
          }
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        if (row.outcome !== "loaded") throw new Error();
        return Object.freeze({
          home: readHome(row),
          outcome: "loaded" as const,
        });
      } catch {
        throw createError();
      }
    },
    async setAutonomousSourcing(command: SetAutonomousSourcingCommand) {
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
          typeof command.enabled !== "boolean" ||
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select changed.outcome, changed.enabled,
            changed.lock_version as "lockVersion", changed.was_replayed as "wasReplayed"
          from private.set_autonomous_sourcing(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.enabled}::pg_catalog.bool,
            ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as changed
        `;
        const row = readSingleRow(rows, setKeys);
        const outcome = readMember(row.outcome, setOutcomes);
        const wasReplayed = readBoolean(row.wasReplayed);
        const carriesState = !stateFreeOutcomes.includes(outcome);
        if (carriesState ? row.enabled === null : row.enabled !== null) {
          throw new Error();
        }
        if (
          carriesState ? row.lockVersion === null : row.lockVersion !== null
        ) {
          throw new Error();
        }
        if (wasReplayed !== (outcome === "replayed")) throw new Error();
        const result: SetAutonomousSourcingResult = Object.freeze({
          enabled: carriesState ? readBoolean(row.enabled) : null,
          lockVersion: carriesState ? readLockVersion(row.lockVersion) : null,
          outcome,
          wasReplayed,
        });
        // A successful change reports the state it just wrote.
        if (
          (outcome === "enabled" && result.enabled !== true) ||
          (outcome === "disabled" && result.enabled !== false)
        ) {
          throw new Error();
        }
        return result;
      } catch {
        throw createError();
      }
    },
  });
}
