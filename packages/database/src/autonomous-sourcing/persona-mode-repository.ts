import type {
  AutonomousSourcingActor,
  AutonomousSourcingPersonaModePort,
  MoveAutonomousSourcingToRolePersonasCommand,
  MoveAutonomousSourcingToRolePersonasResult,
} from "@provena/application";
import {
  autonomousSourcingPersonaModeMoveOutcomes,
  autonomousSourcingPersonaModes,
  type AutonomousSourcingPersonaMode,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readMember,
  readRecord,
  readSingleRow,
  readUuid,
} from "../triage-repository-values.ts";

export type AutonomousSourcingPersonaModeQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const moveKeys = [
  "outcome",
  "personaMode",
  "lockVersion",
  "wasReplayed",
] as const;
const readKeys = ["outcome", "modesJson"] as const;
const modeKeys = ["roleId", "personaMode"] as const;

/** Decided before any Role state is read, so they carry no mode and no lock version. */
const stateFreeOutcomes: readonly string[] = [
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
];
/** The Role is refused while it is still in `per_company`. */
const refusedOutcomes: readonly string[] = [
  "cycle_active",
  "target_list_build_active",
  "state_conflict",
];

function fail(): never {
  throw new Error("Invalid autonomous sourcing persona mode database result.");
}

function readLockVersion(value: unknown): bigint {
  if (typeof value === "bigint" && value >= BigInt(0)) return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return BigInt(value);
  }
  return fail();
}

export function createAutonomousSourcingPersonaModeRepository(
  execute: AutonomousSourcingPersonaModeQueryExecutor,
  createError: () => Error,
): AutonomousSourcingPersonaModePort {
  return Object.freeze({
    async loadAutonomousSourcingPersonaModes(
      actor: AutonomousSourcingActor,
      roleIds: readonly string[],
    ) {
      try {
        const memberId = normalizeUuidInput(actor.actorMemberId);
        const authUserId = normalizeUuidInput(actor.actorAuthUserId);
        const listed = roleIds.map(normalizeUuidInput);
        if (
          memberId === null ||
          authUserId === null ||
          listed.some((roleId) => roleId === null)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select loaded.outcome, loaded.modes_json as "modesJson"
          from private.load_autonomous_sourcing_persona_modes(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${listed}::pg_catalog.uuid[]) as loaded
        `;
        const row = readSingleRow(rows, readKeys);
        const outcome = readMember(row.outcome, [
          "loaded",
          "actor_forbidden",
          "invalid_request",
        ] as const);
        if (outcome !== "loaded") {
          if (row.modesJson !== null) throw new Error();
          return Object.freeze({ outcome });
        }
        if (!Array.isArray(row.modesJson)) throw new Error();
        const modes = new Map<string, AutonomousSourcingPersonaMode>();
        for (const entry of row.modesJson) {
          const record = readRecord(entry, modeKeys);
          const roleId = readUuid(record.roleId);
          // A Role the caller did not list, or one listed twice, is not an answer to the question.
          if (!listed.includes(roleId) || modes.has(roleId)) throw new Error();
          modes.set(
            roleId,
            readMember(record.personaMode, autonomousSourcingPersonaModes),
          );
        }
        return Object.freeze({
          outcome: "loaded" as const,
          modes: modes as ReadonlyMap<string, AutonomousSourcingPersonaMode>,
        });
      } catch {
        throw createError();
      }
    },
    async moveAutonomousSourcingToRolePersonas(
      command: MoveAutonomousSourcingToRolePersonasCommand,
    ) {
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
          typeof command.expectedLockVersion !== "bigint" ||
          command.expectedLockVersion < BigInt(0)
        ) {
          throw new Error();
        }
        const rows = await execute`
          select moved.outcome, moved.persona_mode as "personaMode",
            moved.lock_version as "lockVersion", moved.was_replayed as "wasReplayed"
          from private.move_autonomous_sourcing_to_role_personas(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${roleId}::pg_catalog.uuid, ${command.expectedLockVersion}::pg_catalog.int8,
            ${idempotencyKey}::pg_catalog.uuid, ${correlationId}::pg_catalog.uuid) as moved
        `;
        const row = readSingleRow(rows, moveKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingPersonaModeMoveOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) throw new Error();
        const carriesState = !stateFreeOutcomes.includes(outcome);
        if (
          carriesState
            ? row.personaMode === null || row.lockVersion === null
            : row.personaMode !== null || row.lockVersion !== null
        ) {
          throw new Error();
        }
        const result: MoveAutonomousSourcingToRolePersonasResult =
          Object.freeze({
            lockVersion: carriesState ? readLockVersion(row.lockVersion) : null,
            outcome,
            personaMode: carriesState
              ? readMember(row.personaMode, autonomousSourcingPersonaModes)
              : null,
            wasReplayed,
          });
        // A move reports the state it wrote, a repeat the state its first attempt wrote, and a
        // refusal the Role as it still is.
        if (
          (outcome === "moved" &&
            (result.personaMode !== "role_personas" ||
              result.lockVersion === BigInt(0))) ||
          ((outcome === "unchanged" || outcome === "replayed") &&
            result.personaMode !== "role_personas") ||
          (refusedOutcomes.includes(outcome) &&
            result.personaMode !== "per_company")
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
