import type {
  ActivateRoleForSourcingCommand,
  RoleSourcingActivationActor,
  RoleSourcingActivationPort,
  RoleSourcingActivationSnapshot,
} from "@provena/application";

import {
  normalizeUuidInput,
  readMember,
  readNullableUuid,
  readSingleRow,
  readUuid,
} from "./triage-repository-values.ts";

export type RoleSourcingActivationQueryExecutor = (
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
  "companyBrainVersionId",
  "strategyId",
  "strategyVersionId",
  "strategyLockVersion",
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
  "active",
  "role_inactive",
  "company_inactive",
  "role_brain_not_approved",
  "strategy_not_approved",
  "strategy_empty",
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
  "strategy_not_approved",
  "strategy_empty",
] as const;

function decimal(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    return BigInt(value);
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

export function createRoleSourcingActivationRepository(
  execute: RoleSourcingActivationQueryExecutor,
  createError: () => Error,
): RoleSourcingActivationPort {
  return Object.freeze({
    async loadRoleSourcingActivation(
      actor: RoleSourcingActivationActor,
      roleId: string,
      strategyId: string | null,
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const scopedRoleId = normalizeUuidInput(roleId);
        const scopedStrategyId =
          strategyId === null ? null : normalizeUuidInput(strategyId);
        if (memberId === null || authUserId === null || scopedRoleId === null)
          throw new Error();
        if (strategyId !== null && scopedStrategyId === null) {
          return Object.freeze({ outcome: "thread_not_found" as const });
        }
        const rows = await execute`
          select loaded.outcome, loaded.role_status as "roleStatus",
            loaded.role_lock_version as "roleLockVersion", loaded.time_zone as "timeZone",
            loaded.company_id as "companyId", loaded.role_brain_version_id as "roleBrainVersionId",
            loaded.company_brain_version_id as "companyBrainVersionId",
            loaded.strategy_id as "strategyId", loaded.strategy_version_id as "strategyVersionId",
            loaded.strategy_lock_version as "strategyLockVersion", loaded.readiness
          from private.load_role_sourcing_activation(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${scopedRoleId}::pg_catalog.uuid,
            ${scopedStrategyId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, readKeys);
        if (
          row.outcome === "actor_forbidden" ||
          row.outcome === "role_not_found" ||
          row.outcome === "thread_not_found"
        ) {
          return Object.freeze({ outcome: row.outcome });
        }
        if (row.outcome !== "loaded") throw new Error();
        const snapshot: RoleSourcingActivationSnapshot = Object.freeze({
          roleId: scopedRoleId,
          roleStatus: readMember(row.roleStatus, statuses),
          roleLockVersion: decimal(row.roleLockVersion),
          timeZone: nullableTimeZone(row.timeZone),
          companyId: readUuid(row.companyId),
          roleBrainVersionId: readNullableUuid(row.roleBrainVersionId),
          companyBrainVersionId: readNullableUuid(row.companyBrainVersionId),
          strategyId: readNullableUuid(row.strategyId),
          strategyVersionId: readNullableUuid(row.strategyVersionId),
          strategyLockVersion: nullableDecimal(row.strategyLockVersion),
          readiness: readMember(row.readiness, readiness),
        });
        return Object.freeze({ outcome: "loaded" as const, snapshot });
      } catch {
        throw createError();
      }
    },
    async activateRoleForSourcing(command: ActivateRoleForSourcingCommand) {
      try {
        const memberId = normalizeUuidInput(command.actorMemberId);
        const authUserId = normalizeUuidInput(command.actorAuthUserId);
        const roleId = normalizeUuidInput(command.roleId);
        const companyId = normalizeUuidInput(command.expectedCompanyId);
        const roleBrainVersionId = normalizeUuidInput(
          command.expectedRoleBrainVersionId,
        );
        const companyBrainVersionId =
          command.expectedCompanyBrainVersionId === null
            ? null
            : normalizeUuidInput(command.expectedCompanyBrainVersionId);
        const strategyId = normalizeUuidInput(command.expectedStrategyId);
        const strategyVersionId = normalizeUuidInput(
          command.expectedStrategyVersionId,
        );
        const idempotencyKey = normalizeUuidInput(command.idempotencyKey);
        const correlationId = normalizeUuidInput(command.correlationId);
        if (
          [
            memberId,
            authUserId,
            roleId,
            companyId,
            roleBrainVersionId,
            strategyId,
            strategyVersionId,
            idempotencyKey,
            correlationId,
          ].some((value) => value === null) ||
          (command.expectedCompanyBrainVersionId !== null &&
            companyBrainVersionId === null) ||
          command.reviewedTimeZone.length === 0 ||
          command.reviewedTimeZone.length > 255 ||
          command.expectedRoleLockVersion < BigInt(0) ||
          command.expectedStrategyLockVersion < BigInt(0)
        )
          throw new Error();
        const rows = await execute`
          select activated.outcome, activated.role_id as "roleId",
            activated.role_lock_version as "roleLockVersion",
            activated.activated_at as "activatedAt"
          from private.activate_role_for_sourcing(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.expectedRoleLockVersion}::pg_catalog.int8,
            ${command.reviewedTimeZone}::pg_catalog.text, ${companyId}::pg_catalog.uuid,
            ${roleBrainVersionId}::pg_catalog.uuid, ${companyBrainVersionId}::pg_catalog.uuid,
            ${strategyId}::pg_catalog.uuid, ${strategyVersionId}::pg_catalog.uuid,
            ${command.expectedStrategyLockVersion}::pg_catalog.int8,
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
          outcome,
          roleId: readNullableUuid(row.roleId),
          roleLockVersion: nullableDecimal(row.roleLockVersion),
          activatedAt: activatedAt as Date | null,
        });
        if (
          (outcome === "activated" || outcome === "replayed") !==
          (result.roleId !== null &&
            result.roleLockVersion !== null &&
            result.activatedAt !== null)
        )
          throw new Error();
        return result;
      } catch {
        throw createError();
      }
    },
  });
}
