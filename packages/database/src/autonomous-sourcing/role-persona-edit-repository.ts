import type {
  AddAutonomousSourcingRolePersonaPortCommand,
  AddAutonomousSourcingRolePersonaPortResult,
  AutonomousSourcingActor,
  AutonomousSourcingRolePersonaEditContext,
  AutonomousSourcingRolePersonaEditContextResult,
  AutonomousSourcingRolePersonaEditPort,
  AutonomousSourcingRolePersonaEditState,
  ChangeAutonomousSourcingRolePersonaPortResult,
  EditAutonomousSourcingRolePersonaPortCommand,
  EditAutonomousSourcingRolePersonaPortResult,
  ReleaseAutonomousSourcingRolePersonaCommand,
  RestoreAutonomousSourcingRolePersonaCommand,
  RetireAutonomousSourcingRolePersonaPortCommand,
} from "@provena/application";
import {
  autonomousSourcingRolePersonaAddOutcomes,
  autonomousSourcingRolePersonaChangeOutcomes,
  autonomousSourcingRolePersonaEditContextOutcomes,
  autonomousSourcingRolePersonaEditOutcomes,
  autonomousSourcingRolePersonaLimits,
  autonomousSourcingRolePersonaRetireReasons,
  autonomousSourcingRolePersonaStatuses,
  autonomousSourcingRolePersonaVersionOrigins,
  isValidRoleBrainSeniorityBand,
  type AutonomousSourcingRolePersona,
  type AutonomousSourcingRolePersonaChangeOutcome,
} from "@provena/domain";

import {
  normalizeUuidInput,
  readBoolean,
  readInteger,
  readMember,
  readNonEmptyString,
  readNullableMember,
  readNullableString,
  readNullableUuid,
  readRecord,
  readSingleRow,
  readTimestampText,
  readUuid,
} from "../triage-repository-values.ts";
import { readSpec } from "./role-persona-repository.ts";

export type AutonomousSourcingRolePersonaEditQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const contextKeys = ["outcome", "contextJson"] as const;
const editKeys = [
  "outcome",
  "versionId",
  "versionNumber",
  "lockVersion",
  "wasReplayed",
] as const;
const addKeys = [
  "outcome",
  "personaId",
  "versionId",
  "lockVersion",
  "wasReplayed",
] as const;
const changeKeys = [
  "outcome",
  "personaStatus",
  "held",
  "lockVersion",
  "wasReplayed",
] as const;
const contextDocumentKeys = [
  "roleId",
  "seniorityBand",
  "roleBrainVersionId",
  "limits",
  "offerableCompanies",
  "currentBriefId",
  "personas",
] as const;
const limitKeys = ["personasMax", "sourceCompaniesMax"] as const;
const offerableKeys = ["targetCompanyId", "name", "listPosition"] as const;
const personaKeys = [
  "personaId",
  "status",
  "lockVersion",
  "versionId",
  "versionNumber",
  "origin",
  "versionCreatedByName",
  "label",
  "rationale",
  "spec",
  "held",
  "heldByName",
  "heldAt",
  "retiredReason",
  "retiredAt",
  "retiredByName",
  "retiredNote",
  "possiblyOutOfDate",
] as const;

/** The ceiling of the table checks: a Role never has more personas, retired ones included, than this. */
const personasCeiling = 1000;
const offerableCeiling = 1000;
const limits = autonomousSourcingRolePersonaLimits;

/** Outcomes that report the version the persona has, which every refusal after the lookup does too. */
const editVersionOutcomes = [
  "edited",
  "replayed",
  "unchanged",
  "stale",
  "persona_retired",
  "company_not_offered",
  "label_duplicate",
] as const;
const addPersonaOutcomes = ["added", "replayed"] as const;

type ChangeDoor = "retire" | "restore" | "release";

/** What each of the three doors can answer; the other outcomes of the shared list are never its. */
const changeDoorOutcomes: Readonly<
  Record<ChangeDoor, readonly AutonomousSourcingRolePersonaChangeOutcome[]>
> = {
  release: autonomousSourcingRolePersonaChangeOutcomes.filter(
    (outcome) =>
      ![
        "retired",
        "restored",
        "last_persona",
        "persona_count",
        "label_duplicate",
      ].includes(outcome),
  ),
  restore: autonomousSourcingRolePersonaChangeOutcomes.filter(
    (outcome) => !["retired", "released", "last_persona"].includes(outcome),
  ),
  retire: autonomousSourcingRolePersonaChangeOutcomes.filter(
    (outcome) =>
      !["restored", "released", "persona_count", "label_duplicate"].includes(
        outcome,
      ),
  ),
};
/** The outcomes that report the persona's state; the rest were decided before the persona was read. */
const changeStateOutcomes: readonly AutonomousSourcingRolePersonaChangeOutcome[] =
  [
    "retired",
    "restored",
    "released",
    "replayed",
    "unchanged",
    "stale",
    "last_persona",
    "persona_count",
    "label_duplicate",
  ];

function fail(): never {
  throw new Error();
}

function normalizeUuid(value: unknown): string {
  const normalized = normalizeUuidInput(value);
  if (normalized === null) fail();
  return normalized;
}

function readLockVersion(value: unknown, minimum: bigint): bigint {
  const lockVersion =
    typeof value === "bigint"
      ? value
      : typeof value === "number" && Number.isSafeInteger(value)
        ? BigInt(value)
        : fail();
  if (lockVersion < minimum) fail();
  return lockVersion;
}

function readArray(value: unknown, maximum: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maximum) fail();
  return value as readonly unknown[];
}

/** A timestamp inside a `jsonb` document, which the database writes as ISO 8601 text. */
function readJsonDate(value: unknown): Date {
  return new Date(readTimestampText(value));
}

function readNullableJsonDate(value: unknown): Date | null {
  return value === null ? null : readJsonDate(value);
}

function readPersonaState(
  value: unknown,
): AutonomousSourcingRolePersonaEditState {
  const record = readRecord(value, personaKeys);
  const status = readMember(
    record.status,
    autonomousSourcingRolePersonaStatuses,
  );
  const origin = readMember(
    record.origin,
    autonomousSourcingRolePersonaVersionOrigins,
  );
  const versionCreatedByName = readNullableString(record.versionCreatedByName);
  const held = readBoolean(record.held);
  const heldByName = readNullableString(record.heldByName);
  const heldAt = readNullableJsonDate(record.heldAt);
  const retiredReason = readNullableMember(
    record.retiredReason,
    autonomousSourcingRolePersonaRetireReasons,
  );
  const retiredAt = readNullableJsonDate(record.retiredAt);
  const retiredByName = readNullableString(record.retiredByName);
  const retiredNote = readNullableString(record.retiredNote);
  const possiblyOutOfDate = readBoolean(record.possiblyOutOfDate);
  // The table's own checks: a Member's version names the Member and the writer's does not, a hold
  // has a Member and a time and only an active persona is held, a retirement has a reason and a time
  // and a note belongs to a Member's retirement, and only a held persona can be out of date.
  if (
    (origin === "human_edit") !== (versionCreatedByName !== null) ||
    held !== (heldAt !== null) ||
    held !== (heldByName !== null) ||
    (held && status !== "active") ||
    (status === "retired") !== (retiredReason !== null) ||
    (status === "retired") !== (retiredAt !== null) ||
    (retiredNote !== null && retiredReason !== "member_retired") ||
    (retiredByName !== null && status !== "retired") ||
    (possiblyOutOfDate && !held)
  ) {
    fail();
  }
  return Object.freeze({
    held,
    heldAt,
    heldByName,
    label: readNonEmptyString(record.label),
    lockVersion: readLockVersion(record.lockVersion, BigInt(1)),
    origin,
    personaId: readUuid(record.personaId),
    possiblyOutOfDate,
    rationale: readNonEmptyString(record.rationale),
    retiredAt,
    retiredByName,
    retiredNote,
    retiredReason,
    spec: readSpec(record.spec),
    status,
    versionCreatedByName,
    versionId: readUuid(record.versionId),
    versionNumber: readInteger(record.versionNumber, 1, 2_147_483_647),
  });
}

function readContext(
  value: unknown,
  roleId: string,
): AutonomousSourcingRolePersonaEditContext {
  const record = readRecord(value, contextDocumentKeys);
  if (readUuid(record.roleId) !== roleId) fail();
  const seniorityBand: unknown = record.seniorityBand;
  if (seniorityBand !== null && !isValidRoleBrainSeniorityBand(seniorityBand)) {
    fail();
  }
  const roleBrainVersionId = readNullableUuid(record.roleBrainVersionId);
  // The band comes from the approved Role Brain version, so a band always names its version; a
  // version may carry no band.
  if (seniorityBand !== null && roleBrainVersionId === null) fail();
  const limitRecord = readRecord(record.limits, limitKeys);
  const offerableCompanies = readArray(
    record.offerableCompanies,
    offerableCeiling,
  ).map((entry) => {
    const company = readRecord(entry, offerableKeys);
    return Object.freeze({
      listPosition: readInteger(company.listPosition, 1),
      name: readNonEmptyString(company.name),
      targetCompanyId: readUuid(company.targetCompanyId),
    });
  });
  const personas = readArray(record.personas, personasCeiling).map(
    readPersonaState,
  );
  if (
    new Set(personas.map(({ personaId }) => personaId)).size !==
      personas.length ||
    new Set(offerableCompanies.map(({ targetCompanyId }) => targetCompanyId))
      .size !== offerableCompanies.length
  ) {
    fail();
  }
  return Object.freeze({
    currentBriefId: readNullableUuid(record.currentBriefId),
    limits: Object.freeze({
      personasMax: readInteger(limitRecord.personasMax, 1, 30),
      sourceCompaniesMax: readInteger(limitRecord.sourceCompaniesMax, 1, 50),
    }),
    offerableCompanies: Object.freeze(offerableCompanies),
    personas: Object.freeze(personas),
    roleBrainVersionId,
    roleId,
    seniorityBand,
  });
}

function personaDocument(persona: AutonomousSourcingRolePersona): {
  label: string;
  rationale: string;
  spec: AutonomousSourcingRolePersona["spec"];
} {
  const { spec } = persona;
  if (
    spec.titles.length < limits.titlesMinimum ||
    spec.titles.length > limits.titlesMaximum
  ) {
    fail();
  }
  return { label: persona.label, rationale: persona.rationale, spec };
}

function memberArguments(command: {
  actorMemberId: string;
  actorAuthUserId: string;
  roleId: string;
  idempotencyKey: string;
  correlationId: string;
}) {
  return {
    actorAuthUserId: normalizeUuid(command.actorAuthUserId),
    actorMemberId: normalizeUuid(command.actorMemberId),
    correlationId: normalizeUuid(command.correlationId),
    idempotencyKey: normalizeUuid(command.idempotencyKey),
    roleId: normalizeUuid(command.roleId),
  };
}

function lockVersionArgument(value: unknown): bigint {
  if (typeof value !== "bigint" || value < BigInt(0)) fail();
  return value;
}

function readChange(
  rows: unknown,
  door: ChangeDoor,
): ChangeAutonomousSourcingRolePersonaPortResult {
  const row = readSingleRow(rows, changeKeys);
  const outcome = readMember(row.outcome, changeDoorOutcomes[door]);
  const wasReplayed = readBoolean(row.wasReplayed);
  if (wasReplayed !== (outcome === "replayed")) fail();
  if (!changeStateOutcomes.includes(outcome)) {
    if (
      row.personaStatus !== null ||
      row.held !== null ||
      row.lockVersion !== null
    ) {
      fail();
    }
    return Object.freeze({
      outcome,
    }) as ChangeAutonomousSourcingRolePersonaPortResult;
  }
  const personaStatus = readMember(
    row.personaStatus,
    autonomousSourcingRolePersonaStatuses,
  );
  const held = readBoolean(row.held);
  const lockVersion = readLockVersion(row.lockVersion, BigInt(1));
  // What the door did decides the state it reports, and a held persona is never retired.
  if (
    (held && personaStatus !== "active") ||
    (outcome === "retired" && (personaStatus !== "retired" || held)) ||
    (outcome === "restored" && (personaStatus !== "active" || !held)) ||
    (outcome === "released" && (personaStatus !== "active" || held)) ||
    (outcome === "last_persona" && personaStatus !== "active")
  ) {
    fail();
  }
  return Object.freeze({
    held,
    lockVersion,
    outcome,
    personaStatus,
  }) as ChangeAutonomousSourcingRolePersonaPortResult;
}

export function createAutonomousSourcingRolePersonaEditRepository(
  execute: AutonomousSourcingRolePersonaEditQueryExecutor,
  createError: () => Error,
): AutonomousSourcingRolePersonaEditPort {
  return Object.freeze({
    async loadAutonomousSourcingRolePersonaEditContext(
      actor: AutonomousSourcingActor,
      roleId: string,
    ): Promise<AutonomousSourcingRolePersonaEditContextResult> {
      try {
        const memberId = normalizeUuid(actor.actorMemberId);
        const authUserId = normalizeUuid(actor.actorAuthUserId);
        const normalizedRoleId = normalizeUuid(roleId);
        const rows = await execute`
          select loaded.outcome, loaded.context_json as "contextJson"
          from private.load_autonomous_sourcing_role_persona_edit_context(
            ${memberId}::pg_catalog.uuid, ${authUserId}::pg_catalog.uuid,
            ${normalizedRoleId}::pg_catalog.uuid) as loaded
        `;
        const row = readSingleRow(rows, contextKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaEditContextOutcomes,
        );
        if (outcome !== "loaded") {
          if (row.contextJson !== null) fail();
          return Object.freeze({ outcome });
        }
        return Object.freeze({
          context: readContext(row.contextJson, normalizedRoleId),
          outcome,
        });
      } catch {
        throw createError();
      }
    },

    async editAutonomousSourcingRolePersona(
      command: EditAutonomousSourcingRolePersonaPortCommand,
    ): Promise<EditAutonomousSourcingRolePersonaPortResult> {
      try {
        const member = memberArguments(command);
        const personaId = normalizeUuid(command.personaId);
        const expectedLockVersion = lockVersionArgument(
          command.expectedLockVersion,
        );
        const { label, rationale, spec } = personaDocument(command.persona);
        const rows = await execute`
          select edited.outcome, edited.version_id as "versionId",
            edited.version_number as "versionNumber", edited.lock_version as "lockVersion",
            edited.was_replayed as "wasReplayed"
          from private.edit_autonomous_sourcing_role_persona(
            ${member.actorMemberId}::pg_catalog.uuid, ${member.actorAuthUserId}::pg_catalog.uuid,
            ${member.roleId}::pg_catalog.uuid, ${personaId}::pg_catalog.uuid,
            ${expectedLockVersion}::pg_catalog.int8, ${label}::pg_catalog.text,
            ${rationale}::pg_catalog.text, ${JSON.stringify(spec)}::pg_catalog.jsonb,
            ${member.idempotencyKey}::pg_catalog.uuid, ${member.correlationId}::pg_catalog.uuid
          ) as edited
        `;
        const row = readSingleRow(rows, editKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaEditOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) fail();
        if (!(editVersionOutcomes as readonly string[]).includes(outcome)) {
          if (
            row.versionId !== null ||
            row.versionNumber !== null ||
            row.lockVersion !== null
          ) {
            fail();
          }
          return Object.freeze({
            outcome,
          }) as EditAutonomousSourcingRolePersonaPortResult;
        }
        return Object.freeze({
          lockVersion: readLockVersion(row.lockVersion, BigInt(1)),
          outcome,
          versionId: readUuid(row.versionId),
          versionNumber: readInteger(row.versionNumber, 1, 2_147_483_647),
        }) as EditAutonomousSourcingRolePersonaPortResult;
      } catch {
        throw createError();
      }
    },

    async addAutonomousSourcingRolePersona(
      command: AddAutonomousSourcingRolePersonaPortCommand,
    ): Promise<AddAutonomousSourcingRolePersonaPortResult> {
      try {
        const member = memberArguments(command);
        const { label, rationale, spec } = personaDocument(command.persona);
        const rows = await execute`
          select added.outcome, added.persona_id as "personaId", added.version_id as "versionId",
            added.lock_version as "lockVersion", added.was_replayed as "wasReplayed"
          from private.add_autonomous_sourcing_role_persona(
            ${member.actorMemberId}::pg_catalog.uuid, ${member.actorAuthUserId}::pg_catalog.uuid,
            ${member.roleId}::pg_catalog.uuid, ${label}::pg_catalog.text,
            ${rationale}::pg_catalog.text, ${JSON.stringify(spec)}::pg_catalog.jsonb,
            ${member.idempotencyKey}::pg_catalog.uuid, ${member.correlationId}::pg_catalog.uuid
          ) as added
        `;
        const row = readSingleRow(rows, addKeys);
        const outcome = readMember(
          row.outcome,
          autonomousSourcingRolePersonaAddOutcomes,
        );
        const wasReplayed = readBoolean(row.wasReplayed);
        if (wasReplayed !== (outcome === "replayed")) fail();
        if (!(addPersonaOutcomes as readonly string[]).includes(outcome)) {
          if (
            row.personaId !== null ||
            row.versionId !== null ||
            row.lockVersion !== null
          ) {
            fail();
          }
          return Object.freeze({
            outcome,
          }) as AddAutonomousSourcingRolePersonaPortResult;
        }
        const lockVersion = readLockVersion(row.lockVersion, BigInt(1));
        // A new persona starts at lock version 1; a replay reports the same.
        if (lockVersion !== BigInt(1)) fail();
        return Object.freeze({
          lockVersion,
          outcome,
          personaId: readUuid(row.personaId),
          versionId: readUuid(row.versionId),
        }) as AddAutonomousSourcingRolePersonaPortResult;
      } catch {
        throw createError();
      }
    },

    async retireAutonomousSourcingRolePersona(
      command: RetireAutonomousSourcingRolePersonaPortCommand,
    ): Promise<ChangeAutonomousSourcingRolePersonaPortResult> {
      try {
        const member = memberArguments(command);
        const personaId = normalizeUuid(command.personaId);
        const expectedLockVersion = lockVersionArgument(
          command.expectedLockVersion,
        );
        const note = readNonEmptyString(command.note);
        const rows = await execute`
          select changed.outcome, changed.persona_status as "personaStatus", changed.held,
            changed.lock_version as "lockVersion", changed.was_replayed as "wasReplayed"
          from private.retire_autonomous_sourcing_role_persona(
            ${member.actorMemberId}::pg_catalog.uuid, ${member.actorAuthUserId}::pg_catalog.uuid,
            ${member.roleId}::pg_catalog.uuid, ${personaId}::pg_catalog.uuid,
            ${expectedLockVersion}::pg_catalog.int8, ${note}::pg_catalog.text,
            ${member.idempotencyKey}::pg_catalog.uuid, ${member.correlationId}::pg_catalog.uuid
          ) as changed
        `;
        return readChange(rows, "retire");
      } catch {
        throw createError();
      }
    },

    async restoreAutonomousSourcingRolePersona(
      command: RestoreAutonomousSourcingRolePersonaCommand,
    ): Promise<ChangeAutonomousSourcingRolePersonaPortResult> {
      try {
        const member = memberArguments(command);
        const personaId = normalizeUuid(command.personaId);
        const expectedLockVersion = lockVersionArgument(
          command.expectedLockVersion,
        );
        const rows = await execute`
          select changed.outcome, changed.persona_status as "personaStatus", changed.held,
            changed.lock_version as "lockVersion", changed.was_replayed as "wasReplayed"
          from private.restore_autonomous_sourcing_role_persona(
            ${member.actorMemberId}::pg_catalog.uuid, ${member.actorAuthUserId}::pg_catalog.uuid,
            ${member.roleId}::pg_catalog.uuid, ${personaId}::pg_catalog.uuid,
            ${expectedLockVersion}::pg_catalog.int8,
            ${member.idempotencyKey}::pg_catalog.uuid, ${member.correlationId}::pg_catalog.uuid
          ) as changed
        `;
        return readChange(rows, "restore");
      } catch {
        throw createError();
      }
    },

    async releaseAutonomousSourcingRolePersona(
      command: ReleaseAutonomousSourcingRolePersonaCommand,
    ): Promise<ChangeAutonomousSourcingRolePersonaPortResult> {
      try {
        const member = memberArguments(command);
        const personaId = normalizeUuid(command.personaId);
        const expectedLockVersion = lockVersionArgument(
          command.expectedLockVersion,
        );
        const rows = await execute`
          select changed.outcome, changed.persona_status as "personaStatus", changed.held,
            changed.lock_version as "lockVersion", changed.was_replayed as "wasReplayed"
          from private.release_autonomous_sourcing_role_persona(
            ${member.actorMemberId}::pg_catalog.uuid, ${member.actorAuthUserId}::pg_catalog.uuid,
            ${member.roleId}::pg_catalog.uuid, ${personaId}::pg_catalog.uuid,
            ${expectedLockVersion}::pg_catalog.int8,
            ${member.idempotencyKey}::pg_catalog.uuid, ${member.correlationId}::pg_catalog.uuid
          ) as changed
        `;
        return readChange(rows, "release");
      } catch {
        throw createError();
      }
    },
  });
}
