import type {
  ActivateRoleCommand,
  ActivateRoleOutcome,
  RoleActivationActor,
  RoleActivationPort,
  RoleActivationSnapshot,
} from "@provena/application";

import {
  normalizeUuidInput,
  readMember,
  readNullableUuid,
  readSingleRow,
  readUuid,
} from "./triage-repository-values.ts";

export type RoleActivationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const readKeys = [
  "outcome",
  "roleStatus",
  "roleLockVersion",
  "timeZone",
  "companyId",
  "roleBrainVersionId",
  "readiness",
] as const;
const commandKeys = [
  "outcome",
  "roleId",
  "roleLockVersion",
  "activatedAt",
] as const;
const statuses = ["draft", "active", "paused", "archived"] as const;
const readiness = [
  "ready",
  "company_inactive",
  "not_draft",
  "role_brain_not_approved",
  "time_zone_missing",
] as const;
const commandOutcomes = [
  "activated",
  "replayed",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
  "conflict",
  "role_inactive",
  "company_inactive",
  "time_zone_missing",
  "role_brain_not_approved",
] as const satisfies readonly ActivateRoleOutcome[];

function decimal(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  throw new Error("Invalid Role activation lock.");
}

function nullableDecimal(value: unknown): bigint | null {
  return value === null ? null : decimal(value);
}

function nullableTimeZone(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string" || value.length === 0 || value.length > 255) {
    throw new Error("Invalid Role time zone.");
  }
  return value;
}

export function createRoleActivationRepository(
  execute: RoleActivationQueryExecutor,
  createError: () => Error,
): RoleActivationPort {
  return Object.freeze({
    async loadRoleActivation(actor: RoleActivationActor, roleId: string) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const scopedRoleId = normalizeUuidInput(roleId);
        if (memberId === null || authUserId === null || scopedRoleId === null) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.role_status as "roleStatus",
            loaded.role_lock_version as "roleLockVersion", loaded.time_zone as "timeZone",
            loaded.company_id as "companyId", loaded.role_brain_version_id as "roleBrainVersionId",
            loaded.readiness
          from private.load_role_activation(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${scopedRoleId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, readKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found"
        ) {
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        const snapshot: RoleActivationSnapshot = Object.freeze({
          companyId: readUuid(row.companyId),
          readiness: readMember(row.readiness, readiness),
          roleBrainVersionId: readNullableUuid(row.roleBrainVersionId),
          roleId: scopedRoleId,
          roleLockVersion: decimal(row.roleLockVersion),
          roleStatus: readMember(row.roleStatus, statuses),
          timeZone: nullableTimeZone(row.timeZone),
        });
        return Object.freeze({ outcome: "loaded" as const, snapshot });
      } catch {
        throw createError();
      }
    },
    async activateRole(command: ActivateRoleCommand) {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const roleBrainVersionId = normalizeUuidInput(
          command.expectedRoleBrainVersionId,
        );
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          memberId === null ||
          authUserId === null ||
          roleId === null ||
          roleBrainVersionId === null ||
          idempotencyKey === null ||
          correlationId === null ||
          command.reviewedTimeZone.length === 0 ||
          command.reviewedTimeZone.length > 255 ||
          command.expectedRoleLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select activated.outcome, activated.role_id as "roleId",
            activated.role_lock_version as "roleLockVersion",
            activated.activated_at as "activatedAt"
          from private.activate_role(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.expectedRoleLockVersion}::pg_catalog.int8,
            ${command.reviewedTimeZone}::pg_catalog.text,
            ${roleBrainVersionId}::pg_catalog.uuid,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as activated
        `;
        const row = readSingleRow(rows, commandKeys);
        const outcome = readMember(row.outcome, commandOutcomes);
        const activatedAt = row.activatedAt;
        if (
          activatedAt !== null &&
          (!(activatedAt instanceof Date) ||
            Number.isNaN(activatedAt.getTime()))
        ) {
          throw new Error();
        }
        const result = Object.freeze({
          activatedAt: activatedAt as Date | null,
          outcome,
          roleId: readNullableUuid(row.roleId),
          roleLockVersion: nullableDecimal(row.roleLockVersion),
        });
        const carriesActivation =
          result.roleId !== null &&
          result.roleLockVersion !== null &&
          result.activatedAt !== null;
        const carriesNothing =
          result.roleId === null &&
          result.roleLockVersion === null &&
          result.activatedAt === null;
        if (
          outcome === "activated" || outcome === "replayed"
            ? !carriesActivation
            : !carriesNothing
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
